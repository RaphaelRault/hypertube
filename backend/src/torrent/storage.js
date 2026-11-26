// Disk storage for the selected files of a torrent.
// Only the selected files are written (sparse files); pieces overlapping
// non-selected files are verified in memory and only the useful part is kept.
import fs from 'node:fs/promises';
import path from 'node:path';

export function safeExt(name) {
	const ext = path.extname(name || '').toLowerCase();
	return /^\.[a-z0-9]{1,5}$/.test(ext) ? ext : '';
}

export class Storage {
	constructor(dir, meta, files) {
		this.dir = dir;
		this.meta = meta;
		this.files = files;
		this.handles = new Map();
		this.closed = false;
	}

	pathOf(file) {
		return path.join(this.dir, `file-${file.index}${safeExt(file.name)}`);
	}

	async open() {
		await fs.mkdir(this.dir, { recursive: true });
		for (const file of this.files) {
			const p = this.pathOf(file);
			let fh;
			try {
				fh = await fs.open(p, 'r+');
			} catch {
				fh = await fs.open(p, 'w+');
			}
			const st = await fh.stat();
			if (st.size !== file.length) await fh.truncate(file.length);
			this.handles.set(file.index, fh);
		}
	}

	async writePiece(index, buf) {
		const start = index * this.meta.pieceLength;
		const end = start + buf.length;
		for (const file of this.files) {
			const fStart = file.offset;
			const fEnd = file.offset + file.length;
			if (fEnd <= start || fStart >= end) continue;
			const from = Math.max(start, fStart);
			const to = Math.min(end, fEnd);
			const fh = this.handles.get(file.index);
			if (!fh) continue;
			await fh.write(buf, from - start, to - from, from - fStart);
		}
	}

	async read(file, position, length) {
		const fh = this.handles.get(file.index);
		if (!fh) throw new Error('file not open');
		const buf = Buffer.alloc(length);
		const { bytesRead } = await fh.read(buf, 0, length, position);
		return buf.subarray(0, bytesRead);
	}

	async close() {
		if (this.closed) return;
		this.closed = true;
		for (const fh of this.handles.values()) await fh.close().catch(() => {});
		this.handles.clear();
	}
}
