import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useI18n, errorText } from '../i18n/index.jsx';
import Field from '../components/Field.jsx';
import { EMAIL_RE } from '../validation.js';

export default function ForgotPassword() {
	const { t } = useI18n();
	const [email, setEmail] = useState('');
	const [fieldError, setFieldError] = useState(null);
	const [error, setError] = useState(null);
	const [sent, setSent] = useState(false);
	const [busy, setBusy] = useState(false);

	const submit = async (e) => {
		e.preventDefault();
		if (!email.trim()) return setFieldError('required');
		if (!EMAIL_RE.test(email.trim())) return setFieldError('email.invalid');
		setBusy(true);
		setError(null);
		try {
			await api.post('/web/auth/forgot-password', { email: email.trim() });
			setSent(true);
		} catch (err) {
			if (err.fields?.email) setFieldError(err.fields.email);
			else setError(err);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="auth container">
			<div className="auth__card">
				<h1>{t('auth.forgot.title')}</h1>
				{sent ? (
					<div className="alert alert--success">{t('auth.forgot.sent')}</div>
				) : (
					<form onSubmit={submit} noValidate>
						<p className="muted">{t('auth.forgot.text')}</p>
						{error && <div className="alert alert--error">{errorText(t, error)}</div>}
						<Field label={t('auth.email')} type="email" value={email} error={fieldError} autoComplete="email" maxLength={254}
							onChange={(e) => { setEmail(e.target.value); setFieldError(null); }} autoFocus />
						<button type="submit" className="btn btn--primary btn--block" disabled={busy}>{t('auth.forgot.submit')}</button>
					</form>
				)}
				<p className="auth__switch"><Link to="/login">{t('auth.backToLogin')}</Link></p>
			</div>
		</div>
	);
}
