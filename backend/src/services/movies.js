import { query, one } from '../db.js';
import * as archive from './sources/archive.js';
import * as peertube from './sources/peertube.js';
import { parseTitle } from './sources/titles.js';
import { enrich, posterUrl, isSuspicious } from './catalog.js';
import { movieDetails, wikipediaPages } from './tmdb.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseMagnet, parseTorrentFile } from '../torrent/metainfo.js';
import { engine, chooseFiles } from '../torrent/engine.js';
import { badRequest } from '../utils/http.js';

const DETAILS_TTL = 7 * 24 * 3600 * 1000;

export async function getMovie(id) {
	const m = await one('SELECT * FROM movies WHERE id = $1', [id]);
	return m && !isSuspicious(m) ? m : null;
}

/** Collects the full information of a movie (TMDB + source), cached for a week. */
export async function ensureDetails(movie) {
	// details older than the Wikipedia links of the cast are refreshed once
	const castLinked = !movie.tmdb_id || (movie.cast_members || []).every((c) => 'wiki' in c);
	if (movie.details_at && castLinked && Date.now() - new Date(movie.details_at).getTime() < DETAILS_TTL) return movie;
	movie = await enrich(movie);
	let src = null;
	let tm = null;
	try {
		if (movie.source === 'archive') src = await archive.details(movie.source_id);
		else if (movie.source === 'peertube') src = await peertube.details(movie.source_id);
	} catch (err) {
		console.error(`[movies] ${movie.source} details:`, err.message);
	}
	try {
		tm = await movieDetails(movie.tmdb_id);
		if (tm?.cast?.length) {
			const pages = await wikipediaPages(tm.cast.map((c) => c.id)).catch(() => ({}));
			tm.cast = tm.cast.map((c) => ({ ...c, wiki: pages[c.id] || null }));
		}
	} catch (err) {
		console.error('[movies] tmdb details:', err.message);
	}
	const extra = { ...(movie.extra || {}) };
	if (src?.captions) extra.captions = src.captions;
	if (src?.resolutions) extra.resolutions = src.resolutions;
	if (src?.licence) extra.licence = src.licence;
	if (src?.uploader) extra.uploader = src.uploader;
	const pick = (...vals) => vals.find((v) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length));
	const { rows } = await query(
		`UPDATE movies SET
			details_at = now(),
			summary = $2, runtime = $3, year = $4, rating = $5, vote_count = $6, poster = $7, backdrop = $8,
			genres = $9, original_language = $10, imdb_id = $11, directors = $12, producers = $13, writers = $14,
			cast_members = $15, torrent_url = $16, extra = $17
		 WHERE id = $1 RETURNING *`,
		[
			movie.id,
			pick(tm?.summary, src?.summary, movie.summary) ?? null,
			pick(tm?.runtime, src?.runtime, movie.runtime) ?? null,
			pick(movie.year, tm?.year, src?.year) ?? null,
			pick(tm?.rating, movie.rating) ?? null,
			pick(tm?.voteCount, movie.vote_count) ?? 0,
			pick(tm?.poster, movie.poster) ?? null,
			pick(tm?.backdrop, movie.backdrop) ?? null,
			pick(tm?.genres, movie.genres) ?? [],
			pick(tm?.originalLanguage, movie.original_language, src?.language) ?? null,
			pick(tm?.imdbId, movie.imdb_id) ?? null,
			pick(tm?.directors, src?.directors, movie.directors) ?? [],
			pick(tm?.producers, movie.producers) ?? [],
			pick(tm?.writers, movie.writers) ?? [],
			JSON.stringify(pick(tm?.cast, src?.cast, movie.cast_members) ?? []),
			pick(movie.torrent_url, src?.torrentUrl) ?? null,
			extra,
		],
	);
	return rows[0];
}

/** Community films: who may fix the TMDB association (the person who added it, or anyone if nobody owns it). */
export const canLinkTmdb = (movie, user) => movie.source === 'magnet' && (movie.added_by === null || movie.added_by === user.id);

/**
 * Manual association with a TMDB movie, when the automatic match failed or picked the wrong film.
 * Title, poster, rating, summary... come from TMDB; the cast and crew are reloaded by ensureDetails.
 */
export async function linkTmdb(movie, tmdbId) {
	const tm = await movieDetails(tmdbId).catch(() => null);
	if (!tm) throw badRequest('validation_error', 'Unknown TMDB movie', { tmdbId: 'tmdb.not_found' });
	const updated = await one(
		`UPDATE movies SET
			tmdb_id = $2, title = $3, year = $4, rating = $5, vote_count = $6, poster = $7, backdrop = $8,
			summary = $9, genres = $10, original_language = $11, imdb_id = $12, runtime = $13,
			enriched_at = now(), details_at = NULL, cast_members = '[]',
			directors = '{}', producers = '{}', writers = '{}'
		 WHERE id = $1 RETURNING *`,
		[movie.id, Number(tmdbId), tm.title, tm.year, tm.rating, tm.voteCount, tm.poster, tm.backdrop,
			tm.summary, tm.genres, tm.originalLanguage, tm.imdbId, tm.runtime],
	);
	return ensureDetails(updated);
}

export async function commentsCount(movieId) {
	const r = await one('SELECT count(*)::int AS n FROM comments WHERE movie_id = $1', [movieId]);
	return r.n;
}

export function serializeMovie(m) {
	return {
		id: m.id,
		title: m.title,
		year: m.year,
		rating: m.rating === null ? null : Number(m.rating),
		voteCount: m.vote_count,
		poster: posterUrl(m),
		backdrop: m.backdrop,
		summary: m.summary,
		genres: m.genres,
		runtime: m.runtime,
		originalLanguage: m.original_language,
		imdbId: m.imdb_id,
		tmdbId: m.tmdb_id,
		directors: m.directors,
		producers: m.producers,
		writers: m.writers,
		cast: m.cast_members,
		source: m.source,
		sourceUrl: m.source_url,
		licence: m.extra?.licence || null,
		uploader: m.extra?.uploader || null,
		addedBy: m.added_by,
		downloadStatus: m.download_status,
	};
}

/** Adds a movie from a magnet link (bonus feature, also used to test any legal torrent). */
export async function addMagnet(magnetUri, userId, title) {
	let parsed;
	try {
		parsed = parseMagnet(magnetUri);
	} catch {
		throw badRequest('validation_error', 'Invalid magnet link', { magnet: 'magnet.invalid' });
	}
	const existing = await one("SELECT * FROM movies WHERE source = 'magnet' AND source_id = $1", [parsed.infoHash]);
	if (existing) return existing;
	const name = (title || parsed.name || `Torrent ${parsed.infoHash.slice(0, 8)}`).slice(0, 300);
	const clean = parseTitle(name);
	const row = await one(
		`INSERT INTO movies (source, source_id, title, year, magnet, added_by, extra)
		 VALUES ('magnet', $1, $2, $3, $4, $5, $6) RETURNING *`,
		[parsed.infoHash, clean.title || name, clean.year, magnetUri, userId, { cleanTitle: clean.title, releaseName: name }],
	);
	const enriched = await enrich(row);
	if (enriched.tmdb_id) {
		// use the official title once TMDB recognised the release name
		const tm = await movieDetails(enriched.tmdb_id).catch(() => null);
		if (tm?.title) {
			return one('UPDATE movies SET title = $2, year = COALESCE($3, year) WHERE id = $1 RETURNING *', [row.id, tm.title, tm.year]);
		}
	}
	return enriched;
}

/**
 * Adds a movie from an uploaded .torrent file.
 * The file is fully decoded and validated (it must describe at least one video), then turned into
 * a magnet link; its metadata is stored so the download starts at once (no ut_metadata exchange).
 */
export async function addTorrentFile(buf, userId, title) {
	let meta;
	try {
		meta = parseTorrentFile(buf);
	} catch {
		throw badRequest('validation_error', 'Invalid torrent file', { torrent: 'torrent.invalid' });
	}
	if (!chooseFiles(meta)) throw badRequest('validation_error', 'No video in this torrent', { torrent: 'torrent.no_video' });
	let magnet = `magnet:?xt=urn:btih:${meta.infoHash}&dn=${encodeURIComponent(meta.name.slice(0, 200))}`;
	for (const tr of meta.announce.slice(0, 20)) magnet += `&tr=${encodeURIComponent(tr)}`;
	for (const ws of meta.urlList.slice(0, 5)) magnet += `&ws=${encodeURIComponent(ws)}`;
	const movie = await addMagnet(magnet, userId, title);
	const dir = engine.dirFor(movie.id);
	await fs.mkdir(dir, { recursive: true });
	try {
		await fs.access(path.join(dir, 'info.bin'));
	} catch {
		await fs.writeFile(path.join(dir, 'info.bin'), meta.infoRaw);
		await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ announce: meta.announce, urlList: meta.urlList }));
	}
	return movie;
}
