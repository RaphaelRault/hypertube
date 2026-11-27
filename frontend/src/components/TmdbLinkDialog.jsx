import { useCallback, useEffect, useState } from 'react';
import { api, img } from '../api.js';
import { useI18n, errorText, fieldText } from '../i18n/index.jsx';
import { IconClose, IconStar } from './Icons.jsx';
import Spinner from './Spinner.jsx';

/**
 * Manual TMDB association for a community film: search TMDB, pick the right movie.
 * Used when the automatic match found nothing, or the wrong film.
 */
export default function TmdbLinkDialog({ movie, onClose, onLinked }) {
	const { t } = useI18n();
	const [q, setQ] = useState(movie.title || '');
	const [year, setYear] = useState(movie.year ? String(movie.year) : '');
	const [results, setResults] = useState(null);
	const [loading, setLoading] = useState(false);
	const [linking, setLinking] = useState(null);
	const [error, setError] = useState(null);

	const search = useCallback(async (query, y) => {
		if (!query.trim()) return setError('required');
		setLoading(true);
		setError(null);
		try {
			const params = new URLSearchParams({ q: query.trim() });
			if (/^\d{4}$/.test(y)) params.set('year', y);
			const d = await api.get(`/web/movies/${movie.id}/tmdb?${params}`);
			setResults(d.results);
		} catch (err) {
			setError(err.code);
		} finally {
			setLoading(false);
		}
	}, [movie.id]);

	// first search with the current title (and year) as soon as the dialog opens
	useEffect(() => {
		search(movie.title || '', movie.year ? String(movie.year) : '');
	}, [search, movie.title, movie.year]);

	const choose = async (r) => {
		setLinking(r.tmdbId);
		setError(null);
		try {
			const d = await api.put(`/web/movies/${movie.id}/tmdb`, { tmdbId: r.tmdbId });
			onLinked(d.movie);
		} catch (err) {
			setError(err.fields?.tmdbId || err.code);
			setLinking(null);
		}
	};

	const msg = (code) => (code === 'required' || code.includes('.') ? fieldText(t, code) : errorText(t, { code }));

	return (
		<div className="modal" role="dialog" aria-modal="true" onClick={linking ? undefined : onClose}>
			<div className="modal__box modal__box--wide glass" onClick={(e) => e.stopPropagation()}>
				<div className="row between">
					<h2>{t('movie.link.title')}</h2>
					<button type="button" className="icon-btn" onClick={onClose} disabled={!!linking} aria-label={t('common.close')}><IconClose /></button>
				</div>
				<p className="muted">{t('movie.link.text')}</p>
				<form className="tmdb-search" onSubmit={(e) => { e.preventDefault(); search(q, year); }} noValidate>
					<input value={q} maxLength={100} placeholder={t('movie.link.query')} aria-label={t('movie.link.query')} onChange={(e) => setQ(e.target.value)} autoFocus />
					<input value={year} inputMode="numeric" maxLength={4} placeholder={t('movie.link.year')} aria-label={t('movie.link.year')}
						onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} className="tmdb-search__year" />
					<button type="submit" className="btn btn--primary" disabled={loading || !!linking}>{t('movie.link.search')}</button>
				</form>
				{error && <p className="field__error">{msg(error)}</p>}
				<div className="tmdb-results">
					{loading ? <Spinner /> : results && (results.length ? (
						<ul>
							{results.map((r) => (
								<li key={r.tmdbId} className="tmdb-result">
									{r.poster ? <img src={img(r.poster)} alt="" /> : <span className="tmdb-result__noposter">{r.title[0]}</span>}
									<div className="tmdb-result__body">
										<strong>{r.title}{r.year && <span className="muted"> ({r.year})</span>}</strong>
										{r.originalTitle && <span className="small muted">{r.originalTitle}</span>}
										{r.rating !== null && <span className="small mono"><IconStar width={12} height={12} /> {r.rating.toFixed(1)}</span>}
										{r.summary && <p className="small muted">{r.summary}{r.summary.length >= 220 ? '…' : ''}</p>}
									</div>
									<button type="button" className="btn btn--small" onClick={() => choose(r)} disabled={!!linking}>
										{linking === r.tmdbId ? t('movie.link.linking') : t('movie.link.choose')}
									</button>
								</li>
							))}
						</ul>
					) : <p className="muted">{t('movie.link.none')}</p>)}
				</div>
			</div>
		</div>
	);
}
