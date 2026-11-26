import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, img } from '../api.js';
import { useI18n, errorText } from '../i18n/index.jsx';
import Avatar from '../components/Avatar.jsx';
import MovieCard from '../components/MovieCard.jsx';
import Spinner from '../components/Spinner.jsx';

export default function UserProfile() {
	const { id } = useParams();
	const { t, lang } = useI18n();
	const [data, setData] = useState(null);
	const [error, setError] = useState(null);

	useEffect(() => {
		let alive = true;
		setData(null);
		setError(null);
		api.get(`/web/users/${id}`).then((d) => alive && setData(d)).catch((e) => alive && setError(e));
		return () => {
			alive = false;
		};
	}, [id]);

	if (error) return <div className="container section"><div className="alert alert--error">{errorText(t, error)}</div></div>;
	if (!data) return <Spinner page />;
	const u = data.user;

	return (
		<div className="container section">
			<div className="user-head">
				<Avatar user={u} size={120} />
				<div>
					<h1>{u.firstName} {u.lastName}</h1>
					<p className="muted">@{u.username}</p>
					<p className="muted small">{t('user.memberSince', { date: new Date(u.createdAt).toLocaleDateString(lang) })}</p>
				</div>
			</div>

			{data.awards?.length > 0 && (
				<section className="section">
					<h2>{t('awards.profile')}</h2>
					<ul className="picks">
						{data.awards.map((a) => (
							<li key={a.category}>
								<Link to={`/movies/${a.movie.id}`} className="pick glass">
									{a.movie.poster ? <img src={img(a.movie.poster)} alt="" loading="lazy" /> : <span className="card__placeholder" />}
									<span>
										<span className="mono-label gold">{t(`awards.cat.${a.category}`)}</span>
										<strong>{a.movie.title}</strong>
										<span className="mono xsmall muted">{a.movie.year || ''}</span>
									</span>
								</Link>
							</li>
						))}
					</ul>
				</section>
			)}

			<section className="section">
				<h2>{t('user.watched')}</h2>
				{data.watched.length === 0 ? <p className="muted">{t('user.noWatched')}</p> : (
					<div className="grid grid--small">
						{data.watched.map((m) => <MovieCard key={m.id} movie={{ ...m, rating: null, genres: [] }} />)}
					</div>
				)}
			</section>

			<section className="section">
				<h2>{t('user.comments')}</h2>
				{data.comments.length === 0 ? <p className="muted">{t('user.noComments')}</p> : (
					<ul className="comments__list">
						{data.comments.map((c) => (
							<li key={c.id} className="comment comment--compact">
								<div className="comment__body">
									<div className="comment__head">
										<Link to={`/movies/${c.movie.id}`} className="comment__author">{c.movie.title}</Link>
										<time dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString(lang)}</time>
									</div>
									<p className="comment__text">{c.content}</p>
								</div>
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
