import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n, errorText, LANGUAGES } from '../i18n/index.jsx';
import Field from '../components/Field.jsx';
import Avatar from '../components/Avatar.jsx';
import { LOGOS } from '../components/OAuthButtons.jsx';
import { validateProfile, passwordError, imageError } from '../validation.js';

function InfoForm() {
	const { user, setUser } = useAuth();
	const { t } = useI18n();
	const [form, setForm] = useState({
		username: user.username, email: user.email, firstName: user.firstName, lastName: user.lastName, language: user.language,
	});
	const [errors, setErrors] = useState({});
	const [msg, setMsg] = useState(null);
	const [busy, setBusy] = useState(false);

	const set = (k) => (e) => {
		setForm({ ...form, [k]: e.target.value });
		setErrors({ ...errors, [k]: null });
		setMsg(null);
	};

	const submit = async (e) => {
		e.preventDefault();
		const errs = validateProfile(form);
		setErrors(errs);
		if (Object.keys(errs).length) return;
		setBusy(true);
		try {
			const d = await api.patch('/web/users/me', {
				username: form.username.trim(), email: form.email.trim(), firstName: form.firstName.trim(), lastName: form.lastName.trim(), language: form.language,
			});
			setUser(d.user);
			setMsg({ ok: true, text: t('profile.saved') });
		} catch (err) {
			if (err.fields) setErrors(err.fields);
			else setMsg({ ok: false, text: errorText(t, err) });
		} finally {
			setBusy(false);
		}
	};

	return (
		<form className="panel" onSubmit={submit} noValidate>
			<h2>{t('profile.info')}</h2>
			<div className="grid-2">
				<Field label={t('auth.firstName')} value={form.firstName} onChange={set('firstName')} error={errors.firstName} maxLength={50} />
				<Field label={t('auth.lastName')} value={form.lastName} onChange={set('lastName')} error={errors.lastName} maxLength={50} />
			</div>
			<Field label={t('auth.username')} value={form.username} onChange={set('username')} error={errors.username} maxLength={30} />
			<Field label={t('auth.email')} type="email" value={form.email} onChange={set('email')} error={errors.email} maxLength={254} />
			<Field label={t('auth.language')} error={errors.language}>
				<select value={form.language} onChange={set('language')}>
					{LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
				</select>
			</Field>
			{msg && <div className={`alert ${msg.ok ? 'alert--success' : 'alert--error'}`}>{msg.text}</div>}
			<button type="submit" className="btn btn--primary" disabled={busy}>{t('profile.save')}</button>
		</form>
	);
}

function AvatarForm() {
	const { user, setUser } = useAuth();
	const { t } = useI18n();
	const input = useRef(null);
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);

	const onFile = async (e) => {
		const f = e.target.files?.[0];
		e.target.value = '';
		if (!f) return;
		const err = imageError(f);
		if (err) return setError(err);
		setError(null);
		setBusy(true);
		const fd = new FormData();
		fd.append('avatar', f);
		try {
			const d = await api.post('/web/users/me/avatar', fd);
			setUser(d.user);
		} catch (ex) {
			setError(ex.fields?.avatar || 'avatar.invalid');
		} finally {
			setBusy(false);
		}
	};

	const remove = async () => {
		const d = await api.del('/web/users/me/avatar').catch(() => null);
		if (d) setUser(d.user);
	};

	return (
		<div className="panel avatar-panel">
			<h2>{t('profile.avatar')}</h2>
			<Avatar user={user} size={120} />
			<input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={onFile} aria-label={t('profile.changeAvatar')} />
			<div className="row gap wrap center">
				<button type="button" className="btn btn--primary btn--small" disabled={busy} onClick={() => input.current?.click()}>{t('profile.changeAvatar')}</button>
				{user.avatarUrl && <button type="button" className="btn btn--ghost btn--small" onClick={remove}>{t('profile.removeAvatar')}</button>}
			</div>
			<p className={error ? 'field__error' : 'field__hint'}>{error ? t(`field.${error}`) : t('auth.avatarHint')}</p>
			<Link to={`/users/${user.id}`} className="small">{t('profile.publicProfile')}</Link>
		</div>
	);
}

function PasswordForm() {
	const { user } = useAuth();
	const { t } = useI18n();
	const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
	const [errors, setErrors] = useState({});
	const [msg, setMsg] = useState(null);

	const submit = async (e) => {
		e.preventDefault();
		const errs = {};
		if (user.hasPassword && !form.currentPassword) errs.currentPassword = 'required';
		const pe = passwordError(form.newPassword);
		if (pe) errs.newPassword = pe;
		else if (form.newPassword !== form.confirm) errs.confirm = 'password.mismatch';
		setErrors(errs);
		setMsg(null);
		if (Object.keys(errs).length) return;
		try {
			await api.post('/web/users/me/password', { currentPassword: form.currentPassword || undefined, newPassword: form.newPassword });
			setForm({ currentPassword: '', newPassword: '', confirm: '' });
			setMsg({ ok: true, text: t('profile.passwordChanged') });
		} catch (err) {
			if (err.fields) setErrors(err.fields);
			else setMsg({ ok: false, text: errorText(t, err) });
		}
	};

	const set = (k) => (e) => {
		setForm({ ...form, [k]: e.target.value });
		setErrors({ ...errors, [k]: null });
	};

	return (
		<form className="panel" onSubmit={submit} noValidate>
			<h2>{t('profile.password')}</h2>
			{!user.hasPassword && <p className="muted small">{t('profile.setPassword')}</p>}
			{user.hasPassword && (
				<Field label={t('profile.currentPassword')} type="password" value={form.currentPassword} onChange={set('currentPassword')}
					error={errors.currentPassword} autoComplete="current-password" maxLength={128} />
			)}
			<Field label={t('profile.newPassword')} type="password" value={form.newPassword} onChange={set('newPassword')}
				error={errors.newPassword} hint={t('auth.passwordRules')} autoComplete="new-password" maxLength={128} />
			<Field label={t('auth.confirmPassword')} type="password" value={form.confirm} onChange={set('confirm')}
				error={errors.confirm} autoComplete="new-password" maxLength={128} />
			{msg && <div className={`alert ${msg.ok ? 'alert--success' : 'alert--error'}`}>{msg.text}</div>}
			<button type="submit" className="btn btn--primary">{t('profile.changePassword')}</button>
		</form>
	);
}

function LinkedAccounts() {
	const { user, providers } = useAuth();
	const { t } = useI18n();
	const [params] = useSearchParams();
	if (!providers.length) return null;
	return (
		<div className="panel">
			<h2>{t('profile.accounts')}</h2>
			{params.get('linked') && <div className="alert alert--success">{t('profile.linkedOk')}</div>}
			<ul className="linked">
				{providers.map((p) => (
					<li key={p.id}>
						<span className="row gap">{LOGOS[p.id]} {p.label}</span>
						{user.providers.includes(p.id)
							? <span className="pill pill--ok">{t('profile.linked')}</span>
							: <a className="btn btn--ghost btn--small" href={`/web/auth/oauth/${p.id}`}>{t('profile.link')}</a>}
					</li>
				))}
			</ul>
		</div>
	);
}

function ApiClients() {
	const { t } = useI18n();
	const [clients, setClients] = useState([]);
	const [name, setName] = useState('');
	const [created, setCreated] = useState(null);
	const [error, setError] = useState(null);

	useEffect(() => {
		api.get('/web/users/me/clients').then((d) => setClients(d.clients)).catch(() => {});
	}, []);

	const create = async (e) => {
		e.preventDefault();
		if (!name.trim()) return setError(t('field.required'));
		try {
			const d = await api.post('/web/users/me/clients', { name: name.trim() });
			setCreated(d.client);
			setClients((c) => [...c, d.client]);
			setName('');
			setError(null);
		} catch (err) {
			setError(err.fields?.name ? t(`field.${err.fields.name}`) : errorText(t, err));
		}
	};

	const revoke = async (id) => {
		await api.del(`/web/users/me/clients/${id}`).catch(() => {});
		setClients((c) => c.filter((x) => x.id !== id));
		if (created?.id === id) setCreated(null);
	};

	const origin = window.location.origin;
	return (
		<div className="panel panel--wide">
			<h2>{t('profile.api')}</h2>
			<p className="muted">{t('profile.apiText')} <Link to="/api-docs">{t('api.title')}</Link></p>
			<form className="row gap wrap" onSubmit={create} noValidate>
				<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('profile.clientName')} maxLength={50} aria-label={t('profile.clientName')} />
				<button type="submit" className="btn btn--primary">{t('profile.createClient')}</button>
			</form>
			{error && <p className="field__error">{error}</p>}
			{created && (
				<div className="alert alert--success">
					<p><strong>{t('profile.secretOnce')}</strong></p>
					<code className="codeblock">client_id: {created.clientId}{'\n'}client_secret: {created.clientSecret}</code>
					<p className="small">{t('profile.usage')} :</p>
					<code className="codeblock">{`curl -X POST ${origin}/api/oauth/token \\\n  -d grant_type=client_credentials \\\n  -d client_id=${created.clientId} \\\n  -d client_secret=${created.clientSecret}`}</code>
				</div>
			)}
			{clients.length === 0 ? <p className="muted small">{t('profile.noClients')}</p> : (
				<ul className="clients">
					{clients.map((c) => (
						<li key={c.id}>
							<div>
								<strong>{c.name}</strong>
								<code>{c.clientId}</code>
							</div>
							<button type="button" className="btn btn--danger btn--small" onClick={() => revoke(c.id)}>{t('profile.deleteClient')}</button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

export default function Profile() {
	const { t } = useI18n();
	return (
		<div className="container section">
			<h1>{t('profile.title')}</h1>
			<div className="profile-grid">
				<AvatarForm />
				<InfoForm />
				<PasswordForm />
				<LinkedAccounts />
				<ApiClients />
			</div>
		</div>
	);
}
