// Client-side validation (the server validates everything again).

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const USERNAME_RE = /^[A-Za-z0-9_.-]{3,30}$/;
export const NAME_RE = /^[\p{L}][\p{L}\p{M} '-]*$/u;

export function passwordError(pw) {
	if (!pw) return 'required';
	if (pw.length < 8) return 'password.too_short';
	if (pw.length > 128) return 'password.too_long';
	if (!/[a-z]/.test(pw)) return 'password.lowercase';
	if (!/[A-Z]/.test(pw)) return 'password.uppercase';
	if (!/[0-9]/.test(pw)) return 'password.digit';
	if (!/[^A-Za-z0-9]/.test(pw)) return 'password.symbol';
	return null;
}

export function validateProfile(v, { partial = false } = {}) {
	const e = {};
	const need = (k) => !partial || v[k] !== undefined;
	if (need('email')) {
		if (!v.email?.trim()) e.email = 'required';
		else if (!EMAIL_RE.test(v.email.trim()) || v.email.length > 254) e.email = 'email.invalid';
	}
	if (need('username')) {
		if (!v.username?.trim()) e.username = 'required';
		else if (v.username.trim().length < 3) e.username = 'username.too_short';
		else if (v.username.trim().length > 30) e.username = 'username.too_long';
		else if (!USERNAME_RE.test(v.username.trim())) e.username = 'username.invalid';
	}
	for (const k of ['firstName', 'lastName']) {
		if (!need(k)) continue;
		const s = v[k]?.trim();
		if (!s) e[k] = 'required';
		else if (s.length > 50) e[k] = 'name.too_long';
		else if (!NAME_RE.test(s)) e[k] = 'name.invalid';
	}
	return e;
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export function imageError(file) {
	if (!file) return null;
	if (!IMAGE_TYPES.includes(file.type)) return 'avatar.invalid';
	if (file.size > 5 * 1024 * 1024) return 'avatar.too_large';
	return null;
}

export const MAGNET_RE = /^magnet:\?.*xt=urn:btih:([0-9a-fA-F]{40}|[A-Za-z2-7]{32})/;
