import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onUnauthorized } from './api.js';
import { I18nProvider, DICTS } from './i18n/index.jsx';

const AuthContext = createContext(null);

function storedLang() {
	try {
		const l = localStorage.getItem('ht_lang');
		if (l && DICTS[l]) return l;
	} catch { /* storage disabled */ }
	return 'en';
}

function storedTheme() {
	try {
		return localStorage.getItem('ht_theme') === 'retro' ? 'retro' : 'inferno';
	} catch {
		return 'inferno';
	}
}

export function AuthProvider({ children }) {
	const [user, setUser] = useState(null);
	const [providers, setProviders] = useState([]);
	const [loading, setLoading] = useState(true);
	const [guestLang, setGuestLangState] = useState(storedLang);
	const [theme, setTheme] = useState(storedTheme);

	// "retro" mode: a different art direction applied through <html data-theme="retro">
	useEffect(() => {
		document.documentElement.dataset.theme = theme;
		const icon = document.querySelector("link[rel='icon']");
		if (icon) icon.href = theme === 'retro' ? '/favicon-retro.svg' : '/favicon.svg';
		try {
			localStorage.setItem('ht_theme', theme);
		} catch { /* storage disabled */ }
	}, [theme]);

	const toggleTheme = useCallback(() => setTheme((t) => (t === 'retro' ? 'inferno' : 'retro')), []);

	const refresh = useCallback(async () => {
		try {
			const data = await api.get('/web/auth/me');
			setUser(data.user);
			setProviders(data.providers || []);
		} catch {
			setUser(null);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		refresh();
	}, [refresh]);

	useEffect(() => onUnauthorized(() => setUser(null)), []);

	const logout = useCallback(async () => {
		try {
			await api.post('/web/auth/logout');
		} finally {
			setUser(null);
		}
	}, []);

	const setLanguage = useCallback(async (lang) => {
		setGuestLangState(lang);
		try {
			localStorage.setItem('ht_lang', lang);
		} catch { /* storage disabled */ }
		if (user) {
			try {
				const data = await api.patch('/web/users/me', { language: lang });
				setUser(data.user);
			} catch { /* ignore */ }
		}
	}, [user]);

	const lang = user?.language || guestLang;

	useEffect(() => {
		document.documentElement.lang = lang;
	}, [lang]);

	const value = useMemo(
		() => ({ user, setUser, providers, loading, refresh, logout, lang, setLanguage, theme, toggleTheme }),
		[user, providers, loading, refresh, logout, lang, setLanguage, theme, toggleTheme],
	);

	return (
		<AuthContext.Provider value={value}>
			<I18nProvider lang={lang}>{children}</I18nProvider>
		</AuthContext.Provider>
	);
}

export const useAuth = () => useContext(AuthContext);
