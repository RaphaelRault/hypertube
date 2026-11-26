// Source #2: PeerTube (via the Sepia Search index), category "Films",
// restricted to Creative Commons / Public Domain licences only.
import { parseTitle } from './titles.js';

const SEPIA = 'https://sepiasearch.org/api/v1/search/videos';
const FILMS_CATEGORY = 2;
const FREE_LICENCES = [1, 2, 3, 4, 5, 6, 7]; // CC BY, BY-SA, BY-ND, BY-NC, BY-NC-SA, BY-NC-ND, Public Domain
const HOST_RE = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;
const UUID_RE = /^[0-9a-f-]{36}$/i;

function toItem(v) {
	const host = v.account?.host || v.channel?.host;
	if (!host || !HOST_RE.test(host) || !UUID_RE.test(v.uuid) || v.isLive) return null;
	const parsed = parseTitle(v.name);
	return {
		source: 'peertube',
		sourceId: `${host}/${v.uuid}`,
		title: String(v.name).slice(0, 300),
		cleanTitle: parsed.title,
		year: parsed.year || null, // PeerTube dates are upload dates, not production years
		popularity: Number(v.views) || 0,
		poster: v.thumbnailUrl || (v.thumbnailPath ? `https://${host}${v.thumbnailPath}` : null),
		torrentUrl: null, // resolved from the instance when the movie is opened
		sourceUrl: v.url || `https://${host}/w/${v.uuid}`,
		summary: v.truncatedDescription || null,
		runtime: v.duration ? Math.round(v.duration / 60) : null,
		language: v.language?.id && v.language.id !== 'null' ? v.language.id : null,
	};
}

async function sepia(params) {
	const qs = new URLSearchParams({ ...params, categoryOneOf: String(FILMS_CATEGORY), nsfw: 'false', isLive: 'false' });
	FREE_LICENCES.forEach((l) => qs.append('licenceOneOf', String(l)));
	const res = await fetch(`${SEPIA}?${qs}`, { signal: AbortSignal.timeout(15000) });
	if (!res.ok) throw new Error(`sepiasearch HTTP ${res.status}`);
	const data = await res.json();
	return (data.data || []).map(toItem).filter((x) => x && x.runtime !== 0 && (x.runtime || 0) >= 10);
}

const words = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 2);

export async function search(query, count = 50) {
	const q = String(query).slice(0, 100);
	const [a, b] = await Promise.all([
		sepia({ search: q, count: String(count), start: '0' }),
		sepia({ search: q, count: String(count), start: String(count) }).catch(() => []),
	]);
	// Sepia Search also matches descriptions/tags: keep the videos whose title contains every searched word.
	const wanted = words(q);
	return [...a, ...b].filter((it) => {
		const t = new Set(words(it.title));
		return wanted.every((w) => t.has(w) || [...t].some((x) => x.startsWith(w)));
	});
}

export async function popular() {
	const pages = await Promise.all([0, 50].map((start) => sepia({ sort: '-views', count: '50', start: String(start) }).catch(() => [])));
	return pages.flat();
}

/** Fetches the full video description and its .torrent from the origin instance. */
export async function details(sourceId) {
	const [host, uuid] = String(sourceId).split('/');
	if (!HOST_RE.test(host || '') || !UUID_RE.test(uuid || '')) return null;
	const base = `https://${host}/api/v1/videos/${uuid}`;
	const res = await fetch(base, { signal: AbortSignal.timeout(15000) });
	if (!res.ok) return null;
	const v = await res.json();
	const files = [...(v.files || []), ...((v.streamingPlaylists || [])[0]?.files || [])]
		.filter((f) => f.torrentUrl && f.resolution?.id > 0);
	// best resolution up to 1080p
	files.sort((a, b) => b.resolution.id - a.resolution.id);
	const best = files.find((f) => f.resolution.id <= 1080) || files[files.length - 1];
	let captions = [];
	try {
		const cr = await fetch(`${base}/captions`, { signal: AbortSignal.timeout(10000) });
		if (cr.ok) {
			const cd = await cr.json();
			captions = (cd.data || [])
				.filter((c) => c.language?.id && (c.captionPath || c.fileUrl))
				.map((c) => ({ lang: c.language.id, label: c.language.label, url: c.fileUrl || `https://${host}${c.captionPath}` }));
		}
	} catch { /* no captions */ }
	return {
		summary: v.description ? String(v.description).slice(0, 4000) : null,
		runtime: v.duration ? Math.round(v.duration / 60) : null,
		language: v.language?.id || null,
		torrentUrl: best?.torrentUrl || null,
		resolutions: files.map((f) => f.resolution.id),
		captions,
		licence: v.licence?.label || null,
		uploader: v.account?.displayName || null,
	};
}
