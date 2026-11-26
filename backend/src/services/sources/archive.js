// Source #1: Internet Archive, "Feature Films" collection (public domain / freely distributable).
import { parseTitle } from './titles.js';

const SEARCH = 'https://archive.org/advancedsearch.php';
const FILTER = 'collection:(feature_films) AND mediatype:(movies)';
export const ID_RE = /^[A-Za-z0-9._-]{1,200}$/;

const luceneTerms = (q) => q
	.replace(/[+\-&|!(){}[\]^"~*?:\\/]/g, ' ')
	.split(/\s+/)
	.filter((w) => w && !/^(AND|OR|NOT)$/i.test(w))
	.slice(0, 10);

function toItem(doc) {
	const rawTitle = Array.isArray(doc.title) ? doc.title[0] : doc.title;
	if (!rawTitle || !ID_RE.test(doc.identifier)) return null;
	const parsed = parseTitle(rawTitle);
	const year = Number(doc.year) || parsed.year || null;
	return {
		source: 'archive',
		sourceId: doc.identifier,
		title: String(rawTitle).slice(0, 300),
		cleanTitle: parsed.title,
		year: year >= 1880 && year <= 2100 ? year : null,
		popularity: Number(doc.downloads) || 0,
		poster: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
		torrentUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(doc.identifier)}_archive.torrent`,
		sourceUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
	};
}

async function advancedSearch(q, rows, page = 1) {
	const params = new URLSearchParams({ q, rows: String(rows), page: String(page), output: 'json' });
	['identifier', 'title', 'year', 'downloads'].forEach((f) => params.append('fl[]', f));
	params.append('sort[]', 'downloads desc');
	const res = await fetch(`${SEARCH}?${params}`, { signal: AbortSignal.timeout(15000) });
	if (!res.ok) throw new Error(`archive.org HTTP ${res.status}`);
	const data = await res.json();
	return (data.response?.docs || []).map(toItem).filter(Boolean);
}

export async function search(query, rows = 80) {
	const terms = luceneTerms(query);
	if (!terms.length) return [];
	return advancedSearch(`title:(${terms.join(' AND ')}) AND ${FILTER}`, rows);
}

export async function popular(rows = 150) {
	return advancedSearch(FILTER, rows);
}

const stripHtml = (s) => String(s || '')
	.replace(/<br\s*\/?>/gi, '\n')
	.replace(/<\/p>/gi, '\n')
	.replace(/<[^>]*>/g, '')
	.replace(/&nbsp;/g, ' ')
	.replace(/&amp;/g, '&')
	.replace(/&lt;/g, '<')
	.replace(/&gt;/g, '>')
	.replace(/&quot;/g, '"')
	.replace(/&#39;/g, "'")
	.replace(/\n{3,}/g, '\n\n')
	.trim();

function parseRuntime(r) {
	if (!r) return null;
	const s = String(Array.isArray(r) ? r[0] : r);
	const hms = /^(\d+):(\d\d):(\d\d)/.exec(s);
	if (hms) return Number(hms[1]) * 60 + Number(hms[2]);
	const ms = /^(\d+):(\d\d)$/.exec(s);
	if (ms) return Number(ms[1]);
	const min = /(\d+)\s*min/i.exec(s);
	return min ? Number(min[1]) : null;
}

export async function details(identifier) {
	if (!ID_RE.test(identifier)) return null;
	const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, { signal: AbortSignal.timeout(15000) });
	if (!res.ok) return null;
	const data = await res.json();
	const m = data.metadata || {};
	const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String);
	return {
		summary: stripHtml(Array.isArray(m.description) ? m.description.join('\n') : m.description).slice(0, 4000) || null,
		runtime: parseRuntime(m.runtime),
		directors: list(m.director).concat(list(m.creator)).slice(0, 4),
		cast: list(m.cast || m.actor).slice(0, 12).map((name) => ({ name, character: null, photo: null })),
		year: Number(m.year) || null,
		language: list(m.language)[0] || null,
	};
}
