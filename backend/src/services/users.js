import bcrypt from 'bcryptjs';
import { query, one } from '../db.js';
import { avatarUrl } from './avatar.js';
import { conflict, badRequest } from '../utils/http.js';
import { checkPassword } from '../utils/passwordPolicy.js';

const BCRYPT_ROUNDS = 12;

export const hashPassword = (pw) => bcrypt.hash(pw, BCRYPT_ROUNDS);
export const verifyPassword = (pw, hash) => (hash ? bcrypt.compare(pw, hash) : Promise.resolve(false));

export function publicUser(u) {
	return {
		id: u.id,
		username: u.username,
		firstName: u.first_name,
		lastName: u.last_name,
		avatarUrl: avatarUrl(u.avatar),
		createdAt: u.created_at,
	};
}

export function privateUser(u, providers = []) {
	return {
		...publicUser(u),
		email: u.email,
		language: u.language,
		hasPassword: !!u.password_hash,
		providers,
	};
}

export const findById = (id) => one('SELECT * FROM users WHERE id = $1', [id]);
export const findByUsername = (username) => one('SELECT * FROM users WHERE lower(username) = lower($1)', [username]);
export const findByEmail = (email) => one('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);

export async function providersOf(userId) {
	const { rows } = await query('SELECT provider FROM oauth_accounts WHERE user_id = $1 ORDER BY provider', [userId]);
	return rows.map((r) => r.provider);
}

export function assertPassword(pw, ctx) {
	const err = checkPassword(pw, ctx);
	if (err) throw badRequest('validation_error', 'Weak password', { password: err });
}

export async function assertAvailable({ username, email }, exceptId = 0) {
	const fields = {};
	if (username) {
		const u = await one('SELECT id FROM users WHERE lower(username) = lower($1) AND id <> $2', [username, exceptId]);
		if (u) fields.username = 'username.taken';
	}
	if (email) {
		const u = await one('SELECT id FROM users WHERE lower(email) = lower($1) AND id <> $2', [email, exceptId]);
		if (u) fields.email = 'email.taken';
	}
	if (Object.keys(fields).length) throw conflict('already_taken', 'Already taken', fields);
}

export async function createUser({ email, username, firstName, lastName, password, avatar = null, language = 'en' }) {
	await assertAvailable({ username, email });
	const hash = password ? await hashPassword(password) : null;
	try {
		return await one(
			`INSERT INTO users (email, username, first_name, last_name, password_hash, avatar, language)
			 VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
			[email, username, firstName, lastName, hash, avatar, language],
		);
	} catch (err) {
		if (err.code === '23505') throw conflict('already_taken', 'Already taken', { username: 'username.taken' });
		throw err;
	}
}

/** Finds a free username derived from `base` (for OAuth sign-ups). */
export async function uniqueUsername(base) {
	let clean = String(base || 'user').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 24);
	if (clean.length < 3) clean = `user${clean}`;
	for (let i = 0; i < 50; i++) {
		const candidate = i === 0 ? clean : `${clean}${Math.floor(Math.random() * 10000)}`;
		if (!(await findByUsername(candidate))) return candidate;
	}
	return `user${Date.now()}`;
}

/** Updates the given profile fields (already validated). */
export async function updateUser(id, patch) {
	const map = {
		username: 'username',
		email: 'email',
		firstName: 'first_name',
		lastName: 'last_name',
		language: 'language',
		avatar: 'avatar',
		passwordHash: 'password_hash',
	};
	const sets = [];
	const values = [];
	for (const [k, col] of Object.entries(map)) {
		if (patch[k] === undefined) continue;
		values.push(patch[k]);
		sets.push(`${col} = $${values.length}`);
	}
	if (patch.passwordHash !== undefined) sets.push('token_version = token_version + 1');
	if (!sets.length) return findById(id);
	values.push(id);
	try {
		return await one(`UPDATE users SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`, values);
	} catch (err) {
		if (err.code === '23505') throw conflict('already_taken', 'Already taken', { username: 'username.taken' });
		throw err;
	}
}
