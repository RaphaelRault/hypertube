import path from 'node:path';
import crypto from 'node:crypto';

// values copied from a web page often carry stray spaces
const env = Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));

function bool(v, def = false) {
	if (v === undefined || v === '') return def;
	return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

const publicUrl = (env.PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');

if (!env.JWT_SECRET || env.JWT_SECRET === 'change_me' || env.JWT_SECRET.length < 32) {
	console.warn('[config] JWT_SECRET is missing or too short: run `make env` to generate one.');
}

const dataDir = env.DATA_DIR || path.resolve('data');

export const config = {
	port: Number(env.PORT || 3000),
	publicUrl,
	secureCookies: publicUrl.startsWith('https://'),
	databaseUrl: env.DATABASE_URL || 'postgres://hypertube:hypertube@localhost:5432/hypertube',
	jwtSecret: env.JWT_SECRET || crypto.randomBytes(48).toString('hex'),
	// Random secret only known by this process: protects the internal raw stream used by ffmpeg.
	internalSecret: crypto.randomBytes(32).toString('hex'),
	dataDir,
	downloadsDir: path.join(dataDir, 'downloads'),
	uploadsDir: path.join(dataDir, 'uploads'),
	subtitlesDir: path.join(dataDir, 'subtitles'),
	smtp: {
		host: env.SMTP_HOST || 'mailpit',
		port: Number(env.SMTP_PORT || 1025),
		secure: bool(env.SMTP_SECURE),
		user: env.SMTP_USER || '',
		pass: env.SMTP_PASS || '',
		from: env.MAIL_FROM || 'Hypertube <no-reply@hypertube.local>',
	},
	tmdbKey: env.TMDB_API_KEY || '',
	opensubtitles: {
		apiKey: env.OPENSUBTITLES_API_KEY || '',
		username: env.OPENSUBTITLES_USERNAME || '',
		password: env.OPENSUBTITLES_PASSWORD || '',
	},
	oauth: {
		'42': { id: env.FORTYTWO_CLIENT_ID, secret: env.FORTYTWO_CLIENT_SECRET },
		github: { id: env.GITHUB_CLIENT_ID, secret: env.GITHUB_CLIENT_SECRET },
		google: { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET },
		discord: { id: env.DISCORD_CLIENT_ID, secret: env.DISCORD_CLIENT_SECRET },
		gitlab: { id: env.GITLAB_CLIENT_ID, secret: env.GITLAB_CLIENT_SECRET },
	},
	torrent: {
		webseeds: bool(env.TORRENT_WEBSEEDS, true),
		maxPeers: Number(env.TORRENT_MAX_PEERS || 60),
		maxActive: Number(env.TORRENT_MAX_ACTIVE || 4),
	},
	languages: ['en', 'fr', 'es'],
	userAgent: 'Hypertube/1.0 (42 school project)',
};
