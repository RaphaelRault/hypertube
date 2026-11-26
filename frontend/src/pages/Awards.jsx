import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, img, qs } from '../api.js';
import { useI18n, errorText } from '../i18n/index.jsx';
import Spinner from '../components/Spinner.jsx';
import { IconTrophy, IconClose, IconSearch, IconStar } from '../components/Icons.jsx';

/** Dialog to elect a film in a category (search among the library). */
export function PickDialog({ category, onPick, onClose }) {
	const { t } = useI18n();
	const [q, setQ] = useState('');
	const [items, setItems] = useState(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let alive = true;
		const timer = setTimeout(() => {
			setItems(null);
			api.get(`/web/library${qs({ q: q.trim().slice(0, 100) || undefined })}`)
				.then((d) => alive && setItems(d.items))
				.catch(() => alive && setItems([]));
		}, q ? 450 : 0);
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [q]);

	const pick = async (movie) => {
		setBusy(true);
		try {
			await onPick(movie);
			onClose();
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="modal" role="dialog" aria-modal="true" onClick={onClose}>
			<div className="modal__box modal__box--wide glass" onClick={(e) => e.stopPropagation()}>
				<div className="row between">
					<h2 className="row gap"><IconTrophy className="gold" /> {t('awards.pickTitle', { cat: t(`awards.cat.${category}`) })}</h2>
					<button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}><IconClose /></button>
				</div>
				<div className="search pick__search">
					<IconSearch width={18} height={18} />
					<input type="search" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} placeholder={t('library.search')} aria-label={t('library.search')} autoFocus />
				</div>
				{items === null ? <Spinner /> : items.length === 0 ? <p className="empty">{t('library.noResults')}</p> : (
					<div className="pick__grid">
						{items.map((m) => (
							<button type="button" key={m.id} className="pick__item" disabled={busy} onClick={() => pick(m)}>
								{m.poster ? <img src={img(m.poster)} alt="" loading="lazy" /> : <span className="card__placeholder">{m.title}</span>}
								<span className="pick__title">{m.title}</span>
								<span className="mono xsmall muted">{m.year || '—'}</span>
							</button>
						))}
					</div>
				)}
			</div>
		</div>
	);
}

function Category({ cat, onChoose, onRemove }) {
	const { t } = useI18n();
	const [winner, ...others] = cat.nominees;
	const mine = cat.nominees.find((n) => n.movie.id === cat.myVote);
	const max = winner?.votes || 1;
	return (
		<article className="award glass">
			<header className="award__head">
				<h2 className="award__name"><span className="award__laurel" aria-hidden="true">❦</span> {t(`awards.cat.${cat.key}`)}</h2>
				<span className="mono-label">{t('awards.votes', { n: cat.totalVotes })}</span>
			</header>

			{winner ? (
				<Link to={`/movies/${winner.movie.id}`} className="award__winner">
					<div className="award__poster">
						{winner.movie.poster ? <img src={img(winner.movie.poster)} alt="" loading="lazy" /> : <span className="card__placeholder">{winner.movie.title}</span>}
						<span className="award__trophy"><IconTrophy width={18} height={18} /></span>
					</div>
					<div className="award__info">
						<span className="mono-tag mono-tag--gold">{t('awards.winner')}</span>
						<h3>{winner.movie.title}</h3>
						<span className="mono small muted">
							{winner.movie.year || '—'}
							{winner.movie.rating !== null && <> · <IconStar width={11} height={11} /> {winner.movie.rating.toFixed(1)}</>}
						</span>
						<span className="award__votes">{t('awards.votes', { n: winner.votes })}</span>
						<span className="muted xsmall">{t('awards.electedBy', { names: winner.voters.join(', ') })}</span>
					</div>
				</Link>
			) : (
				<p className="award__empty muted">{t('awards.empty')}</p>
			)}

			{others.length > 0 && (
				<div className="award__nominees">
					<span className="mono-label">{t('awards.nominees')}</span>
					<ol>
						{others.slice(0, 4).map((n, i) => (
							<li key={n.movie.id}>
								<span className="award__rank mono">#{i + 2}</span>
								<Link to={`/movies/${n.movie.id}`} className="award__nominee">{n.movie.title}</Link>
								<span className="award__bar"><span style={{ width: `${(n.votes / max) * 100}%` }} /></span>
								<span className="mono xsmall">{n.votes}</span>
							</li>
						))}
					</ol>
				</div>
			)}

			<footer className="award__foot">
				<span className="small">
					{mine ? <>{t('awards.yourPick')} : <strong>{mine.movie.title}</strong></> : <span className="muted">{t('awards.noPick')}</span>}
				</span>
				<div className="row gap">
					{mine && <button type="button" className="link-btn" onClick={() => onRemove(cat.key)}>{t('awards.remove')}</button>}
					<button type="button" className="btn btn--primary btn--small" onClick={() => onChoose(cat.key)}>
						{mine ? t('awards.change') : t('awards.choose')}
					</button>
				</div>
			</footer>
		</article>
	);
}

export default function Awards() {
	const { t } = useI18n();
	const [data, setData] = useState(null);
	const [error, setError] = useState(null);
	const [picking, setPicking] = useState(null);

	const load = useCallback(() => api.get('/web/awards').then(setData).catch(setError), []);
	useEffect(() => {
		load();
	}, [load]);

	const vote = async (category, movie) => {
		await api.put(`/web/awards/${category}`, { movieId: movie.id });
		await load();
	};

	const remove = async (category) => {
		await api.del(`/web/awards/${category}`).catch(() => {});
		await load();
	};

	if (error) return <div className="page"><div className="alert alert--error">{errorText(t, error)}</div></div>;
	if (!data) return <Spinner page />;

	return (
		<div className="page awards">
			<header className="awards__hero glass">
				<div className="awards__statue" aria-hidden="true"><IconTrophy width={46} height={46} /></div>
				<div>
					<span className="kicker">{t('awards.edition', { year: new Date().getFullYear() })}</span>
					<h1 className="awards__title">{t('awards.title')}</h1>
					<p className="muted">{t('awards.intro')}</p>
					<span className="mono-label">{t('awards.voters', { n: data.members })}</span>
				</div>
			</header>
			<div className="awards__grid">
				{data.categories.map((c) => (
					<Category key={c.key} cat={c} onChoose={setPicking} onRemove={remove} />
				))}
			</div>
			{picking && <PickDialog category={picking} onPick={(m) => vote(picking, m)} onClose={() => setPicking(null)} />}
		</div>
	);
}
