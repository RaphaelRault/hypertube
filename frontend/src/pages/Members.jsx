import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useI18n } from '../i18n/index.jsx';
import Avatar from '../components/Avatar.jsx';
import Spinner from '../components/Spinner.jsx';
import { IconSearch } from '../components/Icons.jsx';

export default function Members() {
	const { t } = useI18n();
	const [q, setQ] = useState('');
	const [users, setUsers] = useState(null);

	useEffect(() => {
		let alive = true;
		const timer = setTimeout(() => {
			api.get(`/web/users${qs({ q: q.trim().slice(0, 30) })}`)
				.then((d) => alive && setUsers(d.users))
				.catch(() => alive && setUsers([]));
		}, 250);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [q]);

	return (
		<div className="container section">
			<h1>{t('members.title')}</h1>
			<form className="search search--narrow" onSubmit={(e) => e.preventDefault()} role="search">
				<IconSearch />
				<input type="search" value={q} maxLength={30} onChange={(e) => setQ(e.target.value)} placeholder={t('members.search')} aria-label={t('members.search')} />
			</form>
			{users === null ? <Spinner page /> : users.length === 0 ? <p className="muted">{t('members.none')}</p> : (
				<ul className="members">
					{users.map((u) => (
						<li key={u.id}>
							<Link to={`/users/${u.id}`}>
								<Avatar user={u} size={64} />
								<strong>{u.username}</strong>
								<span className="muted small">{u.firstName} {u.lastName}</span>
							</Link>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
