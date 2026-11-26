import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n, errorText } from '../i18n/index.jsx';
import { useLibrary } from '../useLibrary.js';
import MovieCard from '../components/MovieCard.jsx';
import Spinner from '../components/Spinner.jsx';
import MagnetDialog from '../components/MagnetDialog.jsx';
import { IconFlame, IconFilter, IconMagnet, IconStar } from '../components/Icons.jsx';

const KEYS = ['q', 'sort', 'order', 'genre', 'minRating', 'yearFrom', 'yearTo', 'source'];
const SOURCES = ['archive', 'peertube', 'community'];
const YEAR_MIN = 1900;
const YEAR_MAX = new Date().getFullYear();
const SORTS = ['popularity', 'rating', 'year', 'name'];

/** Range slider that only commits its value when released (no request flood while dragging). */
function Slider({ value, min, max, step = 1, onCommit, label }) {
	const [v, setV] = useState(value);
	useEffect(() => setV(value), [value]);
	const commit = () => {
		if (v !== value) onCommit(v);
	};
	return (
		<input type="range" className="slider" min={min} max={max} step={step} value={v} aria-label={label}
			style={{ '--pct': `${((v - min) / (max - min)) * 100}%` }}
			onChange={(e) => setV(Number(e.target.value))}
			onPointerUp={commit} onKeyUp={commit} onTouchEnd={commit} onBlur={commit} />
	);
}

export default function Search() {
	const { t } = useI18n();
	const [params, setParams] = useSearchParams();
	const f = Object.fromEntries(KEYS.map((k) => [k, params.get(k) || '']));
	const filters = useMemo(() => Object.fromEntries(Object.entries(f).filter(([, v]) => v)), [params]); // eslint-disable-line react-hooks/exhaustive-deps
	const lib = useLibrary(filters);
	const [search, setSearch] = useState(f.q);
	const [showFilters, setShowFilters] = useState(false);
	const [magnet, setMagnet] = useState(false);

	useEffect(() => setSearch(f.q), [f.q]);

	const update = (patch) => {
		const next = { ...f, ...patch };
		setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v !== '' && v !== undefined && v !== null)));
	};

	// search while typing
	useEffect(() => {
		const s = search.trim();
		if (s === f.q) return undefined;
		const timer = setTimeout(() => {
			if (s.length === 0 || s.length >= 2) update({ q: s.slice(0, 100), sort: '', order: '' });
		}, 600);
		return () => clearTimeout(timer);
	}, [search]); // eslint-disable-line react-hooks/exhaustive-deps

	const sort = f.sort || (f.source === 'community' ? 'added' : f.q ? 'name' : 'popularity');
	const order = f.order || (sort === 'name' ? 'asc' : 'desc');
	const yearFrom = Number(f.yearFrom) || YEAR_MIN;
	const yearTo = Number(f.yearTo) || YEAR_MAX;
	const minRating = Number(f.minRating) || 0;
	const hasFilters = f.genre || f.minRating || f.yearFrom || f.yearTo || f.sort || f.order || f.source;
	const sorts = f.source === 'community' ? ['added', ...SORTS] : SORTS;
	const genres = [...new Set([...lib.genres, f.genre].filter(Boolean))].sort();

	return (
		<div className="page">
			<form className="search-hero glass" onSubmit={(e) => { e.preventDefault(); update({ q: search.trim().slice(0, 100), sort: '', order: '' }); }} role="search">
				<IconFlame className="accent" width={24} height={24} />
				<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('library.search')} maxLength={100} aria-label={t('library.search')} autoFocus />
				<button type="submit" className="btn btn--primary">{t('nav.search').split(' ')[0]}</button>
			</form>

			<div className="search-layout">
				<aside className={`filters glass${showFilters ? ' filters--open' : ''}`}>
					<div className="filters__head">
						<h2 className="row gap"><IconFilter className="accent" width={18} height={18} /> {t('library.filters')}</h2>
						{hasFilters && <button type="button" className="link-btn mono-label" onClick={() => setParams(f.q ? { q: f.q } : {})}>{t('library.reset')}</button>}
					</div>
					{!f.q && <p className="muted small">{t('search.popularHint')}</p>}

					<div className="filters__group">
						<span className="mono-label">{t('search.source')}</span>
						<div className="chips-wrap">
							<button type="button" className={`chip chip--sm${!f.source ? ' chip--active' : ''}`} onClick={() => update({ source: '', sort: '' })}>{t('search.source.all')}</button>
							{SOURCES.map((s) => (
								<button type="button" key={s} className={`chip chip--sm${f.source === s ? ' chip--active' : ''}`} onClick={() => update({ source: f.source === s ? '' : s, sort: '' })}>
									{t(`search.source.${s}`)}
								</button>
							))}
						</div>
					</div>

					<div className="filters__group">
						<span className="mono-label">{t('library.genre')}</span>
						<div className="chips-wrap">
							<button type="button" className={`chip chip--sm${!f.genre ? ' chip--active' : ''}`} onClick={() => update({ genre: '' })}>{t('library.allGenres')}</button>
							{genres.map((g) => (
								<button type="button" key={g} className={`chip chip--sm${f.genre === g ? ' chip--active' : ''}`} onClick={() => update({ genre: f.genre === g ? '' : g })}>{g}</button>
							))}
						</div>
					</div>

					<div className="filters__group">
						<div className="row between"><span className="mono-label">{t('search.period')}</span><span className="mono gold">{yearFrom} – {yearTo}</span></div>
						<Slider label={t('library.yearFrom')} min={YEAR_MIN} max={YEAR_MAX} value={yearFrom}
							onCommit={(v) => update({ yearFrom: v > YEAR_MIN ? String(Math.min(v, yearTo)) : '' })} />
						<Slider label={t('library.yearTo')} min={YEAR_MIN} max={YEAR_MAX} value={yearTo}
							onCommit={(v) => update({ yearTo: v < YEAR_MAX ? String(Math.max(v, yearFrom)) : '' })} />
						<div className="row between mono muted xsmall"><span>{YEAR_MIN}</span><span>{YEAR_MAX}</span></div>
					</div>

					<div className="filters__group">
						<div className="row between"><span className="mono-label">{t('search.rating')}</span><span className="mono gold"><IconStar width={12} height={12} /> {minRating ? `${minRating}+` : t('library.any')}</span></div>
						<Slider label={t('search.rating')} min={0} max={9} step={0.5} value={minRating}
							onCommit={(v) => update({ minRating: v ? String(v) : '' })} />
						<div className="row between mono muted xsmall"><span>0</span><span>9+</span></div>
					</div>

					<div className="filters__group">
						<span className="mono-label">{t('library.sort')}</span>
						<div className="sort-grid">
							{sorts.map((s) => (
								<button type="button" key={s} className={`sort-btn${sort === s ? ' sort-btn--active' : ''}`} onClick={() => update({ sort: s, order: '' })}>
									{t(`search.sort.${s}`)}
								</button>
							))}
						</div>
						<div className="seg">
							<button type="button" className={order === 'desc' ? 'active' : ''} onClick={() => update({ order: 'desc' })}>{t('library.order.desc')}</button>
							<button type="button" className={order === 'asc' ? 'active' : ''} onClick={() => update({ order: 'asc' })}>{t('library.order.asc')}</button>
						</div>
					</div>
				</aside>

				<section className="results">
					<div className="results__head glass">
						<div className="row gap wrap">
							<span className="dot dot--live" />
							<h1 className="results__title">{f.q ? `“${f.q}”` : f.source === 'community' ? t('discover.community') : t('library.popular')}</h1>
							<span className="mono-label accent">{t('search.count', { n: lib.total ?? '…' })}</span>
						</div>
						<div className="row gap">
							<button type="button" className="btn btn--basalt btn--small filters-toggle" onClick={() => setShowFilters((s) => !s)}>
								<IconFilter width={16} height={16} /> {t('library.filters')}
							</button>
							<button type="button" className="btn btn--basalt btn--small" onClick={() => setMagnet(true)}>
								<IconMagnet width={16} height={16} /> <span className="hide-sm">{t('library.addMagnet')}</span>
							</button>
						</div>
					</div>
					{lib.error && <div className="alert alert--error">{errorText(t, lib.error)}</div>}
					{!lib.loading && lib.total === 0 && <p className="empty">{t('library.noResults')}</p>}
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
