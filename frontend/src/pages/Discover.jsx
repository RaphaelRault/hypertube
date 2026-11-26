import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, img, qs } from '../api.js';
import { useI18n, errorText } from '../i18n/index.jsx';
import { useLibrary } from '../useLibrary.js';
import { formatDuration } from '../hooks.js';
import MovieCard from '../components/MovieCard.jsx';
import Spinner from '../components/Spinner.jsx';
import MagnetDialog from '../components/MagnetDialog.jsx';
import { Embers } from '../components/Fire.jsx';
import { formatTime } from '../components/Player.jsx';
import { IconPlay, IconStar, IconHistory, IconFlame, IconMagnet, IconChevron } from '../components/Icons.jsx';

const FILTERS = {};

function Hero({ id }) {
	const { t } = useI18n();
	const [movie, setMovie] = useState(null);
	useEffect(() => {
		let alive = true;
		api.get(`/web/movies/${id}`).then((d) => alive && setMovie(d.movie)).catch(() => {});
		return () => {
			alive = false;
		};
	}, [id]);
	if (!movie) return <section className="hero hero--loading"><Spinner /></section>;
	const bg = movie.backdrop || movie.poster;
	return (
		<section className="hero">
			{bg && <div className="hero__bg" style={{ backgroundImage: `url("${img(bg)}")` }} />}
			<div className="hero__scrim" />
			<Embers count={18} className="embers--local" />
			<div className="hero__content">
				<div className="hero__badges">
					<span className="badge-glow"><span className="dot dot--ping" /> <IconFlame width={14} height={14} /> {t('discover.featured')}</span>
					<span className="chip-glass mono">BitTorrent · {movie.source === 'peertube' ? 'PeerTube' : movie.source === 'archive' ? 'Internet Archive' : 'Magnet'}</span>
				</div>
				<h1 className="hero__title">{movie.title}</h1>
				{movie.summary && <p className="hero__summary">{movie.summary}</p>}
				<div className="tags mono">
					{movie.year && <span className="tag">{movie.year}</span>}
					{movie.runtime && <span className="tag">{formatDuration(movie.runtime * 60)}</span>}
					{movie.genres?.slice(0, 2).map((g) => <span key={g} className="tag">{g}</span>)}
					{movie.rating !== null && <span className="tag tag--gold"><IconStar width={12} height={12} /> {movie.rating.toFixed(1)}</span>}
				</div>
				<div className="hero__actions">
					<Link to={`/movies/${movie.id}`} className="btn btn--ignite btn--large"><IconPlay width={20} height={20} /> {t('discover.watch')}</Link>
				</div>
			</div>
		</section>
	);
}

function ContinueRail() {
	const { t } = useI18n();
	const [items, setItems] = useState([]);
	useEffect(() => {
		api.get('/web/me/continue').then((d) => setItems(d.items)).catch(() => {});
	}, []);
	if (!items.length) return null;
	return (
		<section className="block">
			<div className="block__head">
				<h2 className="block__title"><IconHistory className="accent" /> {t('discover.continue')}</h2>
			</div>
			<div className="resume-grid">
				{items.map((m) => (
					<Link key={m.id} to={`/movies/${m.id}`} className="resume glass">
						<div className="resume__thumb">
							{(m.backdrop || m.poster) && <img src={img(m.backdrop || m.poster)} alt="" loading="lazy" />}
							<span className="resume__play"><IconPlay width={22} height={22} /></span>
						</div>
						<div className="resume__body">
							<span className="mono-label accent">{[m.year, m.genres?.[0]].filter(Boolean).join(' · ')}</span>
							<h3>{m.title}</h3>
							{m.duration > 0 && <p className="muted small">{t('discover.remaining', { time: formatDuration(m.duration - m.position) })}</p>}
							<div className="resume__progress">
								<div className="mono row between small"><span>{formatTime(m.position)}</span><span className="accent">{m.duration ? formatTime(m.duration) : ''}</span></div>
								<div className="lava-track lava-track--lg"><div style={{ width: `${Math.round(m.progress * 100)}%` }} /></div>
							</div>
						</div>
					</Link>
				))}
			</div>
		</section>
	);
}

/** Films shared by the members of this Hypertube (magnet links / .torrent files). */
function CommunityRail({ onAdd }) {
	const { t } = useI18n();
	const [items, setItems] = useState(null);
	useEffect(() => {
		api.get(`/web/library${qs({ source: 'community' })}`).then((d) => setItems(d.items)).catch(() => setItems([]));
	}, []);
	if (items === null) return null;
	return (
		<section className="block">
			<div className="block__head">
				<div>
					<h2 className="block__title"><span className="bar" /> {t('discover.community')}</h2>
					<p className="muted small">{t('discover.communitySub')}</p>
				</div>
				<div className="row gap">
					<button type="button" className="btn btn--basalt btn--small" onClick={onAdd}>
						<IconMagnet width={16} height={16} /> <span className="hide-sm">{t('library.addMagnet')}</span>
					</button>
					{items.length > 0 && <Link to="/search?source=community" className="link-more">{t('common.seeAll')} <IconChevron width={14} height={14} /></Link>}
				</div>
			</div>
			{items.length === 0 ? <p className="award__empty muted">{t('discover.communityEmpty')}</p> : (
				<div className="grid">
					{items.slice(0, 12).map((m) => <MovieCard key={m.id} movie={m} />)}
				</div>
			)}
		</section>
	);
}

export default function Discover() {
	const { t } = useI18n();
	const lib = useLibrary(FILTERS);
	const [magnet, setMagnet] = useState(false);
	const featured = lib.items[0];

	return (
		<div className="page page--flush">
			{featured ? <Hero id={featured.id} /> : <section className="hero hero--loading">{lib.loading && <Spinner />}</section>}

			<div className="page__inner">
				<ContinueRail />

				<CommunityRail onAdd={() => setMagnet(true)} />

				{lib.genres.length > 0 && (
					<section className="block">
						<div className="block__head">
							<h2 className="block__title"><IconFlame className="accent" /> {t('discover.genres')}</h2>
						</div>
						<div className="chips-rail">
							<Link to="/search" className="chip chip--active">{t('discover.allGenres')}</Link>
							{lib.genres.map((g) => <Link key={g} to={`/search?genre=${encodeURIComponent(g)}`} className="chip">{g}</Link>)}
						</div>
					</section>
				)}

				<section className="block">
					<div className="block__head">
						<div>
							<h2 className="block__title"><span className="bar" /> {t('discover.trending')}</h2>
							<p className="muted small">{t('discover.trendingSub')}</p>
						</div>
						<div className="row gap">
							<button type="button" className="btn btn--basalt btn--small" onClick={() => setMagnet(true)}>
								<IconMagnet width={16} height={16} /> <span className="hide-sm">{t('library.addMagnet')}</span>
							</button>
							<Link to="/search" className="link-more">{t('common.seeAll')} <IconChevron width={14} height={14} /></Link>
						</div>
					</div>
					{lib.error && <div className="alert alert--error">{errorText(t, lib.error)}</div>}
					<div className="grid">
						{lib.items.map((m) => <MovieCard key={m.id} movie={m} />)}
					</div>
					<div ref={lib.sentinel} className="sentinel">
						{lib.loading && <Spinner />}
						{!lib.loading && !lib.hasMore && lib.items.length > 0 && <p className="muted small mono">{t('library.end')}</p>}
					</div>
				</section>
			</div>
			{magnet && <MagnetDialog onClose={() => setMagnet(false)} />}
		</div>
	);
}
