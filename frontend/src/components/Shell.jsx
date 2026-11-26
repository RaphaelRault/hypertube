import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useI18n, LANGUAGES } from '../i18n/index.jsx';
import { usePoll, formatBytes } from '../hooks.js';
import Avatar from './Avatar.jsx';
import { FlameLogo } from './Fire.jsx';
import {
	IconFlame, IconExplore, IconBolt, IconUsers, IconCode, IconSettings, IconLogout, IconMenu, IconClose, IconSearch, IconDownload, IconPeers, IconFilm, IconTrophy,
} from './Icons.jsx';

function Brand({ to }) {
	const { t } = useI18n();
	return (
		<Link to={to} className="brand" aria-label="Hypertube">
			<span className="brand__mark"><FlameLogo size={26} /></span>
			<span className="brand__text">
				<span className="brand__name">Hypertube</span>
				<span className="brand__tag">{t('brand.tagline')}</span>
			</span>
		</Link>
	);
}

/** Switches between the "Obsidian Inferno" and the "retro" art directions. */
export function ThemeToggle() {
	const { theme, toggleTheme } = useAuth();
	const { t } = useI18n();
	const on = theme === 'retro';
	return (
		<button type="button" className={`theme-toggle${on ? ' theme-toggle--on' : ''}`} onClick={toggleTheme}
			aria-pressed={on} title={t('theme.retroHint')}>
			<IconFilm width={16} height={16} />
			<span className="theme-toggle__label">{t('theme.retro')}</span>
		</button>
	);
}

export function LangPills() {
	const { lang, setLanguage } = useAuth();
	const { t } = useI18n();
	return (
		<div className="lang-pills" role="group" aria-label={t('auth.language')}>
			{LANGUAGES.map((l) => (
				<button key={l.code} type="button" className={l.code === lang ? 'active' : ''} aria-pressed={l.code === lang}
					onClick={() => setLanguage(l.code)} title={l.name}>
					{l.code.toUpperCase()}
				</button>
			))}
		</div>
	);
}

/** Real torrent engine telemetry (download rate, peers, active downloads). */
export function useEngine(enabled) {
	return usePoll('/web/engine/summary', 4000, enabled);
}

export function Sidebar({ open, onClose, engine }) {
	const { t } = useI18n();
	const links = [
		{ to: '/library', icon: IconFlame, label: t('nav.discover') },
		{ to: '/search', icon: IconExplore, label: t('nav.search') },
		{ to: '/downloads', icon: IconBolt, label: t('nav.downloads') },
		{ to: '/awards', icon: IconTrophy, label: t('nav.awards') },
		{ to: '/users', icon: IconUsers, label: t('nav.members') },
		{ to: '/api-docs', icon: IconCode, label: t('nav.api') },
		{ to: '/profile', icon: IconSettings, label: t('nav.settings') },
	];
	const active = engine?.active || 0;
	return (
		<>
			<div className={`sidebar-scrim${open ? ' sidebar-scrim--open' : ''}`} onClick={onClose} aria-hidden="true" />
			<aside className={`sidebar${open ? ' sidebar--open' : ''}`}>
				<div className="sidebar__head">
					<Brand to="/library" />
					<button type="button" className="icon-btn sidebar__close" onClick={onClose} aria-label={t('common.close')}><IconClose /></button>
				</div>
				<nav className="sidebar__nav" aria-label="main">
					{links.map(({ to, icon: Icon, label }) => (
						<NavLink key={to} to={to} className="side-link">
							<Icon width={20} height={20} />
							<span>{label}</span>
						</NavLink>
					))}
				</nav>
				<div className="engine-card">
					<div className="engine-card__head">
						<span className="mono-label">{t('engine.title')}</span>
						<span className={`dot-label${active ? ' dot-label--on' : ''}`}>
							<span className="dot" />{active ? t('engine.active', { n: active }) : t('engine.idle')}
						</span>
					</div>
					<div className="engine-card__value">
						<span>{formatBytes(engine?.downloadSpeed || 0)}/s</span>
						<span className="mono-tag">{t('engine.speed')}</span>
					</div>
					<div className="lava-track"><div style={{ width: `${Math.min(100, ((engine?.downloadSpeed || 0) / (20 * 1024 * 1024)) * 100)}%` }} /></div>
					<div className="engine-card__foot"><IconPeers width={14} height={14} /> {t('stream.peers', { n: engine?.peers || 0 })}</div>
				</div>
			</aside>
		</>
	);
}

export function Topbar({ onMenu, engine }) {
	const { user, logout } = useAuth();
	const { t } = useI18n();
	const navigate = useNavigate();
	const location = useLocation();
	const [params] = useSearchParams();
	const [q, setQ] = useState('');

	useEffect(() => {
		if (location.pathname === '/search') setQ(params.get('q') || '');
	}, [location.pathname, params]);

	const submit = (e) => {
		e.preventDefault();
		const v = q.trim().slice(0, 100);
		navigate(v ? `/search?q=${encodeURIComponent(v)}` : '/search');
	};

	const onLogout = async () => {
		await logout();
		navigate('/login');
	};

	return (
		<header className="topbar">
			<button type="button" className="icon-btn topbar__menu" onClick={onMenu} aria-label={t('nav.menu')}><IconMenu /></button>
			<form className="topbar__search" onSubmit={submit} role="search">
				<IconSearch width={18} height={18} />
				<input type="search" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} placeholder={t('library.search')} aria-label={t('library.search')} />
			</form>
			<div className="topbar__right">
				<div className="speed-pill" title={t('engine.title')}>
					<IconDownload width={16} height={16} />
					<span>▼ {formatBytes(engine?.downloadSpeed || 0)}/s</span>
				</div>
				<ThemeToggle />
				<LangPills />
				<Link to="/profile" className="topbar__avatar" title={t('nav.profile')}>
					<Avatar user={user} size={36} />
				</Link>
				<button type="button" className="icon-btn" onClick={onLogout} title={t('nav.logout')} aria-label={t('nav.logout')}>
					<IconLogout />
				</button>
			</div>
		</header>
	);
}

export function GuestHeader() {
	const { t } = useI18n();
	return (
		<header className="topbar topbar--guest">
			<Brand to="/" />
			<nav className="guest-nav">
				<NavLink to="/api-docs" className="guest-nav__link hide-sm">{t('nav.api')}</NavLink>
				<NavLink to="/login" className="guest-nav__link">{t('nav.login')}</NavLink>
				<NavLink to="/register" className="btn btn--primary btn--small">{t('nav.register')}</NavLink>
			</nav>
			<ThemeToggle />
			<LangPills />
		</header>
	);
}
