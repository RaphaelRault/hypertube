import { createContext, useCallback, useContext, useMemo } from 'react';
import en from './en.js';
import fr from './fr.js';
import es from './es.js';

export const DICTS = { en, fr, es };
export const LANGUAGES = Object.keys(DICTS).map((code) => ({ code, name: DICTS[code]['lang.name'] }));

const I18nContext = createContext({ lang: 'en', t: (k) => k });

export function I18nProvider({ lang, children }) {
	const dict = DICTS[lang] || en;
	const t = useCallback((key, vars) => {
		let s = dict[key] ?? en[key] ?? key;
		if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
		return s;
	}, [dict]);
	const value = useMemo(() => ({ lang: DICTS[lang] ? lang : 'en', t }), [lang, t]);
	return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);

/** Translates a server error (ApiError) into a message. */
export function errorText(t, err) {
	if (!err) return '';
	const key = `error.${err.code}`;
	const s = t(key);
	return s === key ? t('error.internal_error') : s;
}

/** Translates a field error code ("username.taken") into a message. */
export function fieldText(t, code) {
	if (!code) return '';
	const key = `field.${code}`;
	const s = t(key);
	return s === key ? t('error.validation_error') : s;
}
