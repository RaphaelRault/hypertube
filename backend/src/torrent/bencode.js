// Minimal bencode implementation (BEP 3).
// Byte strings are decoded as Buffers, dictionary keys as utf8 strings.

class BencodeError extends Error {}

export function decode(buf, opts = {}) {
	const res = decodeAt(buf, 0, opts);
	return res.value;
}

/**
 * Decodes one bencoded value starting at `start`.
 * Returns { value, end } where `end` is the offset right after the value.
 * If opts.captureInfo is set, the raw byte span of the top-level "info" key
 * is returned as `infoRaw` (needed to compute the info-hash).
 */
export function decodeAt(buf, start = 0, opts = {}) {
	let i = start;
	let infoRaw = null;

	function readInt(term) {
		const end = buf.indexOf(term, i);
		if (end === -1) throw new BencodeError('unterminated integer');
		const n = Number(buf.toString('ascii', i, end));
		if (!Number.isFinite(n)) throw new BencodeError('invalid integer');
		i = end + 1;
		return n;
	}

	function value(depth) {
		if (i >= buf.length) throw new BencodeError('unexpected end of data');
		if (depth > 64) throw new BencodeError('nesting too deep');
		const c = buf[i];
		if (c === 0x69) { // i
			i++;
			return readInt(0x65);
		}
		if (c === 0x6c) { // l
			i++;
			const list = [];
			while (buf[i] !== 0x65) {
				if (i >= buf.length) throw new BencodeError('unterminated list');
				list.push(value(depth + 1));
			}
			i++;
			return list;
		}
		if (c === 0x64) { // d
			i++;
			const dict = {};
			while (buf[i] !== 0x65) {
				if (i >= buf.length) throw new BencodeError('unterminated dict');
				const key = value(depth + 1);
				if (!Buffer.isBuffer(key)) throw new BencodeError('dict key must be a string');
				const k = key.toString('utf8');
				const vStart = i;
				dict[k] = value(depth + 1);
				if (depth === 0 && k === 'info' && opts.captureInfo) infoRaw = buf.subarray(vStart, i);
			}
			i++;
			return dict;
		}
		if (c >= 0x30 && c <= 0x39) {
			const len = readInt(0x3a); // ':'
			if (len < 0 || i + len > buf.length) throw new BencodeError('string out of bounds');
			const s = buf.subarray(i, i + len);
			i += len;
			return s;
		}
		throw new BencodeError(`unexpected byte 0x${c.toString(16)} at ${i}`);
	}

	const v = value(0);
	return { value: v, end: i, infoRaw };
}

export function encode(value) {
	const parts = [];
	(function enc(v) {
		if (Buffer.isBuffer(v)) {
			parts.push(Buffer.from(`${v.length}:`), v);
		} else if (typeof v === 'string') {
			const b = Buffer.from(v, 'utf8');
			parts.push(Buffer.from(`${b.length}:`), b);
		} else if (typeof v === 'number') {
			parts.push(Buffer.from(`i${Math.trunc(v)}e`));
		} else if (Array.isArray(v)) {
			parts.push(Buffer.from('l'));
			v.forEach(enc);
			parts.push(Buffer.from('e'));
		} else if (v && typeof v === 'object') {
			parts.push(Buffer.from('d'));
			for (const k of Object.keys(v).sort()) {
				if (v[k] === undefined || v[k] === null) continue;
				enc(k);
				enc(v[k]);
			}
			parts.push(Buffer.from('e'));
		} else {
			throw new BencodeError(`cannot encode ${typeof v}`);
		}
	})(value);
	return Buffer.concat(parts);
}

export const str = (b) => (Buffer.isBuffer(b) ? b.toString('utf8') : b == null ? '' : String(b));
