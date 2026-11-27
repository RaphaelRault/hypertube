// A torrent download optimised for streaming.
//
// - metadata: from a .torrent URL or, for magnet links, fetched from peers (ut_metadata)
// - peers: trackers (HTTP/UDP) + DHT
// - piece selection: pieces under active readers first (read-ahead window),
//   then the head/tail of the video (container headers), then sequential order
// - every piece is SHA1-verified before being written to disk
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { Peer } from './peer.js';
import { WebSeed } from './webseed.js';
import { Storage } from './storage.js';
import { announce } from './tracker.js';
import { parseInfo, parseTorrentFile, PUBLIC_TRACKERS } from './metainfo.js';

const BLOCK = 16384;
const MAX_PENDING_PER_PEER = 48;
const REQUEST_TIMEOUT = 20000;
const READ_AHEAD_BYTES = 24 * 1024 * 1024;
const HEAD_TAIL_BYTES = 4 * 1024 * 1024;
const HEAD_BYTES = 40 * 1024 * 1024; // container headers + initial playback buffer
const WEBSEED_CONCURRENCY = 4;
const METADATA_PIECE = 16384;
const ANNOUNCE_EVERY = 5 * 60 * 1000;
const LOW_DISK_BYTES = 400 * 1024 * 1024; // below: only what is being watched
const CRITICAL_DISK_BYTES = 250 * 1024 * 1024; // below: nothing at all (protects the database and the host)

export class Torrent extends EventEmitter {
	/**
	 * @param {object} o
	 * @param {string} o.dir         directory where files and state are stored
	 * @param {string} [o.infoHash]  known info-hash (magnet)
	 * @param {string[]} [o.trackers]
	 * @param {string[]} [o.webSeeds]
	 * @param {string} [o.torrentUrl]
	 * @param {Buffer} o.peerId
	 * @param {object} [o.dht]       shared DHT wrapper { lookup(infoHash, cb) }
	 * @param {function} o.chooseFiles (meta) => { video, extras: [] }
	 * @param {object} o.options     { maxPeers, webseeds }
	 */
	constructor(o) {
		super();
		this.dir = o.dir;
		this.infoHash = o.infoHash || null;
		this.extraTrackers = o.trackers || [];
		this.extraWebSeeds = o.webSeeds || [];
		this.torrentUrl = o.torrentUrl || null;
		this.peerId = o.peerId;
		this.dht = o.dht || null;
		this.chooseFiles = o.chooseFiles;
		this.maxPeers = o.options?.maxPeers || 60;
		this.useWebSeeds = o.options?.webseeds !== false;

		this.state = 'idle';
		this.error = null;
		this.meta = null;
		this.storage = null;
		this.videoFile = null;
		this.selected = [];

		this.peers = new Map(); // key -> Peer (connected or connecting)
		this.known = new Map(); // key -> { ip, port, failures, nextTry }
		this.webSeeds = [];
		this.wsFetching = new Set();
		this.verifying = new Set(); // pieces fully received, being hashed/written
		this.lowDisk = false; // not enough free space: only download what is being watched
		this.diskFull = false; // almost no space left: stop downloading completely
		this.lastDiskCheck = 0;

		this.have = null;
		this.needed = null;
		this.missing = 0;
		this.neededTotal = 0;
		this.inflight = new Map();
		this.readers = new Set();
		this.waiters = new Map();
		this.priority = [];
		this.priorityDirty = true;
		this.criticalCount = 0;
		this.essentialCount = 0;

		this.metadataSize = 0;
		this.metadataPieces = null;

		this.speedBuckets = new Array(5).fill(0);
		this.totalDownloaded = 0;
		this.lastAnnounce = 0;
		this.stateDirty = false;
		this.timer = null;
	}

	// ======================================================================
	// lifecycle
	// ======================================================================

	async start() {
		if (this.state !== 'idle') return;
		this.state = 'metadata';
		await fs.mkdir(this.dir, { recursive: true });
		this.timer = setInterval(() => this._tick(), 1000);
		try {
			const persisted = await this._loadPersistedMeta();
			if (persisted) {
				await this._onMetadata(persisted);
			} else if (this.torrentUrl) {
				const res = await fetch(this.torrentUrl, {
					signal: AbortSignal.timeout(30000),
					headers: { 'User-Agent': 'Hypertube/1.0' },
				});
				if (!res.ok) throw new Error(`cannot download .torrent (HTTP ${res.status})`);
				const len = Number(res.headers.get('content-length') || 0);
				if (len > 20 * 1024 * 1024) throw new Error('.torrent file too large');
				const buf = Buffer.from(await res.arrayBuffer());
				const meta = parseTorrentFile(buf);
				if (this.infoHash && meta.infoHash !== this.infoHash) throw new Error('info-hash mismatch');
				this.infoHash = meta.infoHash;
				await this._onMetadata(meta);
			} else if (this.infoHash) {
				// magnet: discover peers, the metadata comes from them
				this._discover();
			} else {
				throw new Error('no torrent source');
			}
		} catch (err) {
			this._fail(err);
		}
	}

	_fail(err) {
		if (this.state === 'destroyed') return;
		this.error = err.message || String(err);
		this.state = 'error';
		this.emit('error-state', this.error);
		this.destroy(false);
	}

	async destroy(clearWaiters = true) {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		for (const peer of this.peers.values()) peer.destroy('torrent stopped');
		this.peers.clear();
		if (this.wsAbort) this.wsAbort.abort();
		if (clearWaiters) {
			for (const list of this.waiters.values()) list.forEach((w) => w.reject(new Error('torrent stopped')));
			this.waiters.clear();
		}
		if (this.state !== 'error' && this.state !== 'done') this.state = 'destroyed';
		await this._saveState().catch(() => {});
		if (this.storage && this.state !== 'done') await this.storage.close();
	}

	async close() {
		await this.destroy();
		if (this.storage) await this.storage.close();
	}

	// ======================================================================
	// metadata
	// ======================================================================

	async _loadPersistedMeta() {
		try {
			const raw = await fs.readFile(path.join(this.dir, 'info.bin'));
			const extra = JSON.parse(await fs.readFile(path.join(this.dir, 'meta.json'), 'utf8'));
			const meta = parseInfo(raw, { announce: extra.announce || [], urlList: extra.urlList || [] });
			if (this.infoHash && meta.infoHash !== this.infoHash) return null;
			this.infoHash = meta.infoHash;
			return meta;
		} catch {
			return null;
		}
	}

	async _onMetadata(meta) {
		if (this.meta) return;
		this.meta = meta;
		this.infoHash = meta.infoHash;
		await fs.writeFile(path.join(this.dir, 'info.bin'), meta.infoRaw);
		await fs.writeFile(
			path.join(this.dir, 'meta.json'),
			JSON.stringify({ announce: meta.announce, urlList: meta.urlList }),
		);

		const choice = this.chooseFiles(meta);
		if (!choice || !choice.video) throw new Error('no playable video file in this torrent');
		this.videoFile = choice.video;
		this.selected = [choice.video, ...(choice.extras || [])];
		this.storage = new Storage(this.dir, meta, this.selected);
		await this.storage.open();

		this.have = new Uint8Array(meta.pieceCount);
		this.needed = new Uint8Array(meta.pieceCount);
		for (const f of this.selected) {
			if (f.length === 0) continue;
			const first = Math.floor(f.offset / meta.pieceLength);
			const last = Math.floor((f.offset + f.length - 1) / meta.pieceLength);
			for (let i = first; i <= last; i++) this.needed[i] = 1;
		}
		try {
			const saved = await fs.readFile(path.join(this.dir, 'state.bin'));
			if (saved.length === meta.pieceCount) saved.forEach((v, i) => { this.have[i] = v ? 1 : 0; });
		} catch { /* fresh download */ }
		this.neededTotal = 0;
		this.missing = 0;
		for (let i = 0; i < meta.pieceCount; i++) {
			if (!this.needed[i]) continue;
			this.neededTotal++;
			if (!this.have[i]) this.missing++;
		}

		if (this.useWebSeeds) {
			const urls = [...new Set([...meta.urlList, ...this.extraWebSeeds])];
			this.webSeeds = urls.map((u) => new WebSeed(u, meta));
		}
		this.wsAbort = new AbortController();
		this.state = 'downloading';
		this.emit('metadata', meta);

		if (this.missing === 0) return this._onDone();
		for (const peer of this.peers.values()) this._updateInterest(peer);
		this._discover();
		this._schedule();
	}

	_onMetadataPiece(peer, piece, data, totalSize) {
		if (this.meta || !this.metadataPieces) return;
		if (totalSize && totalSize !== this.metadataSize) return;
		if (!Number.isInteger(piece) || piece < 0 || piece >= this.metadataPieces.length) return;
		this.metadataPieces[piece] = data;
		if (this.metadataPieces.some((p) => !p)) return this._requestMetadata(peer);
		const raw = Buffer.concat(this.metadataPieces);
		const hash = crypto.createHash('sha1').update(raw).digest('hex');
		if (raw.length !== this.metadataSize || hash !== this.infoHash) {
			this.metadataPieces = null; // corrupted, restart from scratch
			return;
		}
		let meta;
		try {
			meta = parseInfo(raw, { announce: this.extraTrackers, urlList: [] });
		} catch (err) {
			return this._fail(err);
		}
		this._onMetadata(meta).catch((err) => this._fail(err));
	}

	_requestMetadata(peer) {
		if (this.meta || !peer.utMetadataId || !peer.metadataSize) return;
		if (peer.metadataSize > 16 * 1024 * 1024) return;
		if (!this.metadataPieces || this.metadataSize !== peer.metadataSize) {
			this.metadataSize = peer.metadataSize;
			this.metadataPieces = new Array(Math.ceil(this.metadataSize / METADATA_PIECE)).fill(null);
		}
		const missing = this.metadataPieces.findIndex((p) => !p);
		if (missing >= 0) peer.requestMetadataPiece(missing);
	}

	// ======================================================================
	// peer discovery & connections
	// ======================================================================

	_trackers() {
		const list = [...(this.meta?.announce || []), ...this.extraTrackers, ...PUBLIC_TRACKERS];
		return [...new Set(list)];
	}

	_discover() {
		if (this.state !== 'metadata' && this.state !== 'downloading') return;
		if (!this.infoHash) return; // .torrent file still being downloaded
		this.lastAnnounce = Date.now();
		const left = this.meta ? this.missing * this.meta.pieceLength : 1;
		for (const url of this._trackers()) {
			announce(url, {
				infoHash: this.infoHash,
				peerId: this.peerId,
				port: 6881,
				left,
				downloaded: this.totalDownloaded,
				event: 'started',
			})
				.then(({ peers }) => peers.forEach((p) => this.addPeer(p)))
				.catch(() => {});
		}
		if (this.dht) this.dht.lookup(this.infoHash, (p) => this.addPeer(p));
	}

	addPeer({ ip, port }) {
		if (!ip || !port || port > 65535) return;
		const key = `${ip}:${port}`;
		if (!this.known.has(key)) this.known.set(key, { ip, port, failures: 0, nextTry: 0 });
		this._connectMore();
	}

	_connectMore() {
		if (this.state !== 'metadata' && this.state !== 'downloading') return;
		const now = Date.now();
		let connecting = 0;
		for (const p of this.peers.values()) if (!p.handshaked) connecting++;
		for (const k of this.known.values()) {
			if (this.peers.size >= this.maxPeers || connecting >= 25) break;
			const key = `${k.ip}:${k.port}`;
			if (this.peers.has(key) || k.nextTry > now || k.failures > 4) continue;
			k.nextTry = now + 60000 * (k.failures + 1);
			connecting++;
			this._connect(k);
		}
	}

	_connect(k) {
		const peer = new Peer({ ip: k.ip, port: k.port, infoHash: this.infoHash, peerId: this.peerId });
		this.peers.set(peer.key, peer);
		peer.on('handshake', () => { k.failures = 0; });
		peer.on('extended-handshake', () => this._requestMetadata(peer));
		peer.on('bitfield', () => this._updateInterest(peer));
		peer.on('have', (i) => {
			if (this.needed && this.needed[i] && !this.have[i]) {
				this._updateInterest(peer);
				this._fillPeer(peer);
			}
		});
		peer.on('unchoke', () => this._fillPeer(peer));
		peer.on('choke', (lost) => this._releaseBlocks(lost));
		peer.on('block', (index, begin, data) => this._onBlock(peer, index, begin, data));
		peer.on('metadata-piece', (piece, data, total) => this._onMetadataPiece(peer, piece, data, total));
		peer.on('close', () => {
			if (!peer.handshaked) k.failures++;
			this._releaseBlocks([...peer.pending.values()]);
			this.peers.delete(peer.key);
			setImmediate(() => this._connectMore());
		});
		peer.connect();
	}

	_updateInterest(peer) {
		if (!this.meta || !peer.handshaked) return;
		for (let i = 0; i < this.meta.pieceCount; i++) {
			if (this.needed[i] && !this.have[i] && peer.has(i)) return peer.interested();
		}
		peer.notInterested();
	}

	// ======================================================================
	// piece selection
	// ======================================================================

	_pieceOf(file, pos) {
		return Math.floor((file.offset + pos) / this.meta.pieceLength);
	}

	_rebuildPriority() {
		this.priorityDirty = false;
		const meta = this.meta;
		const seen = new Uint8Array(meta.pieceCount);
		const list = [];
		const push = (i) => {
			if (i < 0 || i >= meta.pieceCount || seen[i] || !this.needed[i] || this.have[i]) return;
			seen[i] = 1;
			list.push(i);
		};
		const ahead = Math.max(4, Math.ceil(READ_AHEAD_BYTES / meta.pieceLength));
		const readers = [...this.readers].sort((a, b) => a.piece - b.piece);
		// 1. what readers are blocked on, then their read-ahead window
		for (const r of readers) push(r.piece);
		for (const r of readers) for (let i = 1; i < ahead; i++) push(r.piece + i);
		this.criticalCount = list.length;
		// 2. head and tail of the video (container headers / index)
		const v = this.videoFile;
		const headEnd = this._pieceOf(v, Math.min(v.length - 1, HEAD_BYTES));
		for (let i = this._pieceOf(v, 0); i <= headEnd; i++) push(i);
		const tailStart = this._pieceOf(v, Math.max(0, v.length - HEAD_TAIL_BYTES));
		for (let i = tailStart; i <= this._pieceOf(v, v.length - 1); i++) push(i);
		this.essentialCount = list.length; // what is still downloaded when the disk is almost full
		// 3. extra files (subtitles) are tiny
		for (const f of this.selected) {
			if (f === v || f.length === 0) continue;
			for (let i = this._pieceOf(f, 0); i <= this._pieceOf(f, f.length - 1); i++) push(i);
		}
		// 4. everything else, sequentially (after the furthest reader, then from the start)
		const from = readers.length ? readers[readers.length - 1].piece : 0;
		for (let i = from; i < meta.pieceCount; i++) push(i);
		for (let i = 0; i < from; i++) push(i);
		this.priority = list;
	}

	_newInflight(index) {
		const size = this.meta.pieceSize(index);
		const blocks = Math.ceil(size / BLOCK);
		const p = {
			index,
			size,
			buf: Buffer.alloc(size),
			state: new Uint8Array(blocks), // 0 free, 1 requested, 2 received
			reqAt: new Float64Array(blocks),
			received: 0,
			hint: 0,
		};
		this.inflight.set(index, p);
		return p;
	}

	_maxInflight() {
		return Math.max(16, Math.floor((128 * 1024 * 1024) / this.meta.pieceLength));
	}

	_pickBlock(peer) {
		if (this.diskFull) return null;
		if (this.priorityDirty) this._rebuildPriority();
		const maxInflight = this._maxInflight();
		const span = this.lowDisk ? this.essentialCount : this.priority.length;
		for (let n = 0; n < span; n++) {
			const idx = this.priority[n];
			if (this.have[idx] || !peer.has(idx) || this.wsFetching.has(idx) || this.verifying.has(idx)) continue;
			let p = this.inflight.get(idx);
			if (!p) {
				if (this.inflight.size >= maxInflight && n >= this.criticalCount) continue;
				p = this._newInflight(idx);
			}
			for (let b = p.hint; b < p.state.length; b++) {
				if (p.state[b] === 0) {
					p.hint = b + 1;
					return { p, b };
				}
			}
		}
		// end-game / critical pieces: duplicate slow requests on another peer
		const now = Date.now();
		const endgame = this.missing <= this.inflight.size;
		const limit = endgame ? this.priority.length : this.criticalCount;
		for (let n = 0; n < limit; n++) {
			const p = this.inflight.get(this.priority[n]);
			if (!p || !peer.has(p.index)) continue;
			for (let b = 0; b < p.state.length; b++) {
				if (p.state[b] === 1 && now - p.reqAt[b] > 4000 && !peer.pending.has(`${p.index}:${b * BLOCK}`)) {
					return { p, b, dup: true };
				}
			}
		}
		return null;
	}

	_fillPeer(peer) {
		if (!this.meta || this.state !== 'downloading') return;
		if (peer.peerChoking || !peer.handshaked || peer.destroyed) return;
		while (peer.pending.size < MAX_PENDING_PER_PEER) {
			const pick = this._pickBlock(peer);
			if (!pick) break;
			const { p, b } = pick;
			const begin = b * BLOCK;
			const len = Math.min(BLOCK, p.size - begin);
			p.state[b] = 1;
			p.reqAt[b] = Date.now();
			peer.request(p.index, begin, len);
		}
	}

	_schedule() {
		for (const peer of this.peers.values()) this._fillPeer(peer);
		this._fillWebSeeds();
	}

	_releaseBlocks(list) {
		for (const r of list) {
			const p = this.inflight.get(r.index);
			if (!p) continue;
			const b = r.begin / BLOCK;
			if (p.state[b] === 1) {
				p.state[b] = 0;
				if (b < p.hint) p.hint = b;
			}
		}
	}

	_onBlock(peer, index, begin, data) {
		this.totalDownloaded += data.length;
		this.speedBuckets[this.speedBuckets.length - 1] += data.length;
		const p = this.inflight.get(index);
		if (p && !this.have[index]) {
			const b = begin / BLOCK;
			if (Number.isInteger(b) && b < p.state.length && p.state[b] !== 2 && begin + data.length <= p.size) {
				data.copy(p.buf, begin);
				p.state[b] = 2;
				p.received++;
				// cancel duplicate requests of this block on other peers
				for (const other of this.peers.values()) {
					if (other !== peer && other.pending.has(`${index}:${begin}`)) other.cancel(index, begin, data.length);
				}
				if (p.received === p.state.length) {
					this.inflight.delete(index);
					this._verifyAndStore(index, p.buf).catch((err) => console.error('[torrent] write error', err.message));
				}
			}
		}
		this._fillPeer(peer);
	}

	async _verifyAndStore(index, buf) {
		if (this.have[index] || this.verifying.has(index)) return true;
		const hash = crypto.createHash('sha1').update(buf).digest();
		if (!hash.equals(this.meta.pieceHash(index))) return false;
		// the write is asynchronous: make sure nobody downloads this piece again meanwhile
		this.verifying.add(index);
		try {
			await this.storage.writePiece(index, buf);
		} finally {
			this.verifying.delete(index);
		}
		this.inflight.delete(index);
		if (this.have[index]) return true;
		this.have[index] = 1;
		this.missing--;
		this.stateDirty = true;
		this.priorityDirty = true;
		this._resolveWaiters(index);
		this.emit('piece', index);
		if (this.missing === 0) this._onDone();
		return true;
	}

	// ======================================================================
	// web seeds
	// ======================================================================

	_fillWebSeeds() {
		if (!this.meta || this.state !== 'downloading' || !this.webSeeds.length || this.diskFull) return;
		if (this.priorityDirty) this._rebuildPriority();
		for (const ws of this.webSeeds) {
			if (ws.disabledUntil && ws.disabledUntil > Date.now()) continue;
			while (ws.active < WEBSEED_CONCURRENCY) {
				// a piece nobody works on yet, in priority order
				const pool = this.lowDisk ? this.priority.slice(0, this.essentialCount) : this.priority;
				const idx = pool.find((i) => !this.have[i] && !this.wsFetching.has(i) && !this.verifying.has(i)
					&& (!this.inflight.has(i) || this.inflight.get(i).received === 0));
				if (idx === undefined) break;
				const p = this.inflight.get(idx);
				if (p && [...p.state].some((s) => s === 1)) {
					// peers requested blocks of it: let them finish, take it only if it is critical
					if (this.priority.indexOf(idx) >= this.criticalCount) break;
				}
				this.wsFetching.add(idx);
				ws.active++;
				ws.fetchPiece(idx, this.wsAbort.signal)
					.then(async (data) => {
						this.totalDownloaded += data.length;
						this.speedBuckets[this.speedBuckets.length - 1] += data.length;
						const ok = await this._verifyAndStore(idx, data);
						if (ok) {
							ws.failures = 0;
							this.inflight.delete(idx);
						} else {
							ws.failures++;
						}
					})
					.catch(() => { ws.failures++; })
					.finally(() => {
						ws.active--;
						this.wsFetching.delete(idx);
						if (ws.failures >= 5) {
							ws.disabledUntil = Date.now() + 60000;
							ws.failures = 0;
						}
						if (this.state === 'downloading') setImmediate(() => this._schedule());
					});
			}
		}
	}

	// ======================================================================
	// periodic work
	// ======================================================================

	_tick() {
		this.speedBuckets.shift();
		this.speedBuckets.push(0);
		if (this.state !== 'metadata' && this.state !== 'downloading') return;
		const now = Date.now();
		for (const peer of this.peers.values()) {
			const expired = [];
			for (const r of peer.pending.values()) if (now - r.at > REQUEST_TIMEOUT) expired.push(r);
			if (expired.length) {
				expired.forEach((r) => peer.pending.delete(`${r.index}:${r.begin}`));
				this._releaseBlocks(expired);
				peer.timeouts++;
				if (peer.timeouts > 3) peer.destroy('too slow');
			}
			// drop peers that never unchoke us or have nothing for us
			if (peer.handshaked && now - peer.lastActivity > 90000) peer.destroy('idle');
		}
		if (!this.meta) {
			for (const peer of this.peers.values()) if (peer.handshaked) this._requestMetadata(peer);
		} else {
			// free in-flight slots of pieces nobody is working on (e.g. their peer left)
			for (const [idx, p] of this.inflight) {
				if (this.have[idx] || (p.received === 0 && p.state.every((s) => s === 0))) this.inflight.delete(idx);
			}
		}
		if (now - this.lastAnnounce > ANNOUNCE_EVERY || (this.peers.size < 5 && now - this.lastAnnounce > 30000)) {
			this._discover();
		}
		if (now - this.lastDiskCheck > 3000) this._checkDisk(now);
		this._connectMore();
		this._schedule();
		if (this.stateDirty) this._saveState().catch(() => {});
	}

	_checkDisk(now) {
		this.lastDiskCheck = now;
		fs.statfs(this.dir)
			.then((st) => {
				const free = st.bavail * st.bsize;
				const low = free < LOW_DISK_BYTES;
				const full = free < CRITICAL_DISK_BYTES;
				if (low !== this.lowDisk) {
					console.warn(`[torrent] ${low ? 'low disk space: background download paused' : 'disk space ok: background download resumed'}`);
				}
				if (full !== this.diskFull) {
					console.warn(`[torrent] ${full ? 'disk almost full: download stopped' : 'download allowed again'}`);
				}
				this.lowDisk = low;
				this.diskFull = full;
			})
			.catch(() => {});
	}

	async _saveState() {
		if (!this.have || !this.stateDirty) return;
		this.stateDirty = false;
		const tmp = path.join(this.dir, 'state.bin.tmp');
		await fs.writeFile(tmp, Buffer.from(this.have));
		await fs.rename(tmp, path.join(this.dir, 'state.bin'));
	}

	_onDone() {
		if (this.state === 'done') return;
		this.state = 'done';
		this.stateDirty = true;
		this._saveState().catch(() => {});
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		for (const peer of this.peers.values()) peer.destroy('download complete');
		this.peers.clear();
		if (this.wsAbort) this.wsAbort.abort();
		this.emit('done');
	}

	// ======================================================================
	// reading
	// ======================================================================

	hasPiece(i) {
		return !!(this.have && this.have[i]);
	}

	waitPiece(index) {
		if (this.hasPiece(index)) return Promise.resolve();
		if (this.state === 'error' || this.state === 'destroyed') return Promise.reject(new Error('torrent stopped'));
		return new Promise((resolve, reject) => {
			if (!this.waiters.has(index)) this.waiters.set(index, []);
			this.waiters.get(index).push({ resolve, reject });
			this.priorityDirty = true;
			setImmediate(() => this._schedule());
		});
	}

	_resolveWaiters(index) {
		const list = this.waiters.get(index);
		if (!list) return;
		this.waiters.delete(index);
		list.forEach((w) => w.resolve());
	}

	/** Readable stream of [start, end] (inclusive) of a selected file; waits for missing pieces. */
	createReadStream(file, start = 0, end = file.length - 1) {
		const torrent = this;
		let pos = start;
		const reader = { piece: this._pieceOf(file, start) };
		this.readers.add(reader);
		this.priorityDirty = true;
		return new Readable({
			highWaterMark: 1024 * 1024,
			async read() {
				try {
					if (pos > end) return this.push(null);
					const piece = torrent._pieceOf(file, pos);
					if (reader.piece !== piece) {
						reader.piece = piece;
						torrent.priorityDirty = true;
					}
					if (!torrent.hasPiece(piece)) await torrent.waitPiece(piece);
					if (this.destroyed) return;
					const pieceEnd = (piece + 1) * torrent.meta.pieceLength - file.offset; // exclusive, file-relative
					const len = Math.min(end + 1, pieceEnd, pos + 256 * 1024) - pos;
					const buf = await torrent.storage.read(file, pos, len);
					if (!buf.length) throw new Error('short read');
					pos += buf.length;
					this.push(buf);
				} catch (err) {
					this.destroy(err);
				}
			},
			destroy(err, cb) {
				torrent.readers.delete(reader);
				torrent.priorityDirty = true;
				cb(err);
			},
		});
	}

	/** Number of bytes available from the start of `file` without a hole. */
	contiguousBytes(file = this.videoFile) {
		// `have` is created a moment after `meta` (storage opening): nothing is available yet in between
		if (!this.meta || !this.have || !file) return 0;
		const first = this._pieceOf(file, 0);
		const last = this._pieceOf(file, file.length - 1);
		let i = first;
		while (i <= last && this.have[i]) i++;
		if (i > last) return file.length;
		return Math.max(0, i * this.meta.pieceLength - file.offset);
	}

	isFileComplete(file) {
		if (!this.meta || !this.have) return false;
		for (let i = this._pieceOf(file, 0); i <= this._pieceOf(file, Math.max(0, file.length - 1)); i++) {
			if (!this.have[i]) return false;
		}
		return true;
	}

	stats() {
		const speed = this.speedBuckets.slice(0, -1).reduce((a, b) => a + b, 0) / (this.speedBuckets.length - 1);
		let unchoked = 0;
		let connected = 0;
		for (const p of this.peers.values()) {
			if (p.handshaked) connected++;
			if (p.handshaked && !p.peerChoking) unchoked++;
		}
		return {
			state: this.state,
			error: this.error,
			progress: this.neededTotal ? (this.neededTotal - this.missing) / this.neededTotal : 0,
			downloadSpeed: Math.round(speed),
			peers: connected,
			activePeers: unchoked,
			knownPeers: this.known.size,
			webSeeds: this.webSeeds.filter((w) => !(w.disabledUntil > Date.now())).length,
			fileName: this.videoFile?.name || null,
			fileSize: this.videoFile?.length || 0,
			contiguous: this.contiguousBytes(),
		};
	}
}
