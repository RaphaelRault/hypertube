// BitTorrent peer wire protocol (BEP 3) + extension protocol (BEP 10) + ut_metadata (BEP 9).
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { decodeAt, encode } from './bencode.js';

const PROTOCOL = Buffer.from('\x13BitTorrent protocol', 'latin1');
const MAX_MESSAGE = 4 * 1024 * 1024;
const LOCAL_UT_METADATA = 3;

const MSG = {
	CHOKE: 0, UNCHOKE: 1, INTERESTED: 2, NOT_INTERESTED: 3, HAVE: 4,
	BITFIELD: 5, REQUEST: 6, PIECE: 7, CANCEL: 8, PORT: 9, EXTENDED: 20,
};

export class Peer extends EventEmitter {
	constructor({ ip, port, infoHash, peerId }) {
		super();
		this.ip = ip;
		this.port = port;
		this.key = `${ip}:${port}`;
		this.infoHash = Buffer.from(infoHash, 'hex');
		this.peerId = peerId;
		this.socket = null;
		this.handshaked = false;
		this.destroyed = false;
		this.peerChoking = true; // the remote peer chokes us
		this.amInterested = false;
		this.bits = Buffer.alloc(0);
		this.pending = new Map(); // "index:begin" -> { index, begin, length, at }
		this.extended = false;
		this.utMetadataId = 0;
		this.metadataSize = 0;
		this.downloaded = 0;
		this.lastActivity = Date.now();
		this.buffer = Buffer.alloc(0);
		this.timeouts = 0;
	}

	connect(timeoutMs = 10000) {
		const socket = net.connect({ host: this.ip, port: this.port });
		this.socket = socket;
		socket.setTimeout(timeoutMs);
		socket.on('connect', () => {
			socket.setTimeout(120000);
			this._sendHandshake();
		});
		socket.on('data', (d) => this._onData(d));
		socket.on('timeout', () => this.destroy('timeout'));
		socket.on('error', (err) => this.destroy(err.code || err.message));
		socket.on('close', () => this.destroy('closed'));
		this.keepAlive = setInterval(() => this._write(Buffer.alloc(4)), 90000);
	}

	destroy(reason = 'destroyed') {
		if (this.destroyed) return;
		this.destroyed = true;
		clearInterval(this.keepAlive);
		if (this.socket) this.socket.destroy();
		this.emit('close', reason);
		this.removeAllListeners();
	}

	has(index) {
		const byte = index >> 3;
		return byte < this.bits.length && (this.bits[byte] & (0x80 >> (index & 7))) !== 0;
	}

	_setHave(index) {
		const byte = index >> 3;
		if (byte >= this.bits.length) {
			const nb = Buffer.alloc(byte + 1);
			this.bits.copy(nb);
			this.bits = nb;
		}
		this.bits[byte] |= 0x80 >> (index & 7);
	}

	// ---- outgoing messages ------------------------------------------------

	_write(buf) {
		if (this.destroyed || !this.socket || !this.socket.writable) return;
		this.socket.write(buf);
	}

	_message(id, payload = Buffer.alloc(0)) {
		const head = Buffer.alloc(5);
		head.writeUInt32BE(payload.length + 1, 0);
		head[4] = id;
		this._write(Buffer.concat([head, payload]));
	}

	_sendHandshake() {
		const reserved = Buffer.alloc(8);
		reserved[5] |= 0x10; // extension protocol (BEP 10)
		this._write(Buffer.concat([PROTOCOL, reserved, this.infoHash, this.peerId]));
	}

	interested() {
		if (this.amInterested) return;
		this.amInterested = true;
		this._message(MSG.INTERESTED);
	}

	notInterested() {
		if (!this.amInterested) return;
		this.amInterested = false;
		this._message(MSG.NOT_INTERESTED);
	}

	request(index, begin, length) {
		const p = Buffer.alloc(12);
		p.writeUInt32BE(index, 0);
		p.writeUInt32BE(begin, 4);
		p.writeUInt32BE(length, 8);
		this.pending.set(`${index}:${begin}`, { index, begin, length, at: Date.now() });
		this._message(MSG.REQUEST, p);
	}

	cancel(index, begin, length) {
		if (!this.pending.delete(`${index}:${begin}`)) return;
		const p = Buffer.alloc(12);
		p.writeUInt32BE(index, 0);
		p.writeUInt32BE(begin, 4);
		p.writeUInt32BE(length, 8);
		this._message(MSG.CANCEL, p);
	}

	_extended(extId, dict, trailer) {
		const body = encode(dict);
		const parts = [Buffer.from([extId]), body];
		if (trailer) parts.push(trailer);
		this._message(MSG.EXTENDED, Buffer.concat(parts));
	}

	requestMetadataPiece(piece) {
		if (!this.utMetadataId) return false;
		this._extended(this.utMetadataId, { msg_type: 0, piece });
		return true;
	}

	// ---- incoming data ----------------------------------------------------

	_onData(data) {
		this.lastActivity = Date.now();
		this.buffer = this.buffer.length ? Buffer.concat([this.buffer, data]) : data;
		try {
			if (!this.handshaked) {
				if (this.buffer.length < 68) return;
				if (this.buffer[0] !== 19 || !this.buffer.subarray(0, 20).equals(PROTOCOL)) {
					return this.destroy('bad protocol');
				}
				if (!this.buffer.subarray(28, 48).equals(this.infoHash)) return this.destroy('info-hash mismatch');
				this.extended = (this.buffer[25] & 0x10) !== 0;
				this.handshaked = true;
				this.buffer = this.buffer.subarray(68);
				if (this.extended) {
					this._extended(0, { m: { ut_metadata: LOCAL_UT_METADATA }, v: 'Hypertube 1.0', reqq: 250 });
				}
				this.emit('handshake');
			}
			while (this.buffer.length >= 4 && !this.destroyed) {
				const len = this.buffer.readUInt32BE(0);
				if (len > MAX_MESSAGE) return this.destroy('message too large');
				if (this.buffer.length < 4 + len) break;
				const msg = this.buffer.subarray(4, 4 + len);
				this.buffer = this.buffer.subarray(4 + len);
				if (len > 0) this._handle(msg);
			}
		} catch (err) {
			this.destroy(`protocol error: ${err.message}`);
		}
	}

	_handle(msg) {
		const id = msg[0];
		const p = msg.subarray(1);
		switch (id) {
			case MSG.CHOKE:
				this.peerChoking = true;
				this.emit('choke', [...this.pending.values()]);
				this.pending.clear();
				break;
			case MSG.UNCHOKE:
				this.peerChoking = false;
				this.emit('unchoke');
				break;
			case MSG.HAVE: {
				const index = p.readUInt32BE(0);
				this._setHave(index);
				this.emit('have', index);
				break;
			}
			case MSG.BITFIELD:
				this.bits = Buffer.from(p);
				this.emit('bitfield');
				break;
			case MSG.PIECE: {
				const index = p.readUInt32BE(0);
				const begin = p.readUInt32BE(4);
				const block = p.subarray(8);
				const key = `${index}:${begin}`;
				if (!this.pending.has(key)) return; // unsolicited or cancelled
				this.pending.delete(key);
				this.downloaded += block.length;
				this.emit('block', index, begin, Buffer.from(block));
				break;
			}
			case MSG.EXTENDED:
				this._handleExtended(p);
				break;
			default:
				// INTERESTED / NOT_INTERESTED / REQUEST / CANCEL / PORT: we never upload, nothing to do.
				break;
		}
	}

	_handleExtended(p) {
		const extId = p[0];
		const { value, end } = decodeAt(p, 1);
		if (extId === 0) {
			const m = value && value.m;
			if (m && Number.isInteger(m.ut_metadata)) this.utMetadataId = m.ut_metadata;
			if (Number.isInteger(value.metadata_size)) this.metadataSize = value.metadata_size;
			this.emit('extended-handshake');
			return;
		}
		if (extId === LOCAL_UT_METADATA && value) {
			if (value.msg_type === 1) {
				this.emit('metadata-piece', value.piece, Buffer.from(p.subarray(end)), value.total_size);
			} else if (value.msg_type === 2) {
				this.emit('metadata-reject', value.piece);
			} else if (value.msg_type === 0) {
				// We do not serve metadata.
				this._extended(this.utMetadataId || extId, { msg_type: 2, piece: value.piece });
			}
		}
	}
}
