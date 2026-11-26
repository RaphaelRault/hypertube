import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import { z } from 'zod';
import { query, one } from '../../db.js';
import { ok, validate, badRequest, AppError } from '../../utils/http.js';
import * as v from '../../utils/validators.js';
import {
	createUser, findByUsername, findByEmail, verifyPassword, privateUser, providersOf,
	assertPassword, hashPassword, updateUser, uniqueUsername, findById,
} from '../../services/users.js';
import { saveAvatar, saveAvatarFromUrl } from '../../services/avatar.js';
import { setSession, clearSession, sha256 } from '../../middleware/auth.js';
import { sendPasswordReset } from '../../services/mailer.js';
import { PROVIDERS, enabledProviders, authorizeUrl, exchangeCode } from '../../services/oauthProviders.js';
import { config, originOf } from '../../config.js';
import { limiter } from '../../middleware/rateLimit.js';

const router = Router();
const DUMMY_HASH = bcrypt.hashSync('timing-safe-dummy', 12);

export const upload = multer({
	storage: multer.memoryStorage(),
	limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 20, fieldSize: 10 * 1024 },
	fileFilter: (_req, file, cb) => {
		if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
			return cb(badRequest('avatar.invalid', 'Unsupported image', { avatar: 'avatar.invalid' }));
		}
		cb(null, true);
	},
});

router.get('/me', async (req, res) => {
	const user = req.user ? privateUser(req.user, await providersOf(req.user.id)) : null;
	ok(res, { user, providers: enabledProviders() });
});

const registerSchema = z.object({
	email: v.email,
	username: v.username,
	firstName: v.personName,
	lastName: v.personName,
	password: v.password,
	language: v.language.optional(),
});

router.post('/register', limiter(60), upload.single('avatar'), async (req, res) => {
	const data = validate(registerSchema, req.body);
	assertPassword(data.password, data);
	let avatar = null;
	if (req.file) avatar = await saveAvatar(req.file.buffer);
	const user = await createUser({ ...data, avatar, language: data.language || 'en' });
	setSession(res, user);
	ok(res, { user: privateUser(user, []) });
});

const loginSchema = z.object({
	username: z.string({ error: 'required' }).trim().min(1, 'required').max(254),
	password: z.string({ error: 'required' }).min(1, 'required').max(128),
});

router.post('/login', limiter(10, (req) => `login:${String(req.body?.username || '').toLowerCase().slice(0, 254)}`), async (req, res) => {
	const { username, password } = validate(loginSchema, req.body);
	const user = username.includes('@') ? await findByEmail(username) : await findByUsername(username);
	// Always run bcrypt to avoid leaking which usernames exist through timing.
	const valid = await verifyPassword(password, user?.password_hash || DUMMY_HASH);
	if (!user || !user.password_hash || !valid) {
		throw new AppError(401, 'invalid_credentials', 'Invalid username or password');
	}
	setSession(res, user);
	ok(res, { user: privateUser(user, await providersOf(user.id)) });
});

router.post('/logout', (req, res) => {
	clearSession(res);
	ok(res);
});

router.post('/forgot-password', limiter(5, (req) => `forgot:${String(req.body?.email || '').toLowerCase().slice(0, 254)}`), async (req, res) => {
	const { email } = validate(z.object({ email: v.email }), req.body);
	const user = await findByEmail(email);
	if (user) {
		const token = crypto.randomBytes(32).toString('base64url');
		await query('DELETE FROM password_resets WHERE user_id = $1', [user.id]);
		await query(
			"INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
			[sha256(token), user.id],
		);
		try {
			await sendPasswordReset(user, token, originOf(req));
		} catch (err) {
			console.error('[mail] cannot send reset email:', err.message);
			throw new AppError(503, 'mail_unavailable', 'Cannot send email right now');
		}
	}
	// Same answer whether the account exists or not (no user enumeration).
	ok(res);
});

router.post('/reset-password', limiter(20), async (req, res) => {
	const { token, password } = validate(z.object({
		token: z.string().min(20).max(200),
		password: v.password,
	}), req.body);
	const row = await one(
		'SELECT * FROM password_resets WHERE token_hash = $1 AND used = false AND expires_at > now()',
		[sha256(token)],
	);
	if (!row) throw badRequest('reset.invalid_token', 'This link is invalid or expired');
	const user = await findById(row.user_id);
	assertPassword(password, { username: user.username, firstName: user.first_name, lastName: user.last_name, email: user.email });
	const updated = await updateUser(user.id, { passwordHash: await hashPassword(password) });
	await query('UPDATE password_resets SET used = true WHERE user_id = $1', [user.id]);
	setSession(res, updated);
	ok(res);
});

// ---- OAuth -----------------------------------------------------------------

const STATE_COOKIE = 'ht_oauth_state';

router.get('/oauth/:provider', (req, res) => {
	const provider = req.params.provider;
	if (!PROVIDERS[provider] || !enabledProviders().some((p) => p.id === provider)) {
		return res.redirect('/login?error=oauth_unavailable');
	}
	const state = crypto.randomBytes(24).toString('base64url');
	res.cookie(STATE_COOKIE, `${provider}.${state}`, {
		httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: 10 * 60 * 1000, path: '/web/auth/oauth',
	});
	res.redirect(authorizeUrl(provider, state, req));
});

function sameState(cookie, provider, state) {
	if (typeof cookie !== 'string' || typeof state !== 'string') return false;
	const a = Buffer.from(cookie);
	const b = Buffer.from(`${provider}.${state}`);
	return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const clip = (s, fallback) => {
	const c = String(s || '').replace(/[<>]/g, '').trim().slice(0, 50);
	return c || fallback;
};

router.get('/oauth/:provider/callback', async (req, res) => {
	const provider = req.params.provider;
	const fail = (code) => res.redirect(`/login?error=${code}`);
	const stateCookie = req.cookies?.[STATE_COOKIE];
	res.clearCookie(STATE_COOKIE, { path: '/web/auth/oauth' });
	if (!PROVIDERS[provider]) return fail('oauth_unavailable');
	if (req.query.error) return fail('oauth_denied');
	if (!sameState(stateCookie, provider, req.query.state) || typeof req.query.code !== 'string') return fail('oauth_state');

	let profile;
	try {
		profile = await exchangeCode(provider, req.query.code, req);
	} catch (err) {
		console.error(`[oauth:${provider}]`, err.message);
		return fail('oauth_failed');
	}

	const linked = await one(
		'SELECT u.* FROM oauth_accounts a JOIN users u ON u.id = a.user_id WHERE a.provider = $1 AND a.provider_user_id = $2',
		[provider, profile.id],
	);
	if (linked) {
		setSession(res, linked);
		return res.redirect('/library');
	}

	// Logged in user linking a new provider from their profile page
	if (req.user) {
		await query('INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
			[provider, profile.id, req.user.id]);
		return res.redirect('/profile?linked=1');
	}

	const email = typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
	if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('oauth_no_email');

	let user = await findByEmail(email);
	if (user) {
		// Only trust the provider's e-mail if it verified it, otherwise this would allow account takeover.
		if (!profile.emailVerified) return fail('oauth_email_taken');
	} else {
		let avatar = null;
		if (profile.avatarUrl) avatar = await saveAvatarFromUrl(profile.avatarUrl).catch(() => null);
		user = await createUser({
			email,
			username: await uniqueUsername(profile.username),
			firstName: clip(profile.firstName, 'User'),
			lastName: clip(profile.lastName, 'User'),
			password: null,
			avatar,
		});
	}
	await query('INSERT INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
		[provider, profile.id, user.id]);
	setSession(res, user);
	res.redirect('/library');
});

export default router;
