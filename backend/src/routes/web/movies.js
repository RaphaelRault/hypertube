import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { query, one } from '../../db.js';
import { ok, validate, parseId, notFound, forbidden, AppError } from '../../utils/http.js';
import * as v from '../../utils/validators.js';
import { library, frontPage, listItem } from '../../services/catalog.js';
import multer from 'multer';
import { getMovie, ensureDetails, serializeMovie, addMagnet, addTorrentFile, canLinkTmdb, linkTmdb } from '../../services/movies.js';
import { searchMovies, tmdbEnabled } from '../../services/tmdb.js';
import * as subtitles from '../../services/subtitles.js';
import { publicUser } from '../../services/users.js';
import { startDownload, status, probe, completeFile } from '../../stream/playback.js';
import { extractEmbedded, embeddedLangs } from '../../stream/embeddedSubs.js';
import { serveRaw, serveTranscoded, seekPoint } from '../../stream/stream.js';
import { requireUser } from '../../middleware/auth.js';
import { deleteMovie } from '../../services/cleanup.js';
import { limiter } from '../../middleware/rateLimit.js';

const router = Router();

// Public: top movies for the landing page
router.get('/front', async (_req, res) => {
	const rows = await frontPage(18);
	ok(res, { movies: rows.map((m) => listItem(m)) });
});

router.use(requireUser);

const year = z.coerce.number().int().min(1870).max(2100);
const libSchema = z.object({
	q: z.string().trim().max(100).optional().transform((s) => s || undefined),
	page: z.coerce.number().int().min(1).max(500).default(1),
	sort: z.enum(['name', 'year', 'rating', 'popularity', 'added']).optional(),
	source: z.enum(['archive', 'peertube', 'community']).optional(),
	order: z.enum(['asc', 'desc']).optional(),
	genre: z.string().trim().max(40).optional().transform((s) => s || undefined),
	minRating: z.coerce.number().min(0).max(10).optional(),
	yearFrom: year.optional(),
	yearTo: year.optional(),
});

router.get('/library', async (req, res) => {
	const p = validate(libSchema, req.query);
	ok(res, await library(p, req.user.id));
});

router.post('/movies', limiter(30), async (req, res) => {
	const data = validate(z.object({
		magnet: v.magnet,
		title: z.string().trim().max(200).optional().transform((s) => s || undefined),
	}), req.body);
	const movie = await addMagnet(data.magnet, req.user.id, data.title);
	ok(res, { movie: { id: movie.id } });
});

// .torrent upload: small files only, content checked by the bencode parser (not by the extension)
const torrentUpload = multer({
	storage: multer.memoryStorage(),
	limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 5, fieldSize: 1024 },
	fileFilter: (_req, file, cb) => {
		const okName = /\.torrent$/i.test(file.originalname || '');
		const okType = ['application/x-bittorrent', 'application/octet-stream', ''].includes(file.mimetype || '');
		if (!okName || !okType) return cb(new AppError(400, 'validation_error', 'Not a torrent file', { torrent: 'torrent.invalid' }));
		cb(null, true);
	},
});

// one file per request: the page sends several .torrent files one after the other (up to 20 at once)
router.post('/movies/torrent', limiter(60, (req) => `torrent:${req.user.id}`), torrentUpload.single('torrent'), async (req, res) => {
	if (!req.file) throw new AppError(400, 'validation_error', 'No file', { torrent: 'torrent.missing' });
	const { title } = validate(z.object({ title: z.string().trim().max(200).optional().transform((s) => s || undefined) }), req.body);
	const movie = await addTorrentFile(req.file.buffer, req.user.id, title);
	ok(res, { movie: { id: movie.id, title: movie.title } });
});

async function loadMovie(req) {
	const id = parseId(req.params.id);
	const movie = id && (await getMovie(id));
	if (!movie) throw notFound('movie.not_found', 'Movie not found');
	return movie;
}

router.get('/movies/:id', async (req, res) => {
	const movie = await ensureDetails(await loadMovie(req));
	const w = await one('SELECT position, watched_at FROM watched WHERE user_id = $1 AND movie_id = $2', [req.user.id, movie.id]);
	const adder = movie.added_by ? await one('SELECT id, username FROM users WHERE id = $1', [movie.added_by]) : null;
	ok(res, {
		movie: serializeMovie(movie),
		addedBy: adder ? { id: adder.id, username: adder.username } : null,
		watched: !!w,
		position: w?.position || 0,
		canDelete: movie.source === 'magnet' && movie.added_by === req.user.id,
		canLink: tmdbEnabled() && canLinkTmdb(movie, req.user),
	});
});

// ---- manual TMDB association (community films the automatic match missed or got wrong) ----

router.get('/movies/:id/tmdb', limiter(120, (req) => `tmdb:${req.user.id}`), async (req, res) => {
	const movie = await loadMovie(req);
	if (!canLinkTmdb(movie, req.user)) throw forbidden();
	const p = validate(z.object({
		q: z.string().trim().min(1, 'required').max(100),
		year: year.optional().or(z.literal('').transform(() => undefined)),
	}), req.query);
	ok(res, { results: await searchMovies(p.q, p.year) });
});

router.put('/movies/:id/tmdb', limiter(30, (req) => `tmdb-link:${req.user.id}`), async (req, res) => {
	const movie = await loadMovie(req);
	if (!canLinkTmdb(movie, req.user)) throw forbidden();
	const { tmdbId } = validate(z.object({ tmdbId: z.coerce.number().int().positive().max(1e9) }), req.body);
	const updated = await linkTmdb(movie, tmdbId);
	ok(res, { movie: serializeMovie(updated) });
});

router.delete('/movies/:id', async (req, res) => {
	const movie = await loadMovie(req);
	if (movie.source !== 'magnet' || movie.added_by !== req.user.id) throw forbidden();
	await deleteMovie(movie.id);
	ok(res);
});

// ---- playback ---------------------------------------------------------------------

router.post('/movies/:id/play', async (req, res) => {
	let movie = await ensureDetails(await loadMovie(req));
	await startDownload(movie);
	await query(
		`INSERT INTO watched (user_id, movie_id) VALUES ($1, $2)
		 ON CONFLICT (user_id, movie_id) DO UPDATE SET watched_at = now()`,
		[req.user.id, movie.id],
	);
	await query('UPDATE movies SET last_watched_at = now() WHERE id = $1', [movie.id]);
	// subtitles of the video file first (extraction), OpenSubtitles only for the missing languages
	const embedded = completeFile(movie) ? embeddedLangs(movie.video_info) : [];
	if (movie.video_info) extractEmbedded(movie.id);
	subtitles.ensure(movie, req.user.language, { embedded });
	movie = await getMovie(movie.id);
	ok(res, { status: await status(movie) });
});

router.get('/movies/:id/status', async (req, res) => {
	const movie = await loadMovie(req);
	const st = await status(movie);
	if (st.state === 'downloading' && !st.video && movie.file_name) probe(movie.id).catch(() => {});
	ok(res, { status: st, subtitles: await subtitles.list(movie.id) });
});

router.post('/movies/:id/progress', async (req, res) => {
	const movie = await loadMovie(req);
	const { position } = validate(z.object({ position: z.coerce.number().min(0).max(1e6) }), req.body);
	await query('UPDATE watched SET position = $3 WHERE user_id = $1 AND movie_id = $2', [req.user.id, movie.id, position]);
	await query('UPDATE movies SET last_watched_at = now() WHERE id = $1', [movie.id]);
	ok(res);
});

router.get('/stream/:id/direct', async (req, res) => {
	const movie = await loadMovie(req);
	await serveRaw(req, res, movie);
});

router.get('/stream/:id/seekpoint', async (req, res) => {
	const movie = await loadMovie(req);
	const { t, quality } = validate(z.object({
		t: z.coerce.number().min(0).max(1e6),
		quality: z.enum(['source', '1080', '720', '480', '360']).default('source'),
	}), req.query);
	ok(res, { start: await seekPoint(movie, t, quality) });
});

router.get('/movies/:id/subtitles/available', async (req, res) => {
	const movie = await ensureDetails(await loadMovie(req));
	ok(res, { languages: await subtitles.availableLanguages(movie, embeddedLangs(movie.video_info)) });
});

router.post('/movies/:id/subtitles', limiter(60), async (req, res) => {
	const movie = await ensureDetails(await loadMovie(req));
	const { lang } = validate(z.object({ lang: z.enum(subtitles.AVAILABLE_LANGS) }), req.body);
	// present in the video file and the file is on the server: extract it rather than download it
	if (completeFile(movie) && embeddedLangs(movie.video_info).includes(lang)) {
		await Promise.race([extractEmbedded(movie.id), new Promise((r) => setTimeout(r, 60000))]);
	}
	const found = await subtitles.fetchLanguage(movie, lang);
	ok(res, { found, subtitles: await subtitles.list(movie.id) });
});

router.get('/stream/:id/transcode', async (req, res) => {
	const movie = await loadMovie(req);
	await serveTranscoded(req, res, movie, req.user.id);
});

router.get('/subtitles/:id.vtt', async (req, res) => {
	const id = parseId(req.params.id);
	const file = id && (await subtitles.filePath(id));
	if (!file || !fs.existsSync(file)) throw notFound();
	res.type('text/vtt; charset=utf-8');
	res.set('Cache-Control', 'private, max-age=3600');
	res.sendFile(file);
});

// ---- comments ---------------------------------------------------------------------

export function serializeComment(c) {
	return {
		id: c.id,
		content: c.content,
		createdAt: c.created_at,
		updatedAt: c.updated_at,
		movieId: c.movie_id,
		author: publicUser({
			id: c.user_id, username: c.username, first_name: c.first_name, last_name: c.last_name, avatar: c.avatar, created_at: c.user_created_at,
		}),
	};
}

export const COMMENT_SELECT = `SELECT c.*, u.username, u.first_name, u.last_name, u.avatar, u.created_at AS user_created_at
	FROM comments c JOIN users u ON u.id = c.user_id`;

router.get('/movies/:id/comments', async (req, res) => {
	const movie = await loadMovie(req);
	const { rows } = await query(`${COMMENT_SELECT} WHERE c.movie_id = $1 ORDER BY c.created_at DESC LIMIT 200`, [movie.id]);
	ok(res, { comments: rows.map(serializeComment) });
});

router.post('/movies/:id/comments', limiter(60), async (req, res) => {
	const movie = await loadMovie(req);
	const { content } = validate(z.object({ content: v.commentContent }), req.body);
	const c = await one('INSERT INTO comments (user_id, movie_id, content) VALUES ($1, $2, $3) RETURNING id', [req.user.id, movie.id, content]);
	const row = await one(`${COMMENT_SELECT} WHERE c.id = $1`, [c.id]);
	ok(res, { comment: serializeComment(row) });
});

router.patch('/comments/:id', async (req, res) => {
	const id = parseId(req.params.id);
	const c = id && (await one('SELECT * FROM comments WHERE id = $1', [id]));
	if (!c) throw notFound();
	if (c.user_id !== req.user.id) throw forbidden();
	const { content } = validate(z.object({ content: v.commentContent }), req.body);
	await query('UPDATE comments SET content = $2, updated_at = now() WHERE id = $1', [id, content]);
	ok(res, { comment: serializeComment(await one(`${COMMENT_SELECT} WHERE c.id = $1`, [id])) });
});

router.delete('/comments/:id', async (req, res) => {
	const id = parseId(req.params.id);
	const c = id && (await one('SELECT * FROM comments WHERE id = $1', [id]));
	if (!c) throw notFound();
	if (c.user_id !== req.user.id) throw new AppError(403, 'forbidden', 'You can only delete your own comments');
	await query('DELETE FROM comments WHERE id = $1', [id]);
	ok(res);
});

export default router;
