// HTTP/FTP seeding, "GetRight style" (BEP 19).
// A web seed is an HTTP server hosting the torrent content: pieces are fetched with Range requests.

function fileUrl(base, meta, file) {
	const enc = (s) => encodeURIComponent(s);
	if (!meta.multiFile) return base.endsWith('/') ? base + enc(meta.name) : base;
	const root = base.endsWith('/') ? base : `${base}/`;
	return `${root}${enc(meta.name)}/${file.pathParts.map(enc).join('/')}`;
}

export class WebSeed {
	constructor(url, meta) {
		this.url = url;
		this.meta = meta;
		this.failures = 0;
		this.active = 0;
		this.disabled = false;
		this.downloaded = 0;
	}

	/** Downloads the full content of piece `index` and returns it (not verified). */
	async fetchPiece(index, signal) {
		const meta = this.meta;
		const start = index * meta.pieceLength;
		const end = start + meta.pieceSize(index); // exclusive
		const chunks = [];
		for (const file of meta.files) {
			const fStart = file.offset;
			const fEnd = file.offset + file.length;
			if (fEnd <= start || fStart >= end || file.length === 0) continue;
			const from = Math.max(start, fStart) - fStart;
			const to = Math.min(end, fEnd) - fStart; // exclusive
			if (file.padding) {
				chunks.push(Buffer.alloc(to - from));
				continue;
			}
			const res = await fetch(fileUrl(this.url, meta, file), {
				headers: { Range: `bytes=${from}-${to - 1}`, 'User-Agent': 'Hypertube/1.0' },
				redirect: 'follow',
				signal,
			});
			if (res.status !== 206 && res.status !== 200) throw new Error(`webseed HTTP ${res.status}`);
			let buf = Buffer.from(await res.arrayBuffer());
			if (res.status === 200) buf = buf.subarray(from, to); // server ignored the range
			if (buf.length !== to - from) throw new Error('webseed short read');
			chunks.push(buf);
		}
		const data = Buffer.concat(chunks);
		this.downloaded += data.length;
		return data;
	}
}
