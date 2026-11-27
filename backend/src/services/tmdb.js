// TheMovieDB (free IMDb-like ratings, posters, cast...).
import { config } from '../config.js';

const BASE = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';

export const tmdbEnabled = () => !!config.tmdbKey;

async function call(path, params = {}) {
	const url = new URL(BASE + path);
	const headers = { Accept: 'application/json' };
	if (/^[a-f0-9]{32}$/i.test(config.tmdbKey)) url.searchParams.set('api_key', config.tmdbKey);
	else headers.Authorization = `Bearer ${config.tmdbKey}`;
	for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
	for (let attempt = 0; attempt < 3; attempt++) {
		const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
		if (res.status === 429) {
			await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
			continue;
		}
		if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
		return res.json();
	}
	throw new Error('TMDB rate limited');
}

let genreMap = null;
async function genres() {
	if (genreMap) return genreMap;
	const data = await call('/genre/movie/list', { language: 'en-US' });
	genreMap = new Map(data.genres.map((g) => [g.id, g.name]));
	return genreMap;
}

export const image = (path, size = 'w342') => (path ? `${IMG}/${size}${path}` : null);

// ---- title matching -----------------------------------------------------------

const norm = (s) => String(s || '')
	.normalize('NFD').replace(/[̀-ͯ]/g, '')
	.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

function bigrams(s) {
	const out = new Map();
	const t = norm(s).replace(/ /g, '');
	for (let i = 0; i < t.length - 1; i++) {
		const b = t.slice(i, i + 2);
		out.set(b, (out.get(b) || 0) + 1);
	}
	return out;
}

export function similarity(a, b) {
	const A = bigrams(a);
	const B = bigrams(b);
	let inter = 0;
	let total = 0;
	for (const [k, n] of A) {
		inter += Math.min(n, B.get(k) || 0);
		total += n;
	}
	for (const n of B.values()) total += n;
	return total ? (2 * inter) / total : 0;
}

function titleMatches(query, result) {
	const q = norm(query);
	const candidates = [result.title, result.original_title, String(result.title || '').split(':')[0]].map(norm);
	return candidates.some((c) => c && (c === q || similarity(c, q) >= 0.6 || (q.length >= 4 && c.startsWith(`${q} `))));
}

/**
 * Searches a movie by title (+ year) and returns a summary, or null.
 * Without a year only an exact title match is accepted (avoids wrong posters/ratings).
 */
export async function findMovie(title, year) {
	if (!tmdbEnabled() || !title) return null;
	const tries = year ? [{ year }, { primary_release_year: year - 1 }, { primary_release_year: year + 1 }] : [{}];
	const exact = (r) => [r.title, r.original_title].some((c) => norm(c) === norm(title));
	for (const extra of tries) {
		const data = await call('/search/movie', { query: title, include_adult: 'false', language: 'en-US', ...extra });
		const match = (data.results || []).find((r) => (year ? titleMatches(title, r) : exact(r)));
		if (match) {
			const g = await genres();
			return {
				tmdbId: match.id,
				title: match.title,
				year: match.release_date ? Number(match.release_date.slice(0, 4)) : null,
				rating: match.vote_count > 0 ? Math.round(match.vote_average * 10) / 10 : null,
				voteCount: match.vote_count || 0,
				poster: image(match.poster_path),
				backdrop: image(match.backdrop_path, 'w1280'),
				summary: match.overview || null,
				genres: (match.genre_ids || []).map((id) => g.get(id)).filter(Boolean),
				originalLanguage: match.original_language || null,
			};
		}
	}
	return null;
}

/** Candidates for a manual association: the first TMDB results for a title (+ year). */
export async function searchMovies(q, year) {
	if (!tmdbEnabled() || !q) return [];
	const data = await call('/search/movie', { query: q, include_adult: 'false', language: 'en-US', ...(year ? { year } : {}) });
	return (data.results || []).slice(0, 12).map((r) => ({
		tmdbId: r.id,
		title: r.title,
		originalTitle: r.original_title !== r.title ? r.original_title : null,
		year: r.release_date ? Number(r.release_date.slice(0, 4)) : null,
		rating: r.vote_count > 0 ? Math.round(r.vote_average * 10) / 10 : null,
		poster: image(r.poster_path, 'w185'),
		summary: r.overview ? r.overview.slice(0, 220) : null,
	}));
}

export async function movieDetails(tmdbId) {
	if (!tmdbEnabled() || !tmdbId) return null;
	const d = await call(`/movie/${Number(tmdbId)}`, { append_to_response: 'credits,external_ids', language: 'en-US' });
	const crew = d.credits?.crew || [];
	const names = (jobs) => [...new Set(crew.filter((c) => jobs.includes(c.job)).map((c) => c.name))].slice(0, 6);
	return {
		title: d.title,
		year: d.release_date ? Number(d.release_date.slice(0, 4)) : null,
		rating: d.vote_count > 0 ? Math.round(d.vote_average * 10) / 10 : null,
		voteCount: d.vote_count || 0,
		poster: image(d.poster_path),
		backdrop: image(d.backdrop_path, 'w1280'),
		summary: d.overview || null,
		genres: (d.genres || []).map((g) => g.name),
		runtime: d.runtime || null,
		originalLanguage: d.original_language || null,
		imdbId: d.imdb_id || d.external_ids?.imdb_id || null,
		directors: names(['Director']),
		producers: names(['Producer', 'Executive Producer']),
		writers: names(['Screenplay', 'Writer', 'Story', 'Novel']),
		cast: (d.credits?.cast || []).slice(0, 12).map((c) => ({
			id: c.id,
			name: c.name,
			character: c.character || null,
			photo: image(c.profile_path, 'w185'),
		})),
	};
}

const WIKI_LANGS = ['fr', 'en', 'es'];

/**
 * Wikipedia pages of people (TMDB person id -> { fr, en, es } URLs), when they exist.
 * TMDB gives each person's Wikidata id, Wikidata gives the Wikipedia articles.
 */
export async function wikipediaPages(personIds) {
	if (!tmdbEnabled() || !personIds.length) return {};
	const wikidata = {};
	await Promise.all(personIds.map(async (id) => {
		try {
			const ext = await call(`/person/${Number(id)}/external_ids`);
			if (/^Q\d+$/.test(ext.wikidata_id || '')) wikidata[ext.wikidata_id] = id;
		} catch { /* no external ids */ }
	}));
	const qids = Object.keys(wikidata);
	if (!qids.length) return {};
	const params = new URLSearchParams({
		action: 'wbgetentities', format: 'json', props: 'sitelinks',
		sitefilter: WIKI_LANGS.map((l) => `${l}wiki`).join('|'), ids: qids.slice(0, 50).join('|'),
	});
	const res = await fetch(`https://www.wikidata.org/w/api.php?${params}`, {
		headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
		signal: AbortSignal.timeout(15000),
	});
	if (!res.ok) return {};
	const data = await res.json();
	const pages = {};
	for (const [qid, entity] of Object.entries(data.entities || {})) {
		const links = {};
		for (const l of WIKI_LANGS) {
			const title = entity.sitelinks?.[`${l}wiki`]?.title;
			if (title) links[l] = `https://${l}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
		}
		if (Object.keys(links).length) pages[wikidata[qid]] = links;
	}
	return pages;
}
