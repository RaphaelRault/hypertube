import { useAuth } from '../auth.jsx';
import { useI18n } from '../i18n/index.jsx';

const LOGOS = {
	42: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M1 13.5h6.4V18h3.2v-7.7H4.2L10.6 4H7.4L1 10.3zM13.4 4v3.2L16.6 4zM16.6 7.2l-3.2 3.1v3.2l3.2-3.2zM19.8 7.2V4h3.2zM23 10.3V7.2l-3.2 3.1v3.2h3.2zM16.6 10.3h3.2"/></svg>,
	github: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 .5a12 12 0 00-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-6 0-1.2.5-2.3 1.2-3.1-.1-.4-.5-1.6.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 016 0C17.3 4.7 18.3 5 18.3 5c.6 1.6.2 2.8.1 3.2.8.8 1.2 1.9 1.2 3.1 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0012 .5z"/></svg>,
	google: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 01-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0012 24z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 010-4.6V6.6h-4a12 12 0 000 10.8z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 001.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z"/></svg>,
	discord: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M20.3 4.4A19.8 19.8 0 0015.4 3l-.6 1.3a18.3 18.3 0 00-5.6 0L8.6 3a19.7 19.7 0 00-4.9 1.4A20.3 20.3 0 00.1 18.1 19.9 19.9 0 006.2 21l1.3-2.1c-.7-.3-1.4-.6-2-1l.5-.4a14.2 14.2 0 0012 0l.5.4c-.6.4-1.3.7-2 1l1.3 2.1a19.8 19.8 0 006.1-2.9 20.2 20.2 0 00-3.6-13.7zM8 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4z"/></svg>,
	gitlab: <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#FC6D26" d="M23.6 9.6l-.03-.09-3.3-8.6a.86.86 0 00-1.63.06l-2.2 6.8H7.56L5.35.97a.86.86 0 00-1.63-.06L.43 9.5l-.03.09a6.1 6.1 0 002 7.04l.01.01.03.02 4.98 3.73 2.47 1.87 1.5 1.13a1 1 0 001.22 0l1.5-1.13 2.47-1.87 5.01-3.75.01-.01a6.1 6.1 0 002.03-7.03z"/></svg>,
};

export default function OAuthButtons() {
	const { providers } = useAuth();
	const { t } = useI18n();
	if (!providers.length) return <p className="muted small">{t('auth.noProviders')}</p>;
	return (
		<div className="oauth">
			{providers.map((p) => (
				// Full page navigation: the OAuth flow goes through the provider's site.
				<a key={p.id} className={`btn btn--oauth btn--${p.id}`} href={`/web/auth/oauth/${p.id}`}>
					{LOGOS[p.id]}
					{t('auth.with', { provider: p.label })}
				</a>
			))}
		</div>
	);
}

export { LOGOS };
