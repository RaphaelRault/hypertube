import { Link } from 'react-router-dom';
import { img } from '../api.js';
import { useI18n } from '../i18n/index.jsx';
import { IconStar, IconEye } from './Icons.jsx';

export default function MovieCard({ movie, linkTo }) {
	const { t } = useI18n();
	const content = (
		<>
			<div className="card__poster">
				{movie.poster
					? <img src={img(movie.poster)} alt="" loading="lazy" decoding="async" />
					: <div className="card__placeholder">{movie.title}</div>}
				<div className="card__shade" />
				{movie.rating !== null && movie.rating !== undefined && (
					<span className="card__rating"><IconStar width={12} height={12} /> {Number(movie.rating).toFixed(1)}</span>
				)}
				{movie.community && <span className="card__community">{t('search.source.community')}</span>}
				{movie.watched && (
					<span className="card__badge" title={t('movie.watched')}>
						<IconEye width={12} height={12} /> {t('movie.watched')}
					</span>
				)}
			</div>
			<div className="card__body">
				<h3 className="card__title" title={movie.title}>{movie.title}</h3>
				<div className="card__meta">
					<span>{movie.year || '—'}</span>
					{movie.genres?.[0] && <span>{movie.genres[0]}</span>}
				</div>
			</div>
		</>
	);
	const cls = `card${movie.watched ? ' card--watched' : ''}`;
	if (linkTo === null) return <div className={cls}>{content}</div>;
	return <Link to={linkTo || `/movies/${movie.id}`} className={cls}>{content}</Link>;
}
