import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n, errorText, LANGUAGES } from '../i18n/index.jsx';
import Field from '../components/Field.jsx';
import OAuthButtons from '../components/OAuthButtons.jsx';
import { validateProfile, passwordError, imageError } from '../validation.js';

export default function Register() {
	const { t, lang } = useI18n();
	const { setUser } = useAuth();
	const navigate = useNavigate();
	const [form, setForm] = useState({ email: '', username: '', firstName: '', lastName: '', password: '', confirm: '', language: lang });
	const [avatar, setAvatar] = useState(null);
	const [preview, setPreview] = useState(null);
	const [errors, setErrors] = useState({});
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (!avatar) return setPreview(null);
		const url = URL.createObjectURL(avatar);
		setPreview(url);
		return () => URL.revokeObjectURL(url);
	}, [avatar]);

	const set = (k) => (e) => {
		setForm({ ...form, [k]: e.target.value });
		setErrors({ ...errors, [k]: null });
	};

	const onFile = (e) => {
		const f = e.target.files?.[0] || null;
		const err = imageError(f);
		setErrors({ ...errors, avatar: err });
		setAvatar(err ? null : f);
		if (err) e.target.value = '';
	};

	const submit = async (e) => {
		e.preventDefault();
		const errs = validateProfile(form);
		const pe = passwordError(form.password);
		if (pe) errs.password = pe;
		else if (form.password !== form.confirm) errs.confirm = 'password.mismatch';
		setErrors(errs);
		if (Object.keys(errs).length) return;
		setBusy(true);
		setError(null);
		const fd = new FormData();
		for (const k of ['email', 'username', 'firstName', 'lastName', 'language']) fd.append(k, form[k].trim());
		fd.append('password', form.password);
		if (avatar) fd.append('avatar', avatar);
		try {
			const data = await api.post('/web/auth/register', fd);
			setUser(data.user);
			navigate('/library', { replace: true });
		} catch (err) {
			if (err.fields) setErrors(err.fields);
			else setError(err);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="auth container">
			<div className="auth__card auth__card--wide">
				<h1>{t('auth.register.title')}</h1>
				{error && <div className="alert alert--error">{errorText(t, error)}</div>}
				<OAuthButtons />
				<div className="divider"><span>{t('auth.or')}</span></div>
				<form onSubmit={submit} noValidate>
					<div className="avatar-picker">
						{preview ? <img src={preview} alt="" className="avatar" width={72} height={72} /> : <span className="avatar avatar--empty" />}
						<Field label={t('auth.avatar')} error={errors.avatar} hint={t('auth.avatarHint')} type="file"
							accept="image/jpeg,image/png,image/webp,image/gif" onChange={onFile} />
					</div>
					<div className="grid-2">
						<Field label={t('auth.firstName')} value={form.firstName} onChange={set('firstName')} error={errors.firstName} autoComplete="given-name" maxLength={50} />
						<Field label={t('auth.lastName')} value={form.lastName} onChange={set('lastName')} error={errors.lastName} autoComplete="family-name" maxLength={50} />
					</div>
					<Field label={t('auth.email')} type="email" value={form.email} onChange={set('email')} error={errors.email} autoComplete="email" maxLength={254} />
					<Field label={t('auth.username')} value={form.username} onChange={set('username')} error={errors.username} autoComplete="username" maxLength={30} />
					<div className="grid-2">
						<Field label={t('auth.password')} type="password" value={form.password} onChange={set('password')} error={errors.password}
							hint={t('auth.passwordRules')} autoComplete="new-password" maxLength={128} />
						<Field label={t('auth.confirmPassword')} type="password" value={form.confirm} onChange={set('confirm')} error={errors.confirm}
							autoComplete="new-password" maxLength={128} />
					</div>
					<Field label={t('auth.language')} error={errors.language}>
						<select value={form.language} onChange={set('language')}>
							{LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
						</select>
					</Field>
					<button type="submit" className="btn btn--primary btn--block" disabled={busy}>{t('auth.submitRegister')}</button>
				</form>
				<p className="auth__switch">{t('auth.hasAccount')} <Link to="/login">{t('nav.login')}</Link></p>
			</div>
		</div>
	);
}
