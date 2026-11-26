// OAuth2 "authorization code" strategies (Omniauth equivalent), implemented by hand.
import { config, originOf } from '../config.js';

const json = async (res) => {
	if (!res.ok) throw new Error(`provider HTTP ${res.status}`);
	return res.json();
};

const get = (url, token, extra = {}) => fetch(url, {
	headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'Hypertube', ...extra },
	signal: AbortSignal.timeout(10000),
}).then(json);

function splitName(full, fallback) {
	const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
	if (!parts.length) return { firstName: fallback, lastName: fallback };
	return { firstName: parts[0], lastName: parts.slice(1).join(' ') || parts[0] };
}

export const PROVIDERS = {
	'42': {
		label: '42',
		authorize: 'https://api.intra.42.fr/oauth/authorize',
		token: 'https://api.intra.42.fr/oauth/token',
		scope: 'public',
		async profile(token) {
			const me = await get('https://api.intra.42.fr/v2/me', token);
			return {
				id: String(me.id),
				email: me.email,
				emailVerified: true,
				username: me.login,
				firstName: me.first_name || me.usual_first_name || me.login,
				lastName: me.last_name || me.login,
				avatarUrl: me.image?.versions?.medium || me.image?.link || null,
			};
		},
	},
	github: {
		label: 'GitHub',
		authorize: 'https://github.com/login/oauth/authorize',
		token: 'https://github.com/login/oauth/access_token',
		scope: 'read:user user:email',
		async profile(token) {
			const me = await get('https://api.github.com/user', token);
			let email = null;
			let verified = false;
			try {
				const emails = await get('https://api.github.com/user/emails', token);
				const primary = emails.find((e) => e.primary) || emails[0];
				if (primary) {
					email = primary.email;
					verified = !!primary.verified;
				}
			} catch { /* scope refused */ }
			return {
				id: String(me.id),
				email: email || me.email,
				emailVerified: verified,
				username: me.login,
				...splitName(me.name, me.login),
				avatarUrl: me.avatar_url,
			};
		},
	},
	google: {
		label: 'Google',
		authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
		token: 'https://oauth2.googleapis.com/token',
		scope: 'openid email profile',
		async profile(token) {
			const me = await get('https://openidconnect.googleapis.com/v1/userinfo', token);
			return {
				id: String(me.sub),
				email: me.email,
				emailVerified: !!me.email_verified,
				username: (me.email || '').split('@')[0] || me.given_name,
				firstName: me.given_name || me.name || 'User',
				lastName: me.family_name || me.given_name || 'User',
				avatarUrl: me.picture,
			};
		},
	},
	discord: {
		label: 'Discord',
		authorize: 'https://discord.com/oauth2/authorize',
		token: 'https://discord.com/api/oauth2/token',
		scope: 'identify email',
		async profile(token) {
			const me = await get('https://discord.com/api/users/@me', token);
			return {
				id: String(me.id),
				email: me.email,
				emailVerified: !!me.verified,
				username: me.username,
				...splitName(me.global_name, me.username),
				avatarUrl: me.avatar ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=256` : null,
			};
		},
	},
	gitlab: {
		label: 'GitLab',
		authorize: 'https://gitlab.com/oauth/authorize',
		token: 'https://gitlab.com/oauth/token',
		scope: 'read_user',
		async profile(token) {
			const me = await get('https://gitlab.com/api/v4/user', token);
			return {
				id: String(me.id),
				email: me.email,
				emailVerified: !!me.confirmed_at,
				username: me.username,
				...splitName(me.name, me.username),
				avatarUrl: me.avatar_url,
			};
		},
	},
};

export const enabledProviders = () => Object.keys(PROVIDERS)
	.filter((k) => config.oauth[k]?.id && config.oauth[k]?.secret)
	.map((k) => ({ id: k, label: PROVIDERS[k].label }));

export const callbackUrl = (provider, req) => `${req ? originOf(req) : config.publicUrl}/web/auth/oauth/${provider}/callback`;

export function authorizeUrl(provider, state, req) {
	const p = PROVIDERS[provider];
	const params = new URLSearchParams({
		client_id: config.oauth[provider].id,
		redirect_uri: callbackUrl(provider, req),
		response_type: 'code',
		scope: p.scope,
		state,
	});
	return `${p.authorize}?${params}`;
}

export async function exchangeCode(provider, code, req) {
	const p = PROVIDERS[provider];
	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		client_id: config.oauth[provider].id,
		client_secret: config.oauth[provider].secret,
		code,
		redirect_uri: callbackUrl(provider, req),
	});
	const res = await fetch(p.token, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
		body,
		signal: AbortSignal.timeout(10000),
	});
	const data = await json(res);
	if (!data.access_token) throw new Error('no access token');
	return p.profile(data.access_token);
}
