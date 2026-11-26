import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useI18n } from '../i18n/index.jsx';
import MovieCard from '../components/MovieCard.jsx';
import Spinner from '../components/Spinner.jsx';
import { Embers, Flames } from '../components/Fire.jsx';
import { IconFlame } from '../components/Icons.jsx';

export default function Home() {
	const { t } = useI18n();
	const [movies, setMovies] = useState(null);

	useEffect(() => {
		let alive = true;
		api.get('/web/front')
			.then((d) => alive && setMovies(d.movies))
			.catch(() => alive && setMovies([]));
		return () => {
			alive = false;
		};
	}, []);

	return (
		<div className="page page--flush">
			<section className="hero hero--landing">
				<div className="hero__scrim hero__scrim--landing" />
				<Embers count={22} className="embers--local" />
				<div className="hero__content">
					<div className="hero__badges">
						<span className="badge-glow"><span className="dot dot--ping" /> <IconFlame width={14} height={14} /> BitTorrent · Streaming</span>
						<span className="chip-glass mono">Public domain · Creative Commons</span>
					</div>
					<h1 className="hero__title">{t('home.title')}</h1>
					<p className="hero__summary">{t('home.subtitle')}</p>
					<div className="hero__actions">
						<Link to="/register" className="btn btn--ignite btn--large">{t('home.cta')}</Link>
						<Link to="/login" className="btn btn--basalt btn--large">{t('home.login')}</Link>
					</div>
				</div>
				<Flames className="hero__flames" />
			</section>
			<div className="page__inner">
				<section className="block">
					<div className="block__head"><h2 className="block__title"><span className="bar" /> {t('home.top')}</h2></div>
					{movies === null ? <Spinner page /> : (
						<div className="grid">
							{movies.map((m) => <MovieCard key={m.id} movie={m} linkTo="/login" />)}
						</div>
					)}
				</section>
			</div>
		</div>
	);
}
