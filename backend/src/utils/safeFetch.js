// fetch() for user supplied URLs, protected against SSRF:
// only http(s), no private / loopback / link-local destinations, manual redirects, size limit.
import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivate(ip) {
	if (net.isIPv4(ip)) {
		const [a, b] = ip.split('.').map(Number);
		return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
			|| (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
	}
	const v = ip.toLowerCase();
	if (v.startsWith('::ffff:')) return isPrivate(v.slice(7));
	return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function assertPublic(url) {
	let u;
	try {
		u = new URL(url);
	} catch {
		throw new Error('invalid url');
	}
	if (!['http:', 'https:'].includes(u.protocol)) throw new Error('unsupported protocol');
	if (u.username || u.password) throw new Error('credentials in url');
	const host = u.hostname.replace(/^\[|\]$/g, '');
	const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
	if (!addrs.length || addrs.some((a) => isPrivate(a.address))) throw new Error('forbidden destination');
	return u;
}

export async function safeFetchBuffer(url, { maxBytes = 5 * 1024 * 1024, timeout = 10000 } = {}) {
	let current = url;
	for (let hop = 0; hop < 4; hop++) {
		await assertPublic(current);
		const res = await fetch(current, {
			redirect: 'manual',
			signal: AbortSignal.timeout(timeout),
			headers: { 'User-Agent': 'Hypertube/1.0' },
		});
		if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
			current = new URL(res.headers.get('location'), current).toString();
			continue;
		}
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const len = Number(res.headers.get('content-length') || 0);
		if (len > maxBytes) throw new Error('file too large');
		const reader = res.body.getReader();
		const chunks = [];
		let total = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.length;
			if (total > maxBytes) {
				reader.cancel().catch(() => {});
				throw new Error('file too large');
			}
			chunks.push(Buffer.from(value));
		}
		return Buffer.concat(chunks);
	}
	throw new Error('too many redirects');
}
