import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { one } from '../db.js';
import { AppError } from '../utils/http.js';

export const SESSION_COOKIE = 'ht_session';
const SESSION_DAYS = 7;

export function setSession(res, user) {
	const token = jwt.sign({ uid: user.id, tv: user.token_version }, config.jwtSecret, {
		expiresIn: `${SESSION_DAYS}d`,
		algorithm: 'HS256',
	});
	res.cookie(SESSION_COOKIE, token, {
		httpOnly: true,
		sameSite: 'lax',
		secure: config.secureCookies,
		maxAge: SESSION_DAYS * 24 * 3600 * 1000,
		path: '/',
	});
}

export function clearSession(res) {
	res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: config.secureCookies, path: '/' });
}

/** Loads req.user from the session cookie (if any). Never fails. */
export async function loadSession(req, _res, next) {
	req.user = null;
	const token = req.cookies?.[SESSION_COOKIE];
	if (!token) return next();
	try {
		const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
		const user = await one('SELECT * FROM users WHERE id = $1', [payload.uid]);
		if (user && user.token_version === payload.tv) req.user = user;
	} catch {
		/* invalid or expired session */
	}
	next();
}

export function requireUser(req, _res, next) {
	if (!req.user) return next(new AppError(401, 'unauthorized', 'Authentication required'));
	next();
}

// ---- REST API (OAuth2 bearer tokens) ------------------------------------

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Loads req.apiUser from "Authorization: Bearer <token>". */
export async function loadBearer(req, _res, next) {
	req.apiUser = null;
	req.bearerInvalid = false;
	const h = req.headers.authorization || '';
	const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/i.exec(h);
	if (!m) {
		if (h) req.bearerInvalid = true;
		return next();
	}
	const row = await one(
		`SELECT u.* FROM api_tokens t JOIN users u ON u.id = t.user_id
		 WHERE t.token_hash = $1 AND t.expires_at > now()`,
		[sha256(m[1])],
	);
	if (row) req.apiUser = row;
	else req.bearerInvalid = true;
	next();
}

export function requireBearer(req, res, next) {
	if (req.apiUser) return next();
	res.set('WWW-Authenticate', req.bearerInvalid
		? 'Bearer realm="hypertube", error="invalid_token"'
		: 'Bearer realm="hypertube"');
	res.status(401).json({ error: 'unauthorized', message: 'A valid Bearer access token is required (POST /api/oauth/token).' });
}
