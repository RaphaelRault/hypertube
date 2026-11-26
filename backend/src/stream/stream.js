// HTTP video delivery:
//  - direct:    byte ranges of the original file (mp4/webm), served while it is downloading
//  - transcode: ffmpeg converts on the fly to fragmented MP4 (H.264/AAC), e.g. for mkv/avi,
//               or to deliver a lower resolution
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream';
import { engine } from '../torrent/engine.js';
import { completeFile, startDownload, waitMetadata, internalUrl, probe, qualitiesFor } from './playback.js';

const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm' };

function parseRange(header, size) {
	const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
	if (!m) return null;
	let start;
	let end;
	if (m[1] === '') {
		const suffix = Number(m[2]);
		if (!suffix) return 'invalid';
		start = Math.max(0, size - suffix);
		end = size - 1;
	} else {
		start = Number(m[1]);
		end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
	}
	if (start > end || start >= size) return 'invalid';
	return { start, end };
}

/** Serves the raw video file with Range support, from disk or from the running torrent. */
export async function serveRaw(req, res, movie, { contentType } = {}) {
	const file = completeFile(movie);
	if (file) {
		const ext = path.extname(movie.extra?.originalFileName || file).toLowerCase();
		return res.sendFile(file, {
			acceptRanges: true,
			cacheControl: false,
			headers: { 'Content-Type': contentType || MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' },
		});
	}
	const torrent = await startDownload(movie);
	await waitMetadata(torrent);
	const f = torrent.videoFile;
	const size = f.length;
	const range = parseRange(req.headers.range, size);
	const ext = path.extname(f.name).toLowerCase();
	res.set({
		'Accept-Ranges': 'bytes',
		'Content-Type': contentType || MIME[ext] || 'application/octet-stream',
		'Cache-Control': 'no-store',
	});
	if (range === 'invalid') {
		res.set('Content-Range', `bytes */${size}`);
		return res.status(416).end();
	}
	const start = range ? range.start : 0;
	const end = range ? range.end : size - 1;
	res.status(range ? 206 : 200);
	if (range) res.set('Content-Range', `bytes ${start}-${end}/${size}`);
	res.set('Content-Length', String(end - start + 1));
	if (req.method === 'HEAD') return res.end();
	const stream = torrent.createReadStream(f, start, end);
	pipeline(stream, res, () => stream.destroy());
	req.on('close', () => stream.destroy());
}

// ---- transcoding -----------------------------------------------------------------

const canCopyVideo = (info, quality) => quality === 'source' && info.videoCodec === 'h264'
	&& ['yuv420p', 'yuvj420p'].includes(info.pixFmt) && !/10/.test(info.profile || '');

function keyframesBetween(input, from, to) {
	return new Promise((resolve) => {
		const args = ['-v', 'error', '-select_streams', 'v:0', '-skip_frame', 'nokey',
			'-read_intervals', `${from.toFixed(3)}%${to.toFixed(3)}`,
			'-show_entries', 'frame=pts_time,best_effort_timestamp_time', '-of', 'csv=p=0', input];
		const p = spawn('ffprobe', args);
		let out = '';
		const timer = setTimeout(() => p.kill('SIGKILL'), 30000);
		p.stdout.on('data', (d) => { out += d; });
		p.on('error', () => resolve([]));
		p.on('close', () => {
			clearTimeout(timer);
			resolve(out.split(/\r?\n/).flatMap((l) => l.split(',')).map(Number).filter((n) => Number.isFinite(n)));
		});
	});
}

/**
 * Where the converted stream will really start when asked to start at `t`.
 * When the video is copied (no re-encoding), ffmpeg can only start on a keyframe: the stream
 * then begins at the keyframe before `t`. The player needs this exact time to display the
 * right position and to keep the subtitles in sync.
 */
export async function seekPoint(movie, t, quality) {
	const info = await probe(movie.id);
	const duration = info.duration || 0;
	let start = Math.max(0, Math.min(Number(t) || 0, duration ? duration - 1 : Infinity));
	if (start === 0 || !canCopyVideo(info, quality)) return start;
	const input = completeFile(movie) || internalUrl(movie.id);
	if (!completeFile(movie)) await startDownload(movie);
	const base = info.startTime || 0;
	for (const window of [15, 60]) {
		const frames = (await keyframesBetween(input, base + Math.max(0, start - window), base + start + 0.05))
			.map((x) => x - base)
			.filter((x) => x <= start + 0.05);
		if (frames.length) {
			start = Math.max(0, Math.max(...frames));
			return Math.round(start * 1000) / 1000;
		}
	}
	return start;
}

const running = new Map(); // "user:movie" -> ChildProcess

export async function serveTranscoded(req, res, movie, userId) {
	const info = await probe(movie.id);
	const duration = info.duration || 0;
	let start = Number(req.query.start) || 0;
	if (!Number.isFinite(start) || start < 0) start = 0;
	if (duration && start > duration - 1) start = Math.max(0, duration - 1);
	const allowed = qualitiesFor(info);
	const quality = allowed.includes(String(req.query.quality)) ? String(req.query.quality) : 'source';
	const tracks = info.audioTracks?.length || 1;
	let audio = Number.parseInt(req.query.audio, 10);
	if (!Number.isInteger(audio) || audio < 0 || audio >= tracks) audio = 0;

	const input = completeFile(movie) || internalUrl(movie.id);
	if (!completeFile(movie)) await startDownload(movie);

	const canCopy = canCopyVideo(info, quality);
	const video = canCopy
		? ['-c:v', 'copy']
		: [
			'-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
			'-g', '48', '-keyint_min', '48', '-sc_threshold', '0',
			...(quality !== 'source' ? ['-vf', `scale=-2:${Number(quality)}`] : ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2']),
		];
	const args = [
		'-hide_banner', '-loglevel', 'error', '-nostdin',
		// stream copy: `start` is a keyframe (see seekPoint), aim just after it so ffmpeg picks this one
		...(start > 0 ? ['-ss', (canCopy ? start + 0.02 : start).toFixed(3)] : []),
		'-i', input,
		'-map', '0:v:0', '-map', `0:a:${audio}?`,
		...video,
		'-c:a', 'aac', '-ac', '2', '-b:a', '160k',
		'-sn', '-dn',
		'-avoid_negative_ts', 'make_zero',
		'-movflags', 'frag_keyframe+empty_moov+default_base_moof',
		'-frag_duration', '2000000',
		'-f', 'mp4', 'pipe:1',
	];

	// one conversion per user and movie: a seek kills the previous one
	const key = `${userId}:${movie.id}`;
	const previous = running.get(key);
	if (previous) previous.kill('SIGKILL');

	const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
	running.set(key, ff);
	let stderr = '';
	ff.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
	ff.on('error', (err) => console.error('[ffmpeg]', err.message));
	ff.on('close', (code, signal) => {
		if (running.get(key) === ff) running.delete(key);
		if (code && signal !== 'SIGKILL' && stderr) console.error(`[ffmpeg] movie ${movie.id} exited ${code}: ${stderr.trim().split('\n').pop()}`);
	});

	res.status(200).set({
		'Content-Type': 'video/mp4',
		'Cache-Control': 'no-store',
		'X-Content-Type-Options': 'nosniff',
	});
	ff.stdout.pipe(res);
	const stop = () => ff.kill('SIGKILL');
	req.on('close', stop);
	res.on('close', stop);
}

export function stopAllFor(movieId) {
	for (const [key, proc] of running) if (key.endsWith(`:${movieId}`)) proc.kill('SIGKILL');
	return engine.stop(movieId);
}
