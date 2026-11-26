// Subtitles: files shipped inside the torrent, PeerTube captions, and OpenSubtitles.com.
// Everything is converted to WebVTT and stored on the server.
import fs from 'node:fs/promises';
import path from 'node:path';
import { query } from '../db.js';
import { config } from '../config.js';
import { parseInfo } from '../torrent/metainfo.js';
import { safeExt } from '../torrent/storage.js';
import { engine } from '../torrent/engine.js';

export const LANG_LABELS = {
	en: 'English', fr: 'Français', es: 'Español', de: 'Deutsch', it: 'Italiano', pt: 'Português',
	nl: 'Nederlands', ru: 'Русский', ja: '日本語', zh: '中文', ar: 'العربية', pl: 'Polski', sv: 'Svenska', und: 'Subtitles',
};

const label = (lang) => LANG_LABELS[lang] || lang;

/** Languages a user can ask for in the player. */
export const AVAILABLE_LANGS = Object.keys(LANG_LABELS).filter((l) => l !== 'und');

// OpenSubtitles uses regional codes for a few languages
const OS_CODES = { pt: ['pt-pt', 'pt-br'], zh: ['zh-cn', 'zh-tw'] };
const osCodes = (langs) => langs.flatMap((l) => OS_CODES[l] || [l]);

function decodeText(buf) {
	if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) buf = buf.subarray(3);
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(buf);
	} catch {
		return new TextDecoder('windows-1252').decode(buf);
	}
}

export function toVtt(buf) {
	let text = decodeText(buf).replace(/\r\n?/g, '\n').trim();
	if (text.startsWith('WEBVTT')) return `${text}\n`;
	text = text.replace(/<(?!\/?(i|b|u)>)[^>]*>/gi, ''); // drop SRT font tags
	// SRT "00:01:02,5" / "00:01:02,50" / "00:01:02,500" -> VTT "00:01:02.500"
	text = text.replace(/(\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})(?!\d)/g, (_m, hms, ms) => `${hms.padStart(8, '0')}.${ms.padEnd(3, '0')}`);
	return `WEBVTT\n\n${text}\n`;
}

export function detectLang(fileName) {
	const n = fileName.toLowerCase();
	const tests = [
		['en', /(^|[^a-z])(en|eng|english|anglais)([^a-z]|$)|\.asr\./],
		['fr', /(^|[^a-z])(fr|fre|fra|french|francais|français|vf|vostfr)([^a-z]|$)/],
		['es', /(^|[^a-z])(es|spa|spanish|espanol|español|castellano)([^a-z]|$)/],
		['de', /(^|[^a-z])(de|ger|deu|german|deutsch)([^a-z]|$)/],
		['it', /(^|[^a-z])(it|ita|italian|italiano)([^a-z]|$)/],
		['pt', /(^|[^a-z])(pt|por|portuguese|portugues|português|brazilian)([^a-z]|$)/],
		['nl', /(^|[^a-z])(nl|dut|nld|dutch)([^a-z]|$)/],
		['ru', /(^|[^a-z])(ru|rus|russian)([^a-z]|$)/],
		['sv', /(^|[^a-z])(sv|swe|swedish|svenska)([^a-z]|$)/],
	];
	for (const [lang, re] of tests) if (re.test(n)) return lang;
	return 'und';
}

async function save(movieId, lang, source, vtt, customLabel) {
	const dir = path.join(config.subtitlesDir, String(movieId));
	await fs.mkdir(dir, { recursive: true });
	const file = `${lang}-${source}.vtt`;
	await fs.writeFile(path.join(dir, file), vtt);
	await query(
		`INSERT INTO subtitles (movie_id, lang, label, source, file) VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (movie_id, lang, source) DO NOTHING`,
		[movieId, lang, customLabel || label(lang), source, file],
	);
}

// subtitles shipped with the video come first, OpenSubtitles last
const SOURCE_RANK = "CASE source WHEN 'embedded' THEN 0 WHEN 'torrent' THEN 1 WHEN 'peertube' THEN 2 ELSE 3 END";

/** Text subtitles extracted from the video file itself. */
export async function saveEmbedded(movieId, lang, title, buf) {
	const customLabel = lang === 'und' ? (title ? String(title).slice(0, 60) : null) : null;
	await save(movieId, lang, 'embedded', toVtt(buf), customLabel);
}

export async function list(movieId) {
	const { rows } = await query(`SELECT id, lang, label, source FROM subtitles WHERE movie_id = $1 ORDER BY lang, ${SOURCE_RANK}`, [movieId]);
	return rows.map((r) => ({ id: r.id, lang: r.lang, label: r.label, source: r.source, url: `/web/subtitles/${r.id}.vtt` }));
}

export async function filePath(id) {
	const { rows } = await query('SELECT movie_id, file FROM subtitles WHERE id = $1', [id]);
	if (!rows[0] || !/^[a-z]{2,3}-[a-z]+\.vtt$/.test(rows[0].file)) return null;
	return path.join(config.subtitlesDir, String(rows[0].movie_id), rows[0].file);
}

/** Subtitle files contained in the torrent (called once they are downloaded). */
export async function importFromTorrent(movieId, torrent) {
	const files = torrent.selected.filter((f) => f !== torrent.videoFile && torrent.isFileComplete(f));
	const seen = new Set();
	for (const f of files) {
		const lang = detectLang(f.name);
		if (seen.has(lang)) continue;
		try {
			const buf = await torrent.storage.read(f, 0, f.length);
			await save(movieId, lang, 'torrent', toVtt(buf));
			seen.add(lang);
		} catch (err) {
			console.error('[subtitles] torrent import:', err.message);
		}
	}
}

/** Same, for a movie already fully downloaded (e.g. the server restarted in between). */
async function importFromDisk(movie) {
	if (movie.download_status !== 'ready') return;
	const dir = path.join(config.downloadsDir, `movie-${movie.id}`);
	let meta;
	try {
		meta = parseInfo(await fs.readFile(path.join(dir, 'info.bin')));
	} catch {
		return;
	}
	const seen = new Set((await list(movie.id)).filter((s) => s.source === 'torrent').map((s) => s.lang));
	for (const f of meta.files) {
		if (!/\.(srt|vtt)$/i.test(f.name)) continue;
		const lang = detectLang(f.name);
		if (seen.has(lang)) continue;
		try {
			const buf = await fs.readFile(path.join(dir, `file-${f.index}${safeExt(f.name)}`));
			if (buf.length !== f.length) continue;
			await save(movie.id, lang, 'torrent', toVtt(buf));
			seen.add(lang);
		} catch { /* not downloaded */ }
	}
}

async function importPeerTubeCaptions(movie, wanted) {
	for (const c of movie.extra?.captions || []) {
		const lang = String(c.lang).slice(0, 2).toLowerCase();
		if (!wanted.includes(lang) || !/^https:\/\//.test(c.url)) continue;
		try {
			const res = await fetch(c.url, { signal: AbortSignal.timeout(15000) });
			if (!res.ok) continue;
			await save(movie.id, lang, 'peertube', toVtt(Buffer.from(await res.arrayBuffer())));
		} catch { /* ignore */ }
	}
}

// ---- OpenSubtitles.com REST API -----------------------------------------------

const OS = 'https://api.opensubtitles.com/api/v1';
let osToken = null;

function osHeaders(extra = {}) {
	return {
		'Api-Key': config.opensubtitles.apiKey,
		'User-Agent': 'Hypertube v1.0',
		Accept: 'application/json',
		'Content-Type': 'application/json',
		...extra,
	};
}

async function osLogin() {
	if (osToken || !config.opensubtitles.username) return osToken;
	const res = await fetch(`${OS}/login`, {
		method: 'POST',
		headers: osHeaders(),
		body: JSON.stringify({ username: config.opensubtitles.username, password: config.opensubtitles.password }),
		signal: AbortSignal.timeout(15000),
	});
	if (res.ok) osToken = (await res.json()).token;
	return osToken;
}

// OpenSubtitles "moviehash": file size + sum of the 64-bit words of the first and last 64 KiB.
// It identifies the exact release, so subtitles made for this very file (in sync) come first.
const HASH_CHUNK = 65536;

async function readRange(torrent, file, start, length) {
	const stream = torrent.createReadStream(file, start, start + length - 1);
	const timer = setTimeout(() => stream.destroy(new Error('timeout')), 90000);
	try {
		const chunks = [];
		for await (const c of stream) chunks.push(c);
		return Buffer.concat(chunks);
	} finally {
		clearTimeout(timer);
	}
}

async function movieHash(movie) {
	if (movie.extra?.moviehash) return movie.extra.moviehash;
	let head;
	let tail;
	let size;
	try {
		const torrent = engine.get(movie.id);
		if (torrent && !torrent.videoFile && torrent.state === 'metadata') {
			// playback just started: wait for the torrent metadata
			await new Promise((resolve) => {
				const timer = setTimeout(resolve, 60000);
				torrent.once('metadata', () => {
					clearTimeout(timer);
					resolve();
				});
			});
		}
		const stored = movie.file_name && /^file-\d+(\.[a-z0-9]{1,5})?$/.test(movie.file_name)
			? path.join(config.downloadsDir, `movie-${movie.id}`, movie.file_name) : null;
		if (movie.download_status === 'ready' && stored) {
			const fh = await fs.open(stored, 'r');
			try {
				size = (await fh.stat()).size;
				head = Buffer.alloc(Math.min(HASH_CHUNK, size));
				tail = Buffer.alloc(Math.min(HASH_CHUNK, size));
				await fh.read(head, 0, head.length, 0);
				await fh.read(tail, 0, tail.length, size - tail.length);
			} finally {
				await fh.close();
			}
		} else if (torrent?.videoFile) {
			const f = torrent.videoFile;
			size = f.length;
			head = await readRange(torrent, f, 0, Math.min(HASH_CHUNK, size));
			tail = await readRange(torrent, f, size - Math.min(HASH_CHUNK, size), Math.min(HASH_CHUNK, size));
		} else {
			return null;
		}
	} catch {
		return null;
	}
	let sum = BigInt(size);
	for (const buf of [head, tail]) {
		for (let i = 0; i + 8 <= buf.length; i += 8) sum = (sum + buf.readBigUInt64LE(i)) & 0xffffffffffffffffn;
	}
	const hash = sum.toString(16).padStart(16, '0');
	await query("UPDATE movies SET extra = extra || jsonb_build_object('moviehash', $2::text) WHERE id = $1", [movie.id, hash]);
	return hash;
}

function score(s) {
	const a = s.attributes;
	return (a.moviehash_match ? 1000 : 0) + (a.from_trusted ? 50 : 0) - (a.ai_translated || a.machine_translated ? 500 : 0)
		+ Math.log10((a.download_count || 0) + 1);
}

/** Downloads the best OpenSubtitles file for each language. Returns the languages found. */
async function importOpenSubtitles(movie, langs) {
	if (!config.opensubtitles.apiKey || !langs.length) return [];
	const params = new URLSearchParams({ languages: osCodes(langs).join(','), order_by: 'download_count' });
	const hash = await movieHash(movie);
	if (hash) params.set('moviehash', hash);
	if (movie.imdb_id) params.set('imdb_id', movie.imdb_id.replace(/^tt/, ''));
	else if (movie.tmdb_id) params.set('tmdb_id', String(movie.tmdb_id));
	else if (!hash) {
		params.set('query', movie.title);
		if (movie.year) params.set('year', String(movie.year));
	}
	const res = await fetch(`${OS}/subtitles?${params}`, { headers: osHeaders(), signal: AbortSignal.timeout(15000) });
	if (!res.ok) throw new Error(`opensubtitles search HTTP ${res.status}`);
	const data = await res.json();
	const found = [];
	for (const lang of langs) {
		const candidates = (data.data || [])
			.filter((s) => s.attributes?.language?.toLowerCase().startsWith(lang) && s.attributes.files?.[0]?.file_id)
			.sort((a, b) => score(b) - score(a));
		const sub = candidates[0];
		if (!sub) continue;
		const token = await osLogin().catch(() => null);
		const dl = await fetch(`${OS}/download`, {
			method: 'POST',
			headers: osHeaders(token ? { Authorization: `Bearer ${token}` } : {}),
			body: JSON.stringify({ file_id: sub.attributes.files[0].file_id, sub_format: 'srt' }),
			signal: AbortSignal.timeout(15000),
		});
		if (!dl.ok) throw new Error(`opensubtitles download HTTP ${dl.status}`);
		const { link } = await dl.json();
		if (!link) continue;
		const file = await fetch(link, { signal: AbortSignal.timeout(20000) });
		if (!file.ok) continue;
		await save(movie.id, lang, 'opensubtitles', toVtt(Buffer.from(await file.arrayBuffer())));
		found.push(lang);
	}
	return found;
}

const running = new Map();

/**
 * Makes sure English subtitles, and subtitles in the user's language when it differs
 * from the movie's language, are downloaded (when they exist).
 */
export function ensure(movie, userLang, { embedded = [] } = {}) {
	const wanted = ['en'];
	if (userLang && userLang !== 'en' && userLang !== movie.original_language) wanted.push(userLang);
	const key = `${movie.id}:${wanted.join(',')}`;
	if (running.has(key)) return running.get(key);
	const job = (async () => {
		await importFromDisk(movie);
		await importPeerTubeCaptions(movie, wanted);
		const have = new Set((await list(movie.id)).map((s) => s.lang));
		// languages already present in the video file are extracted from it, not downloaded
		const missing = wanted.filter((l) => !have.has(l) && !embedded.includes(l));
		await importOpenSubtitles(movie, missing);
	})()
		.catch((err) => console.error('[subtitles]', err.message))
		.finally(() => setTimeout(() => running.delete(key), 10 * 60 * 1000));
	running.set(key, job);
	return job;
}

/** Downloads one more language, asked from the player. Returns true when available. */
export async function fetchLanguage(movie, lang) {
	if (!AVAILABLE_LANGS.includes(lang)) return false;
	const has = async () => (await list(movie.id)).some((s) => s.lang === lang);
	if (await has()) return true;
	await importFromDisk(movie);
	await importPeerTubeCaptions(movie, [lang]);
	if (await has()) return true;
	try {
		await importOpenSubtitles(movie, [lang]);
	} catch (err) {
		console.error('[subtitles]', err.message);
	}
	return has();
}

// ---- languages that can be fetched for a movie (shown in the player menu) ----------

const availableCache = new Map(); // movieId -> { at, langs }
const AVAILABLE_TTL = 6 * 3600 * 1000;

/** Languages that exist for this movie (PeerTube captions + OpenSubtitles), without downloading anything. */
export async function availableLanguages(movie, extraLangs = []) {
	const hit = availableCache.get(movie.id);
	if (hit && Date.now() - hit.at < AVAILABLE_TTL) return [...new Set([...hit.langs, ...extraLangs])];
	const langs = new Set();
	for (const c of movie.extra?.captions || []) {
		const l = String(c.lang).slice(0, 2).toLowerCase();
		if (AVAILABLE_LANGS.includes(l)) langs.add(l);
	}
	let complete = true;
	if (config.opensubtitles.apiKey) {
		const params = new URLSearchParams({ languages: osCodes(AVAILABLE_LANGS).join(','), order_by: 'download_count' });
		if (movie.extra?.moviehash) params.set('moviehash', movie.extra.moviehash);
		if (movie.imdb_id) params.set('imdb_id', movie.imdb_id.replace(/^tt/, ''));
		else if (movie.tmdb_id) params.set('tmdb_id', String(movie.tmdb_id));
		else if (!movie.extra?.moviehash) {
			params.set('query', movie.title);
			if (movie.year) params.set('year', String(movie.year));
		}
		try {
			for (let page = 1; page <= 3; page++) {
				params.set('page', String(page));
				const res = await fetch(`${OS}/subtitles?${params}`, { headers: osHeaders(), signal: AbortSignal.timeout(15000) });
				if (!res.ok) throw new Error(`opensubtitles search HTTP ${res.status}`);
				const data = await res.json();
				for (const s of data.data || []) {
					const l = String(s.attributes?.language || '').slice(0, 2).toLowerCase();
					if (AVAILABLE_LANGS.includes(l) && s.attributes.files?.[0]?.file_id) langs.add(l);
				}
				if (page >= (data.total_pages || 1)) break;
			}
		} catch (err) {
			complete = false;
			console.error('[subtitles] availability:', err.message);
		}
	}
	const result = [...langs];
	if (complete) availableCache.set(movie.id, { at: Date.now(), langs: result });
	return [...new Set([...result, ...extraLangs])];
}
