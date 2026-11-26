import crypto from 'node:crypto';
import { decode, decodeAt, str } from './bencode.js';

export const PUBLIC_TRACKERS = [
	'udp://tracker.opentrackr.org:1337/announce',
	'udp://open.demonii.com:1337/announce',
	'udp://open.stealth.si:80/announce',
	'udp://tracker.torrent.eu.org:451/announce',
	'udp://exodus.desync.com:6969/announce',
	'udp://explodie.org:6969/announce',
	'udp://tracker.openbittorrent.com:6969/announce',
	'udp://tracker.dler.org:6969/announce',
	'udp://opentracker.io:6969/announce',
	'http://tracker.opentrackr.org:1337/announce',
];

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32ToHex(s) {
	let bits = '';
	for (const ch of s.toUpperCase()) {
		const v = BASE32.indexOf(ch);
		if (v < 0) throw new Error('invalid base32 info-hash');
		bits += v.toString(2).padStart(5, '0');
	}
	let hex = '';
	for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
	return hex.slice(0, 40);
}

/** Parses a magnet URI. Throws on invalid input. */
export function parseMagnet(uri) {
	if (typeof uri !== 'string' || !uri.startsWith('magnet:?')) throw new Error('not a magnet link');
	const params = new URLSearchParams(uri.slice('magnet:?'.length));
	let infoHash = null;
	for (const xt of params.getAll('xt')) {
		const m = /^urn:btih:([0-9a-fA-F]{40}|[A-Za-z2-7]{32})$/.exec(xt.trim());
		if (m) {
			infoHash = m[1].length === 40 ? m[1].toLowerCase() : base32ToHex(m[1]);
			break;
		}
	}
	if (!infoHash) throw new Error('magnet link without a valid btih info-hash');
	const trackers = params.getAll('tr').filter((t) => /^(udp|https?):\/\//i.test(t));
	const webSeeds = params.getAll('ws').filter((t) => /^https?:\/\//i.test(t));
	return { infoHash, name: params.get('dn') || null, trackers, webSeeds };
}

/** Builds the internal representation of a torrent from the raw bencoded info dict. */
export function parseInfo(infoRaw, { announce = [], urlList = [] } = {}) {
	const info = decode(infoRaw);
	const infoHash = crypto.createHash('sha1').update(infoRaw).digest('hex');
	const name = str(info['name.utf-8'] || info.name) || infoHash;
	const pieceLength = info['piece length'];
	const piecesBuf = info.pieces;
	if (!Number.isInteger(pieceLength) || pieceLength <= 0) throw new Error('invalid piece length');
	if (!Buffer.isBuffer(piecesBuf) || piecesBuf.length % 20 !== 0) throw new Error('invalid pieces');

	const files = [];
	let offset = 0;
	if (Array.isArray(info.files)) {
		info.files.forEach((f) => {
			const parts = (f['path.utf-8'] || f.path || []).map(str);
			const attr = str(f.attr);
			const p = parts.join('/');
			files.push({
				index: files.length,
				path: p,
				name: parts[parts.length - 1] || '',
				pathParts: parts,
				length: f.length,
				offset,
				padding: attr.includes('p') || /(^|\/)\.____padding_file(\/|$)/.test(p),
			});
			offset += f.length;
		});
	} else {
		files.push({ index: 0, path: name, name, pathParts: [name], length: info.length, offset: 0, padding: false });
		offset = info.length;
	}
	const length = offset;
	const pieceCount = piecesBuf.length / 20;
	if (Math.ceil(length / pieceLength) !== pieceCount) throw new Error('piece count mismatch');

	return {
		infoHash,
		infoRaw: Buffer.from(infoRaw),
		name,
		pieceLength,
		pieceCount,
		length,
		files,
		multiFile: Array.isArray(info.files),
		pieceHash: (i) => piecesBuf.subarray(i * 20, i * 20 + 20),
		pieceSize: (i) => (i === pieceCount - 1 ? length - pieceLength * (pieceCount - 1) : pieceLength),
		announce,
		urlList,
	};
}

/** Parses a .torrent file buffer. */
export function parseTorrentFile(buf) {
	const { value, infoRaw } = decodeAt(buf, 0, { captureInfo: true });
	if (!value || !infoRaw) throw new Error('invalid torrent file');
	const announce = [];
	if (Array.isArray(value['announce-list'])) {
		for (const tier of value['announce-list']) {
			if (Array.isArray(tier)) tier.forEach((t) => announce.push(str(t)));
		}
	}
	if (value.announce) announce.push(str(value.announce));
	let urlList = [];
	if (Array.isArray(value['url-list'])) urlList = value['url-list'].map(str);
	else if (value['url-list']) urlList = [str(value['url-list'])];
	urlList = urlList.filter((u) => /^https?:\/\//i.test(u));
	return parseInfo(infoRaw, {
		announce: [...new Set(announce.filter((t) => /^(udp|https?):\/\//i.test(t)))],
		urlList,
	});
}
