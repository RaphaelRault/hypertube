// Subtitles embedded in the video file itself (e.g. SRT/ASS tracks of a .mkv).
// They are extracted to WebVTT with ffmpeg and take precedence over OpenSubtitles.
// Picture-based subtitles (PGS, VobSub) cannot be turned into text and are ignored.
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { one } from '../db.js';
import { config } from '../config.js';
import * as subtitles from '../services/subtitles.js';
import { completeFile, internalUrl, startDownload } from './playback.js';

export const TEXT_CODECS = ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'];

// ISO 639-2 (video files) -> ISO 639-1 (the rest of the app)
const ISO1 = {
	fre: 'fr', fra: 'fr', eng: 'en', spa: 'es', ger: 'de', deu: 'de', ita: 'it', por: 'pt', jpn: 'ja', chi: 'zh', zho: 'zh',
	rus: 'ru', ara: 'ar', dut: 'nl', nld: 'nl', pol: 'pl', swe: 'sv', kor: 'ko', tur: 'tr', dan: 'da', nor: 'no', fin: 'fi',
	gre: 'el', ell: 'el', heb: 'he', cze: 'cs', ces: 'cs', hun: 'hu', ukr: 'uk', rum: 'ro', ron: 'ro', cat: 'ca', hin: 'hi',
};
export const iso1 = (l) => {
	const s = String(l || '').toLowerCase();
	if (/^[a-z]{2}$/.test(s)) return s;
	return ISO1[s] || null;
};

/** One text track per language (the full one rather than the "forced" one). */
export function embeddedTextTracks(info) {
	const byLang = new Map();
	for (const t of info?.subtitleTracks || []) {
		if (!t.text) continue;
		const lang = iso1(t.lang) || 'und';
		const prev = byLang.get(lang);
		const better = !prev || (prev.forced && !t.forced) || (prev.forced === t.forced && t.default && !prev.default);
		if (better) byLang.set(lang, { ...t, lang2: lang });
	}
	return [...byLang.values()];
}

export const embeddedLangs = (info) => embeddedTextTracks(info).map((t) => t.lang2).filter((l) => l !== 'und');

function run(args, timeoutMs) {
	return new Promise((resolve, reject) => {
		const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
		let err = '';
		const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
		p.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
		p.on('error', (e) => {
			clearTimeout(timer);
			reject(e);
		});
		p.on('close', (code) => {
			clearTimeout(timer);
			if (code === 0) resolve();
			else reject(new Error(`ffmpeg exited with ${code}: ${err.trim().split('\n').pop() || ''}`));
		});
	});
}

const jobs = new Map();

/**
 * Extracts the embedded text subtitles of a movie (once).
 * Instant for a downloaded file; for a file being downloaded it runs in the background
 * and finishes with the download (subtitle packets are spread over the whole file).
 */
export function extractEmbedded(movieId) {
	if (jobs.has(movieId)) return jobs.get(movieId);
	const job = (async () => {
		const movie = await one('SELECT * FROM movies WHERE id = $1', [movieId]);
		if (!movie) return;
		const tracks = embeddedTextTracks(movie.video_info);
		if (!tracks.length) return;
		const done = new Set((await subtitles.list(movieId)).filter((s) => s.source === 'embedded').map((s) => s.lang));
		const todo = tracks.filter((t) => !done.has(t.lang2));
		if (!todo.length) return;
		const file = completeFile(movie);
		if (!file) await startDownload(movie);
		const dir = path.join(config.subtitlesDir, String(movieId));
		await fs.mkdir(dir, { recursive: true });
		const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file || internalUrl(movieId)];
		const outputs = todo.map((t) => ({ t, tmp: path.join(dir, `.embedded-${t.index}.vtt`) }));
		for (const o of outputs) args.push('-map', `0:s:${o.t.index}`, '-c:s', 'webvtt', '-f', 'webvtt', '-y', o.tmp);
		console.log(`[subtitles] movie ${movieId}: extracting ${outputs.length} embedded track(s)${file ? '' : ' (finishes with the download)'}`);
		await run(args, 12 * 3600 * 1000);
		for (const o of outputs) {
			const buf = await fs.readFile(o.tmp).catch(() => null);
			await fs.rm(o.tmp, { force: true });
			if (!buf || !buf.includes('-->')) continue;
			await subtitles.saveEmbedded(movieId, o.t.lang2, o.t.title, buf);
		}
		console.log(`[subtitles] movie ${movieId}: embedded subtitles ready`);
	})()
		.catch((err) => console.error(`[subtitles] movie ${movieId} embedded extraction:`, err.message))
		.finally(() => jobs.delete(movieId));
	jobs.set(movieId, job);
	return job;
}
