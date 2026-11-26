// Error helpers.
// The web app (SPA) API answers HTTP 200 with { ok: false, error } for expected
// business errors so that the browser console stays clean; the public REST API
// (routes/api) uses real HTTP status codes.

export class AppError extends Error {
	constructor(status, code, message, fields) {
		super(message || code);
		this.status = status;
		this.code = code;
		this.fields = fields;
	}
}

export const badRequest = (code, message, fields) => new AppError(400, code, message, fields);
export const unauthorized = (code = 'unauthorized', message = 'Authentication required') => new AppError(401, code, message);
export const forbidden = (code = 'forbidden', message = 'Forbidden') => new AppError(403, code, message);
export const notFound = (code = 'not_found', message = 'Not found') => new AppError(404, code, message);
export const conflict = (code, message, fields) => new AppError(409, code, message, fields);

/** Sends a successful web response. */
export function ok(res, data = {}) {
	res.json({ ok: true, ...data });
}

/** Parses a positive integer id from a route param. */
export function parseId(value) {
	if (!/^\d{1,10}$/.test(String(value))) return null;
	const n = Number(value);
	return n > 0 && n <= 2147483647 ? n : null;
}

/** Zod error -> { field: messageCode } */
export function zodFields(error) {
	const fields = {};
	for (const issue of error.issues) {
		const key = issue.path.join('.') || '_';
		if (!fields[key]) fields[key] = issue.message;
	}
	return fields;
}

export function validate(schema, data) {
	const r = schema.safeParse(data ?? {});
	if (!r.success) throw badRequest('validation_error', 'Invalid data', zodFields(r.error));
	return r.data;
}
