// Image proxy for external covers / thumbnails / cast photos.
// - the browser only loads images from our own origin (strict CSP)
// - a dead external image never shows up as a network error in the console:
//   a neutral placeholder is returned instead
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { config } from '../config.js';
import { safeFetchBuffer } from '../utils/safeFetch.js';

const CACHE_DIR = () => path.join(config.dataDir, 'cache', 'img');
const inflight = new Map();

const PLACEHOLDER = Buffer.from(
	'<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513" viewBox="0 0 342 513">'
	+ '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a2a35"/><stop offset="1" stop-color="#15151c"/></linearGradient></defs>'
	+ '<rect width="342" height="513" fill="url(#g)"/>'
	+ '<g fill="none" stroke="#55556a" stroke-width="10" transform="translate(121 206)"><rect x="0" y="0" width="100" height="100" rx="14"/><path d="M38 30 L72 50 L38 70 Z" fill="#55556a"/></g>'
	+ '</svg>',
);

export const placeholder = () => ({ type: 'image/svg+xml', body: PLACEHOLDER });

async function download(url, file) {
	try {
		const buf = await safeFetchBuffer(url, { maxBytes: 8 * 1024 * 1024, timeout: 12000 });
		const out = await sharp(buf, { limitInputPixels: 40_000_000 })
			.resize({ width: 500, withoutEnlargement: true })
			.webp({ quality: 80 })
			.toBuffer();
		await fs.mkdir(CACHE_DIR(), { recursive: true });
		await fs.writeFile(file, out);
		return out;
	} catch {
		await fs.mkdir(CACHE_DIR(), { recursive: true });
		await fs.writeFile(`${file}.missing`, '').catch(() => {});
		return null;
	}
}

// Only the image hosts used by the movie sources: this is not an open proxy.
const ALLOWED_HOSTS = [/^image\.tmdb\.org$/, /(^|\.)archive\.org$/, /^sepiasearch\.org$/];

function allowed(url) {
	try {
		const u = new URL(url);
		return ['http:', 'https:'].includes(u.protocol) && ALLOWED_HOSTS.some((re) => re.test(u.hostname));
	} catch {
		return false;
	}
}

/** Returns { type, body } for an external image URL (cached on disk). */
export async function getImage(url) {
	if (typeof url !== 'string' || url.length > 2000 || !allowed(url)) return placeholder();
	const key = crypto.createHash('sha1').update(url).digest('hex');
	const file = path.join(CACHE_DIR(), `${key}.webp`);
	try {
		return { type: 'image/webp', body: await fs.readFile(file) };
	} catch { /* not cached */ }
	try {
		const st = await fs.stat(`${file}.missing`);
		if (Date.now() - st.mtimeMs < 24 * 3600 * 1000) return placeholder();
	} catch { /* never failed */ }
	if (!inflight.has(key)) {
		inflight.set(key, download(url, file).finally(() => inflight.delete(key)));
	}
	const body = await inflight.get(key);
	return body ? { type: 'image/webp', body } : placeholder();
}
