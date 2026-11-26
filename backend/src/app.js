import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { loadSession, requireUser } from './middleware/auth.js';
import { AppError } from './utils/http.js';
import { avatarPath } from './services/avatar.js';
import { getImage } from './services/imageProxy.js';
import { getMovie } from './services/movies.js';
import { serveRaw } from './stream/stream.js';
import { config } from './config.js';
import authRoutes from './routes/web/auth.js';
import userRoutes from './routes/web/users.js';
import movieRoutes from './routes/web/movies.js';
import engineRoutes from './routes/web/engine.js';
import awardRoutes from './routes/web/awards.js';
import apiRoutes from './routes/api/index.js';

export function createApp() {
	const app = express();
	app.disable('x-powered-by');
	app.set('trust proxy', 1);
	app.set('etag', false);
	app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-origin' } }));
	app.use(cookieParser());

	app.get('/health', (_req, res) => res.json({ ok: true }));

	// ---- internal raw stream, only for ffmpeg/ffprobe running in this container -----
	app.get('/internal/raw/:id', async (req, res) => {
		const key = String(req.query.key || '');
		const a = Buffer.from(key);
		const b = Buffer.from(config.internalSecret);
		const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
		if (!local || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(404).end();
		const movie = await getMovie(Number(req.params.id));
		if (!movie) return res.status(404).end();
		try {
			await serveRaw(req, res, movie, { contentType: 'application/octet-stream' });
		} catch (err) {
			if (!res.headersSent) res.status(503).end();
		}
	});

	// ---- profile pictures --------------------------------------------------------
	app.get('/media/avatars/:name', (req, res) => {
		const p = avatarPath(req.params.name);
		if (!p || !fs.existsSync(p)) return res.status(404).end();
		res.set('Cache-Control', 'public, max-age=86400, immutable');
		res.type('image/webp').sendFile(p);
	});

	// ---- external images (covers, thumbnails, cast) through our origin --------------
	app.get('/media/img', async (req, res) => {
		const img = await getImage(req.query.u);
		res.set('Cache-Control', 'public, max-age=604800');
		res.type(img.type).send(img.body);
	});

	// ---- public REST API (OAuth2 bearer, real HTTP status codes) --------------------
	app.use('/api', apiRoutes);

	// ---- web app API (cookie session) ------------------------------------------------
	const web = express.Router();
	web.use(express.json({ limit: '50kb' }));
	web.use(loadSession);
	web.use('/auth', authRoutes);
	web.use('/users', requireUser, userRoutes);
	web.use('/', movieRoutes); // (requires a user from here on)
	web.use('/', engineRoutes);
	web.use('/', awardRoutes);
	web.use((_req, _res, next) => next(new AppError(404, 'not_found', 'Not found')));
	// eslint-disable-next-line no-unused-vars
	web.use((err, req, res, _next) => {
		if (res.headersSent) {
			res.destroy();
			return;
		}
		let e = err;
		if (err instanceof multer.MulterError) {
			const field = err.field === 'torrent' ? 'torrent' : 'avatar';
			e = new AppError(400, 'validation_error', err.message, { [field]: err.code === 'LIMIT_FILE_SIZE' ? `${field}.too_large` : `${field}.invalid` });
		} else if (err.type === 'entity.parse.failed') {
			e = new AppError(400, 'invalid_json', 'Malformed JSON');
		} else if (!(err instanceof AppError)) {
			console.error('[web]', req.method, req.originalUrl, err);
			e = new AppError(500, 'internal_error', 'Something went wrong');
		}
		// Media requests (video / subtitles) need a real status code.
		if (/^\/(stream|subtitles)\//.test(req.path)) return res.status(e.status).end();
		// The SPA reads { ok: false } (HTTP 200 keeps the browser console free of network errors).
		res.json({ ok: false, error: { code: e.code, message: e.message, status: e.status, fields: e.fields } });
	});
	app.use('/web', web);

	app.use((_req, res) => res.status(404).json({ error: 'not_found' }));
	return app;
}
