import { z } from 'zod';
import { config } from '../config.js';

// Messages are i18n keys displayed by the frontend.
export const username = z.string({ error: 'required' }).trim()
	.min(3, 'username.too_short')
	.max(30, 'username.too_long')
	.regex(/^[A-Za-z0-9_.-]+$/, 'username.invalid');

export const email = z.string({ error: 'required' }).trim().toLowerCase()
	.max(254, 'email.invalid')
	.pipe(z.email('email.invalid'));

export const personName = z.string({ error: 'required' }).trim()
	.min(1, 'required')
	.max(50, 'name.too_long')
	.regex(/^[\p{L}][\p{L}\p{M} '\-]*$/u, 'name.invalid');

export const password = z.string({ error: 'required' }).min(1, 'required').max(128, 'password.too_long');

export const language = z.enum(config.languages, { error: 'language.invalid' });

export const commentContent = z.string({ error: 'required' }).trim()
	.min(1, 'comment.empty')
	.max(1000, 'comment.too_long');

export const magnet = z.string({ error: 'required' }).trim()
	.max(4096, 'magnet.invalid')
	.regex(/^magnet:\?/i, 'magnet.invalid')
	.regex(/xt=urn:btih:([0-9a-fA-F]{40}|[A-Za-z2-7]{32})/, 'magnet.invalid');
