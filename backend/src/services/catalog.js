// Library: aggregates the external sources, enriches with TMDB, filters / sorts / paginates.
import { query } from '../db.js';
import * as archive from './sources/archive.js';
import * as peertube from './sources/peertube.js';
import { parseTitle } from './sources/titles.js';
import { findMovie, tmdbEnabled } from './tmdb.js';

export const PAGE_SIZE = 24;
const SEARCH_TTL = 15 * 60 * 1000;
const POPULAR_TTL = 60 * 60 * 1000;

const cache = new Map(); // key -> { ids, at, promise }

// PeerTube licences are declared by the uploader. A PeerTube video recognised by TMDB as a
// commercial film released after 1929 (not in the public domain) is most likely an infringing
// upload: it is never shown, unless it comes from a trusted instance.
const TRUSTED_PEERTUBE = ['video.blender.org'];
export function isSuspicious(m) {
	if (m.source !== 'peertube' || !m.tmdb_id || !m.year || m.year < 1930) return false;
	return !TRUSTED_PEERTUBE.includes(String(m.source_id).split('/')[0]);
}

export const posterUrl = (m) => m.poster || null;

/** Inserts / refreshes source items, returns DB rows in the same order. */
async function upsert(items) {
	if (!items.length) return [];
	const rows = [];
	for (const it of items) {
		const { rows: r } = await query(
			`INSERT INTO movies (source, source_id, title, year, popularity, poster, torrent_url, source_url, summary, runtime, original_language, extra)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
			 ON CONFLICT (source, source_id) DO UPDATE SET
				popularity = EXCLUDED.popularity,
				torrent_url = COALESCE(movies.torrent_url, EXCLUDED.torrent_url)
			 RETURNING *`,
			[it.source, it.sourceId, it.title, it.year, it.popularity, it.poster, it.torrentUrl, it.sourceUrl,
				it.summary || null, it.runtime || null, it.language || null, { cleanTitle: it.cleanTitle }],
		);
		rows.push(r[0]);
	}
	return rows;
}

/** Looks the movie up on TMDB (once) to get rating, poster, genres... */
export async function enrich(row) {
	if (row.enriched_at || !tmdbEnabled()) return row;
	const clean = row.extra?.cleanTitle || parseTitle(row.title).title;
	let found = null;
	try {
		// PeerTube hosts many videos *about* movies (reviews, essays...): only trust a match when
		// the video title itself carries the production year.
		const skip = row.source === 'peertube' && !row.year;
		found = skip ? null : await findMovie(clean, row.year);
	} catch (err) {
		console.error('[tmdb]', err.message);
		return row; // retry later
	}
	const { rows } = await query(
		`UPDATE movies SET
			enriched_at = now(),
			tmdb_id = COALESCE($2, tmdb_id),
			rating = COALESCE($3, rating),
			vote_count = COALESCE($4, vote_count),
			poster = COALESCE($5, poster),
			backdrop = COALESCE($6, backdrop),
			summary = COALESCE($7, summary),
			genres = CASE WHEN cardinality($8::text[]) > 0 THEN $8::text[] ELSE genres END,
			year = COALESCE(year, $9),
			original_language = COALESCE($10, original_language)
		 WHERE id = $1 RETURNING *`,
		[row.id, found?.tmdbId ?? null, found?.rating ?? null, found?.voteCount ?? null, found?.poster ?? null,
			found?.backdrop ?? null, found?.summary ?? null, found?.genres ?? [], found?.year ?? null, found?.originalLanguage ?? null],
	);
	return rows[0];
}

async function enrichAll(rows, concurrency = 8) {
	const out = new Array(rows.length);
	let i = 0;
	await Promise.all(Array.from({ length: concurrency }, async () => {
		while (i < rows.length) {
			const n = i++;
			out[n] = await enrich(rows[n]);
		}
	}));
	return out;
}

async function settle(promises) {
	const results = await Promise.allSettled(promises);
	return results.flatMap((r) => {
		if (r.status === 'fulfilled') return r.value;
		console.error('[catalog] source error:', r.reason?.message);
		return [];
	});
}

function cached(key, ttl, build) {
	const hit = cache.get(key);
	if (hit && (hit.promise || Date.now() - hit.at < ttl)) return hit.promise || Promise.resolve(hit.ids);
	const promise = build()
		.then((ids) => {
			cache.set(key, { ids, at: Date.now() });
			return ids;
		})
		.catch((err) => {
			cache.delete(key);
			throw err;
		});
	cache.set(key, { promise, at: Date.now() });
	if (cache.size > 300) cache.delete(cache.keys().next().value);
	return promise;
}

/** Most popular movies of both sources. */
export function popularIds() {
	return cached('popular', POPULAR_TTL, async () => {
		const items = await settle([archive.popular(150), peertube.popular()]);
		let rows = (await enrichAll(await upsert(items))).filter((r) => !isSuspicious(r));
		// When TMDB is configured, the default view only shows movies with full information (year, rating, cover).
		if (tmdbEnabled()) {
			const full = rows.filter((r) => r.rating !== null && r.year && r.poster);
			if (full.length >= 24) rows = full;
		}
		// several uploads of the same film: keep the most popular one
		const byFilm = new Map();
		for (const r of rows) {
			const key = r.tmdb_id ? `tmdb:${r.tmdb_id}` : `id:${r.id}`;
			const prev = byFilm.get(key);
			if (!prev || Number(r.popularity) > Number(prev.popularity)) byFilm.set(key, r);
		}
		return [...byFilm.values()].map((r) => r.id);
	});
}

export function searchIds(q) {
	const key = `search:${q.toLowerCase().replace(/\s+/g, ' ').trim()}`;
	return cached(key, SEARCH_TTL, async () => {
		const items = await settle([archive.search(q), peertube.search(q)]);
		const rows = (await enrichAll(await upsert(items))).filter((r) => !isSuspicious(r));
		// also movies added by users (magnet links) matching the query
		const esc = q.replace(/[\\%_]/g, (c) => `\\${c}`);
		const { rows: local } = await query(
			"SELECT id FROM movies WHERE source = 'magnet' AND title ILIKE $1 ESCAPE '\\' LIMIT 50",
			[`%${esc}%`],
		);
		return [...new Set([...rows.map((r) => r.id), ...local.map((r) => r.id)])];
	});
}

const SORTS = {
	name: (a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base', numeric: true }),
	year: (a, b) => (a.year || 0) - (b.year || 0),
	rating: (a, b) => (Number(a.rating) || 0) - (Number(b.rating) || 0),
	// IMDb-like vote count (TMDB), then the real number of downloads / views on the source
	popularity: (a, b) => (a.vote_count - b.vote_count) || (Number(a.popularity) - Number(b.popularity)),
	added: (a, b) => new Date(a.created_at) - new Date(b.created_at),
};

/** Films shared by the members (magnet links and .torrent files), optionally matching a title. */
async function communityIds(q) {
	const esc = (q || '').replace(/[\\%_]/g, (c) => `\\${c}`);
	const { rows } = await query(
		`SELECT id FROM movies WHERE source = 'magnet' AND ($1 = '' OR title ILIKE $2 ESCAPE '\\')
		 ORDER BY created_at DESC LIMIT 1000`,
		[q || '', `%${esc}%`],
	);
	return rows.map((r) => r.id);
}

const SOURCE_OF = { archive: 'archive', peertube: 'peertube', community: 'magnet' };

export function listItem(m, watched = false) {
	return {
		id: m.id,
		title: m.title,
		year: m.year,
		rating: m.rating === null ? null : Number(m.rating),
		poster: posterUrl(m),
		genres: m.genres,
		source: m.source,
		community: m.source === 'magnet',
		watched,
	};
}

/**
 * @param {object} p { q, page, sort, order, genre, minRating, yearFrom, yearTo }
 */
export async function library(p, userId) {
	let ids;
	if (p.source === 'community') ids = await communityIds(p.q);
	else ids = p.q ? await searchIds(p.q) : await popularIds();
	let { rows } = await query('SELECT * FROM movies WHERE id = ANY($1::int[])', [ids]);
	if (p.source && p.source !== 'community') rows = rows.filter((m) => m.source === SOURCE_OF[p.source]);
	const allGenres = [...new Set(rows.flatMap((r) => r.genres))].sort();

	let list = rows.filter((m) => {
		if (p.genre && !m.genres.includes(p.genre)) return false;
		if (p.minRating && (m.rating === null || Number(m.rating) < p.minRating)) return false;
		if (p.yearFrom && (!m.year || m.year < p.yearFrom)) return false;
		if (p.yearTo && (!m.year || m.year > p.yearTo)) return false;
		return true;
	});
	// search results are sorted by name by default, the default view by popularity
	const sort = p.sort || (p.source === 'community' ? 'added' : p.q ? 'name' : 'popularity');
	const order = p.order || (sort === 'name' ? 'asc' : 'desc');
	// movies without the sorted information (no year / no rating) always go last
	const missing = (m) => (sort === 'year' && !m.year) || (sort === 'rating' && m.rating === null);
	list.sort((a, b) => {
		if (missing(a) !== missing(b)) return missing(a) ? 1 : -1;
		const r = SORTS[sort](a, b);
		return order === 'asc' ? r : -r;
	});
	const total = list.length;
	const start = (p.page - 1) * PAGE_SIZE;
	list = list.slice(start, start + PAGE_SIZE);

	const watched = new Set();
	if (userId && list.length) {
		const { rows: w } = await query('SELECT movie_id FROM watched WHERE user_id = $1 AND movie_id = ANY($2::int[])',
			[userId, list.map((m) => m.id)]);
		w.forEach((r) => watched.add(r.movie_id));
	}
	return {
		items: list.map((m) => listItem(m, watched.has(m.id))),
		page: p.page,
		total,
		hasMore: start + PAGE_SIZE < total,
		sort,
		order,
		genres: allGenres,
	};
}

/** Top movies for the public front page / REST API. */
export async function frontPage(limit = 24) {
	const ids = await popularIds();
	const { rows } = await query('SELECT * FROM movies WHERE id = ANY($1::int[])', [ids]);
	rows.sort((a, b) => -SORTS.popularity(a, b));
	return rows.slice(0, limit);
}

export function warmUp() {
	popularIds().catch((err) => console.error('[catalog] warm-up failed:', err.message));
}
