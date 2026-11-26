import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n, errorText } from '../i18n/index.jsx';
import Field from '../components/Field.jsx';
import OAuthButtons from '../components/OAuthButtons.jsx';

export default function Login() {
	const { t } = useI18n();
	const { setUser } = useAuth();
	const navigate = useNavigate();
	const location = useLocation();
	const [params] = useSearchParams();
	const [form, setForm] = useState({ username: '', password: '' });
	const [errors, setErrors] = useState({});
	const [error, setError] = useState(params.get('error') ? { code: params.get('error') } : null);
	const [busy, setBusy] = useState(false);

	const set = (k) => (e) => {
		setForm({ ...form, [k]: e.target.value });
		setErrors({ ...errors, [k]: null });
	};

	const submit = async (e) => {
		e.preventDefault();
		const errs = {};
		if (!form.username.trim()) errs.username = 'required';
		if (!form.password) errs.password = 'required';
		setErrors(errs);
		if (Object.keys(errs).length) return;
		setBusy(true);
		setError(null);
		try {
			const data = await api.post('/web/auth/login', { username: form.username.trim(), password: form.password });
			setUser(data.user);
			navigate(location.state?.from || '/library', { replace: true });
		} catch (err) {
			setError(err);
			if (err.fields) setErrors(err.fields);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="auth container">
			<div className="auth__card">
				<h1>{t('auth.login.title')}</h1>
				{error && <div className="alert alert--error">{errorText(t, error)}</div>}
				<form onSubmit={submit} noValidate>
					<Field label={t('auth.usernameOrEmail')} value={form.username} onChange={set('username')} error={errors.username}
						autoComplete="username" maxLength={254} autoFocus />
					<Field label={t('auth.password')} type="password" value={form.password} onChange={set('password')} error={errors.password}
						autoComplete="current-password" maxLength={128} />
					<div className="row between">
						<Link to="/forgot-password" className="small">{t('auth.forgot')}</Link>
					</div>
					<button type="submit" className="btn btn--primary btn--block" disabled={busy}>{t('auth.submitLogin')}</button>
				</form>
				<div className="divider"><span>{t('auth.or')}</span></div>
				<OAuthButtons />
				<p className="auth__switch">{t('auth.noAccount')} <Link to="/register">{t('nav.register')}</Link></p>
			</div>
		</div>
	);
}
