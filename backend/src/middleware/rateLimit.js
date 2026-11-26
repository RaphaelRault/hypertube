import { rateLimit } from 'express-rate-limit';

/**
 * Rate limiter (15 min window). Web API style answer (HTTP 200 + ok:false).
 * `key` lets a route count per account instead of per IP.
 */
export function limiter(max, key) {
	return rateLimit({
		windowMs: 15 * 60 * 1000,
		limit: max,
		...(key ? { keyGenerator: key } : {}),
		standardHeaders: 'draft-7',
		legacyHeaders: false,
		handler: (_req, res) => res.json({ ok: false, error: { code: 'too_many_requests', message: 'Too many attempts, try again later' } }),
	});
}

/** Same for the REST API, with a real 429. */
export function apiLimiter(max) {
	return rateLimit({
		windowMs: 60 * 1000,
		limit: max,
		standardHeaders: 'draft-7',
		legacyHeaders: false,
		handler: (_req, res) => res.status(429).json({ error: 'too_many_requests', message: 'Rate limit exceeded' }),
	});
}
