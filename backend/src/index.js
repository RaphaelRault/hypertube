import fs from 'node:fs/promises';
import { config } from './config.js';
import { migrate, query, pool } from './db.js';
import { createApp } from './app.js';
import { init as initPlayback, startDownload } from './stream/playback.js';
import { scheduleCleanup } from './services/cleanup.js';
import { warmUp } from './services/catalog.js';
import { engine } from './torrent/engine.js';

process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

async function main() {
	for (const dir of [config.downloadsDir, config.uploadsDir, config.subtitlesDir]) await fs.mkdir(dir, { recursive: true });
	await migrate();
	initPlayback();

	const app = createApp();
	const server = app.listen(config.port, () => console.log(`[hypertube] backend listening on :${config.port}`));
	const oauth = Object.entries(config.oauth).filter(([, c]) => c.id && c.secret).map(([k]) => k);
	console.log(`[config] TMDB: ${config.tmdbKey ? 'on' : 'OFF (no ratings / posters)'} | OAuth: ${oauth.join(', ') || 'NONE (no login buttons)'} | OpenSubtitles: ${config.opensubtitles.apiKey ? 'on' : 'off'}`);
	server.requestTimeout = 0; // long video streams
	server.headersTimeout = 65000;

	// Resume downloads interrupted by a restart (downloads keep running in the background).
	const { rows } = await query("SELECT * FROM movies WHERE download_status = 'downloading'");
	for (const movie of rows) startDownload(movie).catch(() => {});

	scheduleCleanup();
	warmUp();

	const stop = async () => {
		server.close();
		for (const key of [...engine.torrents.keys()]) await engine.stop(key).catch(() => {});
		await pool.end().catch(() => {});
		process.exit(0);
	};
	process.on('SIGTERM', stop);
	process.on('SIGINT', stop);
}

main().catch((err) => {
	console.error('[hypertube] fatal', err);
	process.exit(1);
});
