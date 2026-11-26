// Tracker clients: HTTP (BEP 3 / BEP 23 compact) and UDP (BEP 15).
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { decode } from './bencode.js';

function parseCompactPeers(buf, ipv6 = false) {
	const peers = [];
	if (!Buffer.isBuffer(buf)) return peers;
	const size = ipv6 ? 18 : 6;
	for (let i = 0; i + size <= buf.length; i += size) {
		let ip;
		if (ipv6) {
			const parts = [];
			for (let j = 0; j < 16; j += 2) parts.push(buf.readUInt16BE(i + j).toString(16));
			ip = parts.join(':');
		} else {
			ip = `${buf[i]}.${buf[i + 1]}.${buf[i + 2]}.${buf[i + 3]}`;
		}
		const port = buf.readUInt16BE(i + size - 2);
		if (port > 0) peers.push({ ip, port });
	}
	return peers;
}

function percentEncodeBytes(buf) {
	let out = '';
	for (const b of buf) {
		const c = String.fromCharCode(b);
		out += /[A-Za-z0-9\-_.~]/.test(c) ? c : `%${b.toString(16).padStart(2, '0')}`;
	}
	return out;
}

async function announceHttp(url, p) {
	const qs = [
		`info_hash=${percentEncodeBytes(Buffer.from(p.infoHash, 'hex'))}`,
		`peer_id=${percentEncodeBytes(p.peerId)}`,
		`port=${p.port}`,
		`uploaded=0`,
		`downloaded=${p.downloaded}`,
		`left=${p.left}`,
		`compact=1`,
		`numwant=80`,
		p.event ? `event=${p.event}` : null,
	].filter(Boolean).join('&');
	const full = url + (url.includes('?') ? '&' : '?') + qs;
	const res = await fetch(full, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Hypertube/1.0' } });
	if (!res.ok) throw new Error(`tracker HTTP ${res.status}`);
	const body = decode(Buffer.from(await res.arrayBuffer()));
	if (body['failure reason']) throw new Error(`tracker failure: ${body['failure reason'].toString()}`);
	let peers = [];
	if (Buffer.isBuffer(body.peers)) peers = parseCompactPeers(body.peers);
	else if (Array.isArray(body.peers)) {
		peers = body.peers
			.map((x) => ({ ip: x.ip ? x.ip.toString() : null, port: x.port }))
			.filter((x) => x.ip && x.port);
	}
	if (Buffer.isBuffer(body.peers6)) peers.push(...parseCompactPeers(body.peers6, true));
	return { interval: Number(body.interval) || 1800, peers };
}

function udpRequest(socket, host, port, msg, txId, timeoutMs) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			socket.off('message', onMsg);
			reject(new Error('udp tracker timeout'));
		}, timeoutMs);
		function onMsg(data) {
			if (data.length >= 8 && data.readUInt32BE(4) === txId) {
				clearTimeout(timer);
				socket.off('message', onMsg);
				resolve(data);
			}
		}
		socket.on('message', onMsg);
		socket.send(msg, port, host, (err) => {
			if (err) {
				clearTimeout(timer);
				socket.off('message', onMsg);
				reject(err);
			}
		});
	});
}

async function announceUdp(url, p) {
	const u = new URL(url);
	const host = u.hostname;
	const port = Number(u.port);
	if (!port) throw new Error('udp tracker without port');
	const socket = dgram.createSocket('udp4');
	socket.on('error', () => {});
	try {
		// 1. connect
		let txId = crypto.randomBytes(4).readUInt32BE(0);
		const conn = Buffer.alloc(16);
		conn.writeBigUInt64BE(0x41727101980n, 0);
		conn.writeUInt32BE(0, 8);
		conn.writeUInt32BE(txId, 12);
		const cres = await udpRequest(socket, host, port, conn, txId, 8000);
		if (cres.readUInt32BE(0) !== 0 || cres.length < 16) throw new Error('udp tracker bad connect');
		const connectionId = cres.subarray(8, 16);

		// 2. announce
		txId = crypto.randomBytes(4).readUInt32BE(0);
		const ann = Buffer.alloc(98);
		connectionId.copy(ann, 0);
		ann.writeUInt32BE(1, 8);
		ann.writeUInt32BE(txId, 12);
		Buffer.from(p.infoHash, 'hex').copy(ann, 16);
		Buffer.from(p.peerId).copy(ann, 36);
		ann.writeBigUInt64BE(BigInt(p.downloaded), 56);
		ann.writeBigUInt64BE(BigInt(Math.max(0, p.left)), 64);
		ann.writeBigUInt64BE(0n, 72);
		ann.writeUInt32BE(p.event === 'started' ? 2 : p.event === 'completed' ? 1 : p.event === 'stopped' ? 3 : 0, 80);
		ann.writeUInt32BE(0, 84); // ip
		ann.writeUInt32BE(crypto.randomBytes(4).readUInt32BE(0), 88); // key
		ann.writeInt32BE(80, 92); // num_want
		ann.writeUInt16BE(p.port, 96);
		const ares = await udpRequest(socket, host, port, ann, txId, 10000);
		const action = ares.readUInt32BE(0);
		if (action === 3) throw new Error(`udp tracker error: ${ares.subarray(8).toString()}`);
		if (action !== 1 || ares.length < 20) throw new Error('udp tracker bad announce');
		return { interval: ares.readUInt32BE(8) || 1800, peers: parseCompactPeers(ares.subarray(20)) };
	} finally {
		socket.close();
	}
}

/** Announces to a tracker. Returns { interval, peers: [{ip, port}] }. */
export async function announce(url, params) {
	if (/^udp:\/\//i.test(url)) return announceUdp(url, params);
	if (/^https?:\/\//i.test(url)) return announceHttp(url, params);
	throw new Error('unsupported tracker protocol');
}
