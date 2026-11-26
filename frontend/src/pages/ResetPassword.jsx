import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n, errorText } from '../i18n/index.jsx';
import Field from '../components/Field.jsx';
import { passwordError } from '../validation.js';

export default function ResetPassword() {
	const { t } = useI18n();
	const { refresh } = useAuth();
	const navigate = useNavigate();
	const [params] = useSearchParams();
	const token = params.get('token') || '';
	const [form, setForm] = useState({ password: '', confirm: '' });
	const [errors, setErrors] = useState({});
	const [error, setError] = useState(token ? null : { code: 'reset.invalid_token' });
	const [busy, setBusy] = useState(false);

	const submit = async (e) => {
		e.preventDefault();
		const errs = {};
		const pe = passwordError(form.password);
		if (pe) errs.password = pe;
		else if (form.password !== form.confirm) errs.confirm = 'password.mismatch';
		setErrors(errs);
		if (Object.keys(errs).length) return;
		setBusy(true);
		try {
			await api.post('/web/auth/reset-password', { token, password: form.password });
			await refresh();
			navigate('/library', { replace: true });
		} catch (err) {
			if (err.fields?.password) setErrors({ password: err.fields.password });
			else setError(err);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="auth container">
			<div className="auth__card">
				<h1>{t('auth.reset.title')}</h1>
				{error && <div className="alert alert--error">{errorText(t, error)}</div>}
				{token && (
					<form onSubmit={submit} noValidate>
						<Field label={t('profile.newPassword')} type="password" value={form.password} error={errors.password} hint={t('auth.passwordRules')}
							autoComplete="new-password" maxLength={128} onChange={(e) => setForm({ ...form, password: e.target.value })} />
						<Field label={t('auth.confirmPassword')} type="password" value={form.confirm} error={errors.confirm}
							autoComplete="new-password" maxLength={128} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
						<button type="submit" className="btn btn--primary btn--block" disabled={busy}>{t('auth.reset.submit')}</button>
					</form>
				)}
				<p className="auth__switch"><Link to="/login">{t('auth.backToLogin')}</Link></p>
			</div>
		</div>
	);
}
