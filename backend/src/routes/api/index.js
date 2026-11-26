// Public RESTful API, protected by OAuth2 (client credentials grant).
// Real HTTP semantics: status codes, verbs, Location headers, 401/403/404/405/415/422.
import crypto from 'node:crypto';
import express, { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, one } from '../../db.js';
import { AppError, parseId, zodFields } from '../../utils/http.js';
import * as v from '../../utils/validators.js';
import { loadBearer, requireBearer, sha256 } from '../../middleware/auth.js';
import { apiLimiter } from '../../middleware/rateLimit.js';
import { config } from '../../config.js';
import { assertAvailable, updateUser, assertPassword, hashPassword, findById } from '../../services/users.js';
import { saveAvatarFromUrl, deleteAvatar, avatarUrl } from '../../services/avatar.js';
import { frontPage } from '../../services/catalog.js';
import { getMovie, ensureDetails, addMagnet } from '../../services/movies.js';
import * as subtitles from '../../services/subtitles.js';
import { deleteMovie } from '../../services/cleanup.js';
import { openapi } from './openapi.js';

const api = Router();
const TOKEN_TTL = 3600;

const abs = (p) => (p ? (p.startsWith('http') ? p : `${config.publicUrl}${p}`) : null);
const link = (p) => `${config.publicUrl}/api${p}`;

function check(schema, data) {
	const r = schema.safeParse(data ?? {});
	if (!r.success) throw new AppError(422, 'validation_error', 'Invalid data', zodFields(r.error));
	return r.data;
}

/** Declares the allowed methods of a path; other methods get 405 + Allow header. */
function only(...methods) {
	const allowed = [...methods, ...(methods.includes('GET') ? ['HEAD'] : []), 'OPTIONS'];
	return (req, res) => {
		res.set('Allow', allowed.join(', '));
		if (req.method === 'OPTIONS') return res.status(204).end();
		res.status(405).json({ error: 'method_not_allowed', message: `${req.method} is not allowed on this resource`, allowed });
	};
}

function requireJson(req, _res, next) {
	if (['POST', 'PATCH', 'PUT'].includes(req.method) && Number(req.headers['content-length'] || 0) > 0
		&& !req.is('application/json') && !req.is('application/x-www-form-urlencoded')) {
		return next(new AppError(415, 'unsupported_media_type', 'Send application/json'));
	}
	next();
}

api.use(apiLimiter(240));
api.use(requireJson);
api.use(express.json({ limit: '50kb' }));
api.use(express.urlencoded({ extended: false, limit: '20kb' }));
api.use(loadBearer);

// ---- discovery -------------------------------------------------------------------

api.route('/')
	.get((_req, res) => res.json({
		name: 'Hypertube API',
		version: '1.0',
		authentication: 'OAuth2 client credentials: POST /api/oauth/token, then "Authorization: Bearer <token>"',
		documentation: link('/openapi.json'),
		links: {
			token: link('/oauth/token'),
			users: link('/users'),
			movies: link('/movies'),
			comments: link('/comments'),
		},
	}))
	.all(only('GET'));

api.route('/openapi.json').get((_req, res) => res.json(openapi())).all(only('GET'));

// ---- OAuth2 token endpoint (RFC 6749 §4.4) --------------------------------------

api.route('/oauth/token')
	.post(async (req, res) => {
		res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
		let clientId = req.body?.client_id;
		let clientSecret = req.body?.client_secret;
		const basic = /^Basic\s+(.+)$/i.exec(req.headers.authorization || '');
		if (basic) {
			const decoded = Buffer.from(basic[1], 'base64').toString();
			const i = decoded.indexOf(':');
			if (i > 0) {
				clientId = decodeURIComponent(decoded.slice(0, i));
				clientSecret = decodeURIComponent(decoded.slice(i + 1));
			}
		}
		const grant = req.body?.grant_type || 'client_credentials';
		if (grant !== 'client_credentials') {
			return res.status(400).json({ error: 'unsupported_grant_type', error_description: 'Only client_credentials is supported' });
		}
		if (typeof clientId !== 'string' || typeof clientSecret !== 'string' || !clientId || !clientSecret) {
			return res.status(400).json({ error: 'invalid_request', error_description: 'client_id and client_secret are required' });
		}
		const client = /^[a-f0-9]{32}$/.test(clientId) ? await one('SELECT * FROM api_clients WHERE client_id = $1', [clientId]) : null;
		if (!client || !(await bcrypt.compare(clientSecret.slice(0, 200), client.secret_hash))) {
			res.set('WWW-Authenticate', 'Basic realm="hypertube"');
			return res.status(401).json({ error: 'invalid_client', error_description: 'Client authentication failed' });
		}
		const token = crypto.randomBytes(32).toString('base64url');
		await query('DELETE FROM api_tokens WHERE expires_at < now()');
		await query(
			`INSERT INTO api_tokens (token_hash, client_id, user_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
			[sha256(token), client.id, client.user_id, TOKEN_TTL],
		);
		res.status(200).json({ access_token: token, token_type: 'Bearer', expires_in: TOKEN_TTL });
	})
	.all(only('POST'));

// ---- users -----------------------------------------------------------------------

function userResource(u, viewer) {
	const r = {
		id: u.id,
		username: u.username,
		first_name: u.first_name,
		last_name: u.last_name,
		profile_picture_url: abs(avatarUrl(u.avatar)),
		created_at: u.created_at,
	};
	if (viewer && viewer.id === u.id) {
		r.email = u.email;
		r.language = u.language;
	}
	r.links = { self: link(`/users/${u.id}`) };
	return r;
}

api.route('/users')
	.get(requireBearer, async (req, res) => {
		const { rows } = await query('SELECT id, username FROM users ORDER BY id');
		res.json(rows.map((u) => ({ id: u.id, username: u.username, links: { self: link(`/users/${u.id}`) } })));
	})
	.all(only('GET'));

async function loadUser(req) {
	const id = parseId(req.params.id);
	const user = id && (await findById(id));
	if (!user) throw new AppError(404, 'not_found', 'User not found');
	return user;
}

const userPatch = z.object({
	username: v.username.optional(),
	email: v.email.optional(),
	password: v.password.optional(),
	profile_picture_url: z.union([z.url({ protocol: /^https?$/, error: 'avatar.url_invalid' }).max(2000), z.null()]).optional(),
	first_name: v.personName.optional(),
	last_name: v.personName.optional(),
	language: v.language.optional(),
}).strict();

api.route('/users/:id')
	.get(requireBearer, async (req, res) => {
		res.json(userResource(await loadUser(req), req.apiUser));
	})
	.patch(requireBearer, async (req, res) => {
		const user = await loadUser(req);
		if (user.id !== req.apiUser.id) throw new AppError(403, 'forbidden', 'You can only modify your own profile');
		const data = check(userPatch, req.body);
		await assertAvailable(data, user.id);
		const patch = {
			username: data.username,
			email: data.email,
			firstName: data.first_name,
			lastName: data.last_name,
			language: data.language,
		};
		if (data.password !== undefined) {
			try {
				assertPassword(data.password, { username: data.username || user.username, email: data.email || user.email, firstName: user.first_name, lastName: user.last_name });
			} catch (e) {
				throw new AppError(422, 'validation_error', 'Weak password', e.fields);
			}
			patch.passwordHash = await hashPassword(data.password);
		}
		if (data.profile_picture_url !== undefined) {
			patch.avatar = data.profile_picture_url === null ? null : await saveAvatarFromUrl(data.profile_picture_url)
				.catch((e) => { throw new AppError(422, 'validation_error', 'Invalid picture', e.fields); });
		}
		const updated = await updateUser(user.id, patch);
		if (patch.avatar !== undefined && user.avatar !== updated.avatar) await deleteAvatar(user.avatar);
		res.json(userResource(updated, req.apiUser));
	})
	.all(only('GET', 'PATCH'));

// ---- movies ----------------------------------------------------------------------

api.route('/movies')
	.get(async (_req, res) => {
		const rows = await frontPage(50);
		res.json(rows.map((m) => ({
			id: m.id,
			name: m.title,
			year: m.year,
			rating: m.rating === null ? null : Number(m.rating),
			links: { self: link(`/movies/${m.id}`) },
		})));
	})
	.post(requireBearer, async (req, res) => {
		const data = check(z.object({ magnet: v.magnet, title: z.string().trim().max(200).optional() }), req.body);
		const movie = await addMagnet(data.magnet, req.apiUser.id, data.title);
		res.status(201).location(link(`/movies/${movie.id}`)).json({ id: movie.id, name: movie.title, links: { self: link(`/movies/${movie.id}`) } });
	})
	.all(only('GET', 'POST'));

async function loadMovie(req) {
	const id = parseId(req.params.id);
	const movie = id && (await getMovie(id));
	if (!movie) throw new AppError(404, 'not_found', 'Movie not found');
	return movie;
}

api.route('/movies/:id')
	.get(async (req, res) => {
		const m = await ensureDetails(await loadMovie(req));
		const subs = await subtitles.list(m.id);
		const count = await one('SELECT count(*)::int AS n FROM comments WHERE movie_id = $1', [m.id]);
		res.json({
			id: m.id,
			name: m.title,
			imdb_rating: m.rating === null ? null : Number(m.rating),
			production_year: m.year,
			length: m.runtime,
			available_subtitles: [...new Set(subs.map((s) => s.lang))],
			comments_count: count.n,
			summary: m.summary,
			genres: m.genres,
			directors: m.directors,
			producers: m.producers,
			cast: (m.cast_members || []).map((c) => c.name),
			cover_url: m.poster,
			imdb_id: m.imdb_id,
			source: m.source,
			download_status: m.download_status,
			links: { self: link(`/movies/${m.id}`), comments: link(`/movies/${m.id}/comments`) },
		});
	})
	.delete(requireBearer, async (req, res) => {
		const m = await loadMovie(req);
		if (m.source !== 'magnet' || m.added_by !== req.apiUser.id) {
			throw new AppError(403, 'forbidden', 'Only movies you added yourself can be deleted');
		}
		await deleteMovie(m.id);
		res.status(204).end();
	})
	.all(only('GET', 'DELETE'));

// ---- comments --------------------------------------------------------------------

const COMMENT_SELECT = 'SELECT c.*, u.username FROM comments c JOIN users u ON u.id = c.user_id';

const commentResource = (c) => ({
	id: c.id,
	comment: c.content,
	username: c.username,
	date: c.created_at,
	updated_at: c.updated_at,
	movie_id: c.movie_id,
	links: { self: link(`/comments/${c.id}`), movie: link(`/movies/${c.movie_id}`), author: link(`/users/${c.user_id}`) },
});

async function createComment(req, res, movieId) {
	const movie = await getMovie(movieId);
	if (!movie) throw new AppError(404, 'not_found', 'Movie not found');
	const c = await one('INSERT INTO comments (user_id, movie_id, content) VALUES ($1, $2, $3) RETURNING id',
		[req.apiUser.id, movie.id, req.body.comment.trim()]);
	const row = await one(`${COMMENT_SELECT} WHERE c.id = $1`, [c.id]);
	res.status(201).location(link(`/comments/${c.id}`)).json(commentResource(row));
}

api.route('/movies/:id/comments')
	.get(requireBearer, async (req, res) => {
		const m = await loadMovie(req);
		const { rows } = await query(`${COMMENT_SELECT} WHERE c.movie_id = $1 ORDER BY c.created_at DESC`, [m.id]);
		res.json(rows.map(commentResource));
	})
	.post(requireBearer, async (req, res) => {
		const m = await loadMovie(req);
		check(z.object({ comment: v.commentContent, movie_id: z.any().optional() }), req.body);
		await createComment(req, res, m.id);
	})
	.all(only('GET', 'POST'));

api.route('/comments')
	.get(requireBearer, async (req, res) => {
		const { limit } = check(z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }), req.query);
		const { rows } = await query(`${COMMENT_SELECT} ORDER BY c.created_at DESC LIMIT $1`, [limit]);
		res.json(rows.map(commentResource));
	})
	.post(requireBearer, async (req, res) => {
		const data = check(z.object({ comment: v.commentContent, movie_id: z.coerce.number().int().positive() }), req.body);
		await createComment(req, res, data.movie_id);
	})
	.all(only('GET', 'POST'));

async function loadComment(req) {
	const id = parseId(req.params.id);
	const c = id && (await one(`${COMMENT_SELECT} WHERE c.id = $1`, [id]));
	if (!c) throw new AppError(404, 'not_found', 'Comment not found');
	return c;
}

api.route('/comments/:id')
	.get(requireBearer, async (req, res) => {
		res.json(commentResource(await loadComment(req)));
	})
	.patch(requireBearer, async (req, res) => {
		const c = await loadComment(req);
		if (c.user_id !== req.apiUser.id) throw new AppError(403, 'forbidden', 'You can only modify your own comments');
		const data = check(z.object({ comment: v.commentContent, username: z.string().max(30).optional() }), req.body);
		if (data.username !== undefined && data.username.toLowerCase() !== req.apiUser.username.toLowerCase()) {
			throw new AppError(403, 'forbidden', 'username does not match the authenticated user');
		}
		await query('UPDATE comments SET content = $2, updated_at = now() WHERE id = $1', [c.id, data.comment]);
		res.json(commentResource(await loadComment(req)));
	})
	.delete(requireBearer, async (req, res) => {
		const c = await loadComment(req);
		if (c.user_id !== req.apiUser.id) throw new AppError(403, 'forbidden', 'You can only delete your own comments');
		await query('DELETE FROM comments WHERE id = $1', [c.id]);
		res.status(204).end();
	})
	.all(only('GET', 'PATCH', 'DELETE'));

// ---- everything else -------------------------------------------------------------

api.use((req, res) => {
	res.status(404).json({ error: 'not_found', message: `No resource at ${req.method} ${req.originalUrl}` });
});

// eslint-disable-next-line no-unused-vars
api.use((err, req, res, _next) => {
	if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json', message: 'Malformed JSON body' });
	if (err.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
	if (err instanceof AppError) {
		const status = err.code === 'validation_error' ? 422 : err.status;
		return res.status(status).json({ error: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) });
	}
	console.error('[api]', err);
	res.status(500).json({ error: 'internal_error' });
});

export default api;
