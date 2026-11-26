import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, one } from '../../db.js';
import { ok, validate, parseId, notFound, AppError } from '../../utils/http.js';
import * as v from '../../utils/validators.js';
import {
	publicUser, privateUser, providersOf, assertAvailable, updateUser, assertPassword, hashPassword, verifyPassword, findById,
} from '../../services/users.js';
import { saveAvatar, deleteAvatar } from '../../services/avatar.js';
import { setSession } from '../../middleware/auth.js';
import { upload } from './auth.js';
import { posterUrl } from '../../services/catalog.js';

const router = Router();

router.get('/', async (req, res) => {
	const { q } = validate(z.object({ q: z.string().trim().max(30).optional() }), req.query);
	const { rows } = q
		? await query("SELECT * FROM users WHERE username ILIKE $1 ESCAPE '\\' ORDER BY username LIMIT 100",
			[`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`])
		: await query('SELECT * FROM users ORDER BY created_at DESC LIMIT 100');
	ok(res, { users: rows.map(publicUser) });
});

router.get('/me', async (req, res) => {
	ok(res, { user: privateUser(req.user, await providersOf(req.user.id)) });
});

const profileSchema = z.object({
	username: v.username.optional(),
	email: v.email.optional(),
	firstName: v.personName.optional(),
	lastName: v.personName.optional(),
	language: v.language.optional(),
});

router.patch('/me', async (req, res) => {
	const data = validate(profileSchema, req.body);
	await assertAvailable(data, req.user.id);
	const user = await updateUser(req.user.id, data);
	ok(res, { user: privateUser(user, await providersOf(user.id)) });
});

router.post('/me/avatar', upload.single('avatar'), async (req, res) => {
	if (!req.file) throw new AppError(400, 'validation_error', 'No file', { avatar: 'avatar.missing' });
	const name = await saveAvatar(req.file.buffer);
	const old = req.user.avatar;
	const user = await updateUser(req.user.id, { avatar: name });
	await deleteAvatar(old);
	ok(res, { user: privateUser(user, await providersOf(user.id)) });
});

router.delete('/me/avatar', async (req, res) => {
	await deleteAvatar(req.user.avatar);
	const user = await updateUser(req.user.id, { avatar: null });
	ok(res, { user: privateUser(user, await providersOf(user.id)) });
});

router.post('/me/password', async (req, res) => {
	const data = validate(z.object({
		currentPassword: z.string().max(128).optional(),
		newPassword: v.password,
	}), req.body);
	const u = req.user;
	if (u.password_hash && !(await verifyPassword(data.currentPassword || '', u.password_hash))) {
		throw new AppError(400, 'validation_error', 'Wrong password', { currentPassword: 'password.wrong' });
	}
	const err = (() => {
		try {
			assertPassword(data.newPassword, { username: u.username, firstName: u.first_name, lastName: u.last_name, email: u.email });
			return null;
		} catch (e) {
			return e;
		}
	})();
	if (err) throw new AppError(400, 'validation_error', 'Weak password', { newPassword: err.fields.password });
	const user = await updateUser(u.id, { passwordHash: await hashPassword(data.newPassword) });
	setSession(res, user); // token_version changed: other sessions are logged out
	ok(res);
});

// ---- API clients (OAuth2 client credentials for the REST API) ---------------

router.get('/me/clients', async (req, res) => {
	const { rows } = await query(
		'SELECT id, name, client_id, created_at FROM api_clients WHERE user_id = $1 ORDER BY id',
		[req.user.id],
	);
	ok(res, { clients: rows.map((r) => ({ id: r.id, name: r.name, clientId: r.client_id, createdAt: r.created_at })) });
});

router.post('/me/clients', async (req, res) => {
	const { name } = validate(z.object({
		name: z.string().trim().min(1, 'required').max(50, 'name.too_long').regex(/^[\p{L}\p{N} _.-]+$/u, 'name.invalid'),
	}), req.body);
	const count = await one('SELECT count(*)::int AS n FROM api_clients WHERE user_id = $1', [req.user.id]);
	if (count.n >= 10) throw new AppError(400, 'clients.limit', 'Too many API clients');
	const clientId = crypto.randomBytes(16).toString('hex');
	const secret = crypto.randomBytes(32).toString('base64url');
	const row = await one(
		'INSERT INTO api_clients (user_id, name, client_id, secret_hash) VALUES ($1, $2, $3, $4) RETURNING id, created_at',
		[req.user.id, name, clientId, await bcrypt.hash(secret, 10)],
	);
	ok(res, { client: { id: row.id, name, clientId, clientSecret: secret, createdAt: row.created_at } });
});

router.delete('/me/clients/:id', async (req, res) => {
	const id = parseId(req.params.id);
	if (!id) throw notFound();
	await query('DELETE FROM api_clients WHERE id = $1 AND user_id = $2', [id, req.user.id]);
	ok(res);
});

// ---- public profiles -------------------------------------------------------

router.get('/:id', async (req, res) => {
	const id = parseId(req.params.id);
	const user = id && (await findById(id));
	if (!user) throw notFound('user.not_found', 'User not found');
	const { rows: comments } = await query(
		`SELECT c.id, c.content, c.created_at, m.id AS movie_id, m.title
		 FROM comments c JOIN movies m ON m.id = c.movie_id
		 WHERE c.user_id = $1 ORDER BY c.created_at DESC LIMIT 10`,
		[id],
	);
	const { rows: watched } = await query(
		`SELECT m.id, m.title, m.year, m.poster, m.source, m.source_id FROM watched w JOIN movies m ON m.id = w.movie_id
		 WHERE w.user_id = $1 ORDER BY w.watched_at DESC LIMIT 12`,
		[id],
	);
	const { rows: awards } = await query(
		`SELECT v.category, m.id, m.title, m.year, m.poster FROM award_votes v JOIN movies m ON m.id = v.movie_id
		 WHERE v.user_id = $1 ORDER BY v.category`,
		[id],
	);
	ok(res, {
		awards: awards.map((a) => ({ category: a.category, movie: { id: a.id, title: a.title, year: a.year, poster: posterUrl(a) } })),
		user: publicUser(user),
		comments: comments.map((c) => ({ id: c.id, content: c.content, createdAt: c.created_at, movie: { id: c.movie_id, title: c.title } })),
		watched: watched.map((m) => ({ id: m.id, title: m.title, year: m.year, poster: posterUrl(m) })),
	});
});

export default router;
