// Live information for the interface: torrent engine telemetry, server cache, "continue watching".
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { query } from '../../db.js';
import { ok } from '../../utils/http.js';
import { engine } from '../../torrent/engine.js';
import { config } from '../../config.js';
import { posterUrl } from '../../services/catalog.js';

const router = Router();
const RETENTION_DAYS = 30;

async function dirSize(dir) {
	let total = 0;
	let entries;
	try {
		entries = await fs.readdir(dir, { withFileTypes: true });
	} catch {
		return 0;
	}
	for (const e of entries) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) total += await dirSize(p);
		else {
			// real blocks on disk (downloads are sparse files)
			const st = await fs.stat(p).catch(() => null);
			if (st) total += Math.min(st.size, st.blocks * 512);
		}
	}
	return total;
}

let diskCache = { at: 0, value: null };
async function disk() {
	if (Date.now() - diskCache.at < 15000 && diskCache.value) return diskCache.value;
	let free = 0;
	let size = 0;
	try {
		const st = await fs.statfs(config.dataDir);
		free = st.bavail * st.bsize;
		size = st.blocks * st.bsize;
	} catch { /* unknown */ }
	const used = await dirSize(config.downloadsDir);
	diskCache = { at: Date.now(), value: { used, free, size } };
	return diskCache.value;
}

function torrentsSummary() {
	let downloadSpeed = 0;
	let peers = 0;
	let active = 0;
	for (const [, { torrent }] of engine.torrents) {
		if (!['metadata', 'downloading'].includes(torrent.state)) continue;
		const s = torrent.stats();
		active++;
		downloadSpeed += s.downloadSpeed;
		peers += s.peers;
	}
	return { downloadSpeed, peers, active };
}

/** Small summary polled by the top bar. */
router.get('/engine/summary', (_req, res) => {
	ok(res, torrentsSummary());
});

/** Downloads & server library page. */
router.get('/engine', async (_req, res) => {
	const { rows } = await query(
		`SELECT id, title, year, poster, backdrop, runtime, genres, download_status, download_error, file_size,
			video_info, downloaded_at, last_watched_at, created_at, source
		 FROM movies WHERE download_status <> 'idle'
		 ORDER BY (download_status = 'downloading') DESC, COALESCE(last_watched_at, downloaded_at, created_at) DESC
		 LIMIT 100`,
	);
	const movies = rows.map((m) => {
		const t = engine.get(m.id);
		const s = t ? t.stats() : null;
		const running = s && ['metadata', 'downloading'].includes(s.state);
		const lastUse = new Date(m.last_watched_at || m.downloaded_at || m.created_at);
		return {
			id: m.id,
			title: m.title,
			year: m.year,
			poster: posterUrl(m),
			genres: m.genres,
			status: m.download_status === 'ready' ? 'ready' : running ? s.state : m.download_status === 'error' ? 'error' : 'paused',
			error: m.download_error,
			progress: m.download_status === 'ready' ? 1 : s ? s.progress : 0,
			fileSize: Number(m.file_size) || s?.fileSize || 0,
			downloadSpeed: running ? s.downloadSpeed : 0,
			peers: running ? s.peers : 0,
			webSeeds: running ? s.webSeeds : 0,
			video: m.video_info ? {
				codec: m.video_info.videoCodec,
				height: m.video_info.height,
				duration: m.video_info.duration,
				mode: m.video_info.native ? 'direct' : 'transcode',
			} : null,
			lastWatchedAt: m.last_watched_at,
			purgeAt: new Date(lastUse.getTime() + RETENTION_DAYS * 86400000),
		};
	});
	ok(res, { ...torrentsSummary(), disk: await disk(), retentionDays: RETENTION_DAYS, movies });
});

/** Movies the user started and did not finish. */
router.get('/me/continue', async (req, res) => {
	const { rows } = await query(
		`SELECT m.id, m.title, m.year, m.poster, m.backdrop, m.runtime, m.genres, m.video_info, w.position, w.watched_at
		 FROM watched w JOIN movies m ON m.id = w.movie_id
		 WHERE w.user_id = $1 AND w.position > 30
		 ORDER BY w.watched_at DESC LIMIT 8`,
		[req.user.id],
	);
	const items = rows.map((m) => {
		const duration = m.video_info?.duration || (m.runtime ? m.runtime * 60 : 0);
		return {
			id: m.id,
			title: m.title,
			year: m.year,
			poster: posterUrl(m),
			backdrop: m.backdrop,
			genres: m.genres,
			position: m.position,
			duration,
			progress: duration ? Math.min(1, m.position / duration) : 0,
		};
	}).filter((m) => !m.duration || m.progress < 0.97);
	ok(res, { items });
});

export default router;
