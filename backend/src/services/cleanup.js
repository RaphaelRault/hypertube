// Movies not watched for a month are deleted from the server.
import fs from 'node:fs/promises';
import path from 'node:path';
import { query } from '../db.js';
import { engine } from '../torrent/engine.js';
import { config } from '../config.js';
import { stopAllFor } from '../stream/stream.js';

async function removeFiles(movieId) {
	await stopAllFor(movieId);
	await fs.rm(engine.dirFor(movieId), { recursive: true, force: true });
}

export async function purgeUnwatched() {
	const { rows } = await query(
		`SELECT id FROM movies
		 WHERE download_status <> 'idle'
		   AND COALESCE(last_watched_at, downloaded_at, created_at) < now() - interval '30 days'`,
	);
	for (const { id } of rows) {
		await removeFiles(id);
		await query(
			`UPDATE movies SET download_status = 'idle', download_error = NULL, file_name = NULL, file_size = NULL,
				downloaded_at = NULL, video_info = NULL WHERE id = $1`,
			[id],
		);
		console.log(`[cleanup] movie ${id} not watched for 30 days: files deleted`);
	}
}

export async function deleteMovie(movieId) {
	await removeFiles(movieId);
	await fs.rm(path.join(config.subtitlesDir, String(movieId)), { recursive: true, force: true });
	await query('DELETE FROM movies WHERE id = $1', [movieId]);
}

export function scheduleCleanup() {
	const run = () => purgeUnwatched().catch((err) => console.error('[cleanup]', err.message));
	setTimeout(run, 30 * 1000);
	setInterval(run, 60 * 60 * 1000);
}
