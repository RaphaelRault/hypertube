// Glue between movies (database) and the torrent engine: start downloads,
// probe the video with ffprobe, decide direct play vs on-the-fly conversion.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { engine } from '../torrent/engine.js';
import { query, one } from '../db.js';
import { config } from '../config.js';
import * as subtitles from '../services/subtitles.js';
import { AppError } from '../utils/http.js';
import { extractEmbedded, TEXT_CODECS } from './embeddedSubs.js';

const NATIVE_EXT = ['.mp4', '.m4v', '.webm'];
const NATIVE_VIDEO = ['h264', 'vp8', 'vp9', 'av1'];
const NATIVE_AUDIO = ['aac', 'mp3', 'opus', 'vorbis', 'flac'];
const QUALITIES = [1080, 720, 480, 360];
const BUFFER_SECONDS = 45;

const probes = new Map(); // movieId -> Promise<info>
const subtitleWatchers = new Map();

export const internalUrl = (movieId) => `http://127.0.0.1:${config.port}/internal/raw/${movieId}?key=${config.internalSecret}`;

export function storedFilePath(movie) {
	if (!movie.file_name || !/^file-\d+(\.[a-z0-9]{1,5})?$/.test(movie.file_name)) return null;
	return path.join(engine.dirFor(movie.id), movie.file_name);
}

/** Path of the fully downloaded file, or null. */
export function completeFile(movie) {
	if (movie.download_status !== 'ready') return null;
	const p = storedFilePath(movie);
	return p && fs.existsSync(p) ? p : null;
}

function sourceOf(movie) {
	if (movie.magnet) return { magnet: movie.magnet };
	if (movie.torrent_url) return { torrentUrl: movie.torrent_url, infoHash: movie.info_hash || undefined };
	return null;
}

export function init() {
	engine.on('metadata', async (key, torrent) => {
		const f = torrent.videoFile;
		const stored = path.basename(torrent.storage.pathOf(f));
		await query(
			`UPDATE movies SET info_hash = $2, file_name = $3, file_size = $4, download_status = 'downloading',
				download_error = NULL, extra = extra || $5 WHERE id = $1`,
			[Number(key), torrent.infoHash, stored, f.length, { originalFileName: f.name }],
		).catch((err) => console.error('[playback] metadata update', err.message));
		watchTorrentSubtitles(Number(key), torrent);
		probe(Number(key)).catch(() => {});
	});
	engine.on('done', async (key, torrent) => {
		await query("UPDATE movies SET download_status = 'ready', downloaded_at = now() WHERE id = $1", [Number(key)])
			.catch((err) => console.error('[playback] done update', err.message));
		await subtitles.importFromTorrent(Number(key), torrent);
		extractEmbedded(Number(key));
		console.log(`[playback] movie ${key} fully downloaded`);
	});
	engine.on('failed', async (key, message) => {
		await query("UPDATE movies SET download_status = 'error', download_error = $2 WHERE id = $1", [Number(key), message.slice(0, 500)])
			.catch(() => {});
	});
}

function watchTorrentSubtitles(movieId, torrent) {
	if (torrent.selected.length <= 1 || subtitleWatchers.has(movieId)) return;
	const timer = setInterval(async () => {
		const extras = torrent.selected.filter((f) => f !== torrent.videoFile);
		if (torrent.state === 'destroyed' || torrent.state === 'error') {
			clearInterval(timer);
			subtitleWatchers.delete(movieId);
			return;
		}
		if (extras.every((f) => torrent.isFileComplete(f))) {
			clearInterval(timer);
			await subtitles.importFromTorrent(movieId, torrent);
		}
	}, 3000);
	subtitleWatchers.set(movieId, timer);
}

/** Starts the download of a movie if its file is not on the server yet. */
export async function startDownload(movie) {
	if (completeFile(movie)) return null;
	const src = sourceOf(movie);
	if (!src) throw new AppError(400, 'stream.no_source', 'No torrent available for this video');
	let torrent;
	try {
		torrent = engine.start(movie.id, src);
	} catch (err) {
		throw new AppError(400, 'stream.no_source', err.message);
	}
	if (movie.download_status !== 'downloading') {
		await query("UPDATE movies SET download_status = 'downloading', download_error = NULL WHERE id = $1", [movie.id]);
	}
	return torrent;
}

/** Waits for the torrent metadata (needed to know which file to stream). */
export function waitMetadata(torrent, timeoutMs = 60000) {
	if (torrent.meta && torrent.videoFile) return Promise.resolve();
	if (torrent.state === 'error') return Promise.reject(new Error(torrent.error));
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			cleanup();
			reject(new Error('metadata timeout'));
		}, timeoutMs);
		const onMeta = () => {
			cleanup();
			resolve();
		};
		const onErr = (msg) => {
			cleanup();
			reject(new Error(msg));
		};
		function cleanup() {
			clearTimeout(timer);
			torrent.off('metadata', onMeta);
			torrent.off('error-state', onErr);
		}
		torrent.on('metadata', onMeta);
		torrent.on('error-state', onErr);
	});
}

// ---- ffprobe -------------------------------------------------------------------

function runProbe(input) {
	return new Promise((resolve, reject) => {
		const p = spawn('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', input]);
		let out = '';
		const timer = setTimeout(() => p.kill('SIGKILL'), 180000);
		p.stdout.on('data', (d) => { out += d; });
		p.on('error', (err) => {
			clearTimeout(timer);
			reject(err);
		});
		p.on('close', (code) => {
			clearTimeout(timer);
			if (code !== 0) return reject(new Error(`ffprobe exited with ${code}`));
			try {
				resolve(JSON.parse(out));
			} catch (err) {
				reject(err);
			}
		});
	});
}

function summarize(data, fileName, fileSize) {
	const v = (data.streams || []).find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
	const a = (data.streams || []).find((s) => s.codec_type === 'audio');
	const duration = Number(data.format?.duration) || Number(v?.duration) || 0;
	const ext = path.extname(fileName || '').toLowerCase();
	const formatName = data.format?.format_name || '';
	const h264Ok = v?.codec_name !== 'h264' || (['yuv420p', 'yuvj420p'].includes(v.pix_fmt) && !/10/.test(v.profile || ''));
	const native = !!v && NATIVE_EXT.includes(ext) && /mp4|mov|webm|matroska/.test(formatName)
		&& NATIVE_VIDEO.includes(v.codec_name) && h264Ok && (!a || NATIVE_AUDIO.includes(a.codec_name));
	const bitRate = Number(data.format?.bit_rate) || (duration ? Math.round((fileSize * 8) / duration) : 0);
	return {
		format: formatName,
		duration,
		videoCodec: v?.codec_name || null,
		audioCodec: a?.codec_name || null,
		width: v?.width || null,
		height: v?.height || null,
		pixFmt: v?.pix_fmt || null,
		profile: v?.profile || null,
		bitRate,
		startTime: Number(data.format?.start_time) || 0,
		v: 3,
		// subtitle tracks inside the file (text ones can be extracted, picture ones cannot)
		subtitleTracks: (data.streams || []).filter((s) => s.codec_type === 'subtitle').map((s, i) => ({
			index: i,
			lang: s.tags?.language && s.tags.language !== 'und' ? String(s.tags.language).toLowerCase().slice(0, 8) : null,
			title: s.tags?.title ? String(s.tags.title).slice(0, 60) : null,
			codec: s.codec_name || null,
			text: TEXT_CODECS.includes(s.codec_name),
			forced: s.disposition?.forced === 1,
			default: s.disposition?.default === 1,
		})),
		// every audio track (language, title...), to let the viewer choose
		audioTracks: (data.streams || []).filter((s) => s.codec_type === 'audio').map((s, i) => ({
			index: i,
			lang: s.tags?.language && s.tags.language !== 'und' ? String(s.tags.language).toLowerCase().slice(0, 8) : null,
			title: s.tags?.title ? String(s.tags.title).slice(0, 60) : null,
			codec: s.codec_name || null,
			channels: s.channels || null,
			default: s.disposition?.default === 1,
		})),
		native,
		audioLanguage: a?.tags?.language || null,
	};
}

/** Runs ffprobe once per movie (blocks on the torrent pieces it needs). */
export function probe(movieId) {
	if (probes.has(movieId)) return probes.get(movieId);
	const job = (async () => {
		const movie = await one('SELECT * FROM movies WHERE id = $1', [movieId]);
		if (movie.video_info?.duration && movie.video_info.v >= 3) return movie.video_info;
		const file = completeFile(movie);
		const data = await runProbe(file || internalUrl(movieId));
		const info = summarize(data, movie.extra?.originalFileName || movie.file_name, Number(movie.file_size) || 0);
		await query('UPDATE movies SET video_info = $2 WHERE id = $1', [movieId, info]);
		if (info.subtitleTracks.some((t) => t.text)) extractEmbedded(movieId);
		return info;
	})();
	probes.set(movieId, job);
	job.catch((err) => {
		console.error(`[probe] movie ${movieId}:`, err.message);
		setTimeout(() => probes.delete(movieId), 15000);
	});
	return job;
}

export function qualitiesFor(info) {
	const h = info?.height || 0;
	const list = QUALITIES.filter((q) => !h || q < h - 20);
	return ['source', ...list.map(String)];
}

/** State of a movie for the player. */
export async function status(movie) {
	const file = completeFile(movie);
	const torrent = engine.get(movie.id);
	const info = movie.video_info?.duration ? movie.video_info : null;
	const base = {
		state: movie.download_status,
		error: movie.download_error,
		progress: 0,
		downloadSpeed: 0,
		peers: 0,
		webSeeds: 0,
		fileSize: Number(movie.file_size) || 0,
		buffered: 0,
		required: 0,
		canPlay: false,
		video: info
			? {
				mode: info.native ? 'direct' : 'transcode',
				duration: info.duration,
				width: info.width,
				height: info.height,
				videoCodec: info.videoCodec,
				audioCodec: info.audioCodec,
				qualities: qualitiesFor(info),
				audioTracks: info.audioTracks || [],
			}
			: null,
	};
	if (file) {
		if (!info) probe(movie.id).catch(() => {});
		return { ...base, state: 'ready', progress: 1, canPlay: !!info };
	}
	// older analyses did not list the audio tracks: analyse again in the background
	if (info && !(info.v >= 3) && (file || torrent?.meta)) probe(movie.id).catch(() => {});
	if (!torrent) return base;
	const s = torrent.stats();
	const state = s.state === 'done' ? 'ready' : s.state === 'error' ? 'error' : s.state === 'metadata' ? 'metadata' : 'downloading';
	let required = 0;
	if (s.fileSize) {
		const rate = info?.bitRate || 4_000_000;
		required = Math.min(s.fileSize, Math.max(8 * 1024 * 1024, Math.min(150 * 1024 * 1024, (rate / 8) * BUFFER_SECONDS)));
	}
	return {
		...base,
		state,
		error: s.error || base.error,
		progress: s.progress,
		downloadSpeed: s.downloadSpeed,
		peers: s.peers,
		webSeeds: s.webSeeds,
		fileSize: s.fileSize,
		buffered: s.contiguous,
		required,
		canPlay: !!info && (s.state === 'done' || s.contiguous >= required),
	};
}
