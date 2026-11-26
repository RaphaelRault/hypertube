// Keeps track of the running torrents (one per movie) and of the shared DHT node.
import crypto from 'node:crypto';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import DHT from 'bittorrent-dht';
import { Torrent } from './torrent.js';
import { parseMagnet } from './metainfo.js';
import { config } from '../config.js';

const VIDEO_EXT = ['.mp4', '.m4v', '.webm', '.mkv', '.avi', '.mov', '.ogv', '.mpg', '.mpeg', '.wmv', '.flv', '.ts', '.m2ts', '.3gp'];
const NATIVE_EXT = ['.mp4', '.m4v', '.webm'];
const SUB_EXT = ['.srt', '.vtt'];

const ext = (name) => {
	const m = /\.[^.]+$/.exec(name || '');
	return m ? m[0].toLowerCase() : '';
};

/** Picks the video file to stream (+ subtitle files shipped in the torrent). */
export function chooseFiles(meta) {
	const videos = meta.files.filter((f) => !f.padding && VIDEO_EXT.includes(ext(f.name))
		&& f.length > 1024 * 1024 && !/(^|[^a-z])sample([^a-z]|$)/i.test(f.name));
	if (!videos.length) return null;
	const biggest = (list) => list.reduce((a, b) => (b.length > a.length ? b : a));
	// Prefer a browser-native file (no conversion needed) of a decent size: archive.org items ship
	// a huge original (MPEG2/ProRes/AVI, sometimes 20 GB) next to a web-friendly h264 .mp4.
	const MAX = 6 * 1024 ** 3;
	const native = videos.filter((f) => NATIVE_EXT.includes(ext(f.name)) && f.length >= 50 * 1024 * 1024 && f.length <= MAX);
	const reasonable = videos.filter((f) => f.length <= MAX);
	const video = native.length ? biggest(native) : biggest(reasonable.length ? reasonable : videos);
	const extras = meta.files.filter((f) => !f.padding && SUB_EXT.includes(ext(f.name)) && f.length > 0 && f.length < 2 * 1024 * 1024).slice(0, 20);
	return { video, extras };
}

class DhtNode {
	constructor() {
		this.dht = null;
		this.listeners = new Map();
	}

	_ensure() {
		if (this.dht) return;
		this.dht = new DHT();
		this.dht.on('error', (err) => console.error('[dht]', err.message));
		this.dht.on('warning', () => {});
		this.dht.on('peer', (peer, infoHash) => {
			const h = Buffer.isBuffer(infoHash) || infoHash instanceof Uint8Array
				? Buffer.from(infoHash).toString('hex') : String(infoHash);
			const set = this.listeners.get(h);
			if (set) set.forEach((cb) => cb({ ip: peer.host, port: peer.port }));
		});
		this.dht.listen(0);
	}

	lookup(infoHash, cb) {
		this._ensure();
		if (!this.listeners.has(infoHash)) this.listeners.set(infoHash, new Set());
		this.listeners.get(infoHash).add(cb);
		try {
			this.dht.lookup(infoHash, () => {});
		} catch (err) {
			console.error('[dht] lookup failed', err.message);
		}
	}

	forget(infoHash) {
		this.listeners.delete(infoHash);
	}
}

class Engine extends EventEmitter {
	constructor() {
		super();
		this.torrents = new Map(); // key -> { torrent, lastUsed }
		this.peerId = Buffer.concat([Buffer.from('-HT0100-'), crypto.randomBytes(12)]);
		this.dht = new DhtNode();
	}

	dirFor(key) {
		return path.join(config.downloadsDir, `movie-${key}`);
	}

	get(key) {
		const entry = this.torrents.get(String(key));
		if (!entry) return null;
		entry.lastUsed = Date.now();
		return entry.torrent;
	}

	/**
	 * Starts (or returns) the torrent of a movie.
	 * @param {string|number} key   movie id
	 * @param {object} src          { torrentUrl } or { magnet }
	 */
	start(key, src) {
		key = String(key);
		const existing = this.get(key);
		if (existing && existing.state !== 'error' && existing.state !== 'destroyed') return existing;
		this._evict();
		const opts = {
			dir: this.dirFor(key),
			peerId: this.peerId,
			dht: this.dht,
			chooseFiles,
			options: config.torrent,
		};
		if (src.magnet) {
			const m = parseMagnet(src.magnet);
			Object.assign(opts, { infoHash: m.infoHash, trackers: m.trackers, webSeeds: m.webSeeds });
		} else if (src.torrentUrl) {
			opts.torrentUrl = src.torrentUrl;
			if (src.infoHash) opts.infoHash = src.infoHash;
		} else {
			throw new Error('no torrent source for this movie');
		}
		const torrent = new Torrent(opts);
		this.torrents.set(key, { torrent, lastUsed: Date.now() });
		torrent.on('metadata', () => this.emit('metadata', key, torrent));
		torrent.on('done', () => this.emit('done', key, torrent));
		torrent.on('error-state', (msg) => this.emit('failed', key, msg));
		torrent.start();
		return torrent;
	}

	/** Stops the least recently used downloads when too many are running. */
	_evict() {
		const running = [...this.torrents.entries()]
			.filter(([, e]) => ['metadata', 'downloading'].includes(e.torrent.state) && e.torrent.readers.size === 0)
			.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
		let active = [...this.torrents.values()].filter((e) => ['metadata', 'downloading'].includes(e.torrent.state)).length;
		while (active >= config.torrent.maxActive && running.length) {
			const [key] = running.shift();
			this.stop(key);
			active--;
		}
	}

	async stop(key) {
		key = String(key);
		const entry = this.torrents.get(key);
		if (!entry) return;
		this.torrents.delete(key);
		if (entry.torrent.infoHash) this.dht.forget(entry.torrent.infoHash);
		await entry.torrent.close();
	}
}

export const engine = new Engine();
