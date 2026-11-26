// Small client for the web app API (/web/*).
// The server answers { ok: true, ... } or { ok: false, error: { code, message, fields } }.

export class ApiError extends Error {
	constructor(error = {}) {
		super(error.message || error.code || 'error');
		this.code = error.code || 'internal_error';
		this.status = error.status || 0;
		this.fields = error.fields || null;
	}
}

const listeners = new Set();
export const onUnauthorized = (fn) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};

async function request(method, url, body, { signal } = {}) {
	const opts = { method, credentials: 'same-origin', signal, headers: { Accept: 'application/json' } };
	if (body instanceof FormData) {
		opts.body = body;
	} else if (body !== undefined) {
		opts.headers['Content-Type'] = 'application/json';
		opts.body = JSON.stringify(body);
	}
	let res;
	try {
		res = await fetch(url, opts);
	} catch (err) {
		if (err.name === 'AbortError') throw err;
		throw new ApiError({ code: 'network_error' });
	}
	let data = null;
	try {
		data = await res.json();
	} catch {
		// not our JSON: nginx answered alone (backend down, request too large...)
		const code = res.status === 413 ? 'payload_too_large'
			: [502, 503, 504].includes(res.status) ? 'server_unavailable' : 'internal_error';
		throw new ApiError({ code, status: res.status });
	}
	if (!data || data.ok === false) {
		const e = new ApiError(data?.error);
		if (e.code === 'unauthorized') listeners.forEach((fn) => fn());
		throw e;
	}
	return data;
}

export const api = {
	get: (url, opts) => request('GET', url, undefined, opts),
	post: (url, body, opts) => request('POST', url, body ?? {}, opts),
	patch: (url, body, opts) => request('PATCH', url, body ?? {}, opts),
	put: (url, body, opts) => request('PUT', url, body ?? {}, opts),
	del: (url, opts) => request('DELETE', url, undefined, opts),
};

/** External images go through our image proxy (no mixed origins, no broken images). */
export const img = (url) => (url ? (url.startsWith('/') ? url : `/media/img?u=${encodeURIComponent(url)}`) : null);

export function qs(params) {
	const p = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
	const s = p.toString();
	return s ? `?${s}` : '';
}
