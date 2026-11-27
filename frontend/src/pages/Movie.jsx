import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, img } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n, errorText } from '../i18n/index.jsx';
import { formatBytes, formatDuration } from '../hooks.js';
import Player, { formatTime } from '../components/Player.jsx';
import Comments from '../components/Comments.jsx';
import Spinner from '../components/Spinner.jsx';
import TmdbLinkDialog from '../components/TmdbLinkDialog.jsx';
import { IconPlay, IconStar, IconBack, IconEye, IconPeers, IconBolt, IconTrophy, IconCheck } from '../components/Icons.jsx';

export { formatBytes };

const SOURCE_LABEL = { archive: 'Internet Archive', peertube: 'PeerTube', magnet: 'Magnet' };

/** Live badges shown over the player. */
function Telemetry({ status }) {
	const { t } = useI18n();
	if (!status?.video) return null;
	const pct = Math.floor((status.progress || 0) * 100);
	return (
		<div className="telemetry">
			<span className="tele tele--fire"><span className="dot dot--ping" /> {status.video.mode === 'direct' ? t('stream.direct') : t('stream.transcoding')}</span>
			{status.state === 'downloading' && <span className="tele">▼ {formatBytes(status.downloadSpeed)}/s</span>}
			{status.state === 'downloading' && <span className="tele"><IconPeers width={12} height={12} /> {status.peers}</span>}
			<span className="tele tele--gold">{status.state === 'ready' ? t('stream.ready') : t('stream.progress', { p: pct })}</span>
		</div>
	);
}

function Preparing({ status, onRetry }) {
	const { t } = useI18n();
	if (status?.state === 'error') {
		return (
			<div className="prepare">
				<p>{t('stream.error', { error: status.error || '' })}</p>
				<button type="button" className="btn btn--primary" onClick={onRetry}>{t('stream.retry')}</button>
			</div>
		);
	}
	const required = status?.required || 0;
	const buffered = Math.min(status?.buffered || 0, required || Infinity);
	const pct = required ? Math.floor((buffered / required) * 100) : 0;
	let label = t('stream.metadata');
	if (status?.state === 'downloading' || status?.state === 'ready') label = status.video ? t('stream.downloading') : t('stream.probing');
	return (
		<div className="prepare">
			<Spinner />
			<p className="prepare__label">{label}</p>
			{required > 0 && (
				<>
					<div className="lava-track lava-track--lg prepare__bar" aria-label={`${pct}%`}><div style={{ width: `${pct}%` }} /></div>
					<span className="mono small">{pct}% · {formatBytes(buffered)} / {formatBytes(required)}</span>
				</>
			)}
			{status?.state === 'downloading' && (
				<div className="row gap wrap mono small muted center">
					<span className="accent">▼ {formatBytes(status.downloadSpeed)}/s</span>
					<span>{t('stream.peers', { n: status.peers })}</span>
					{status.webSeeds > 0 && <span>{t('stream.webseeds', { n: status.webSeeds })}</span>}
				</div>
			)}
		</div>
	);
}

function StreamCard({ movie, status }) {
	const { t } = useI18n();
	const v = status?.video;
	const state = status?.state || movie.downloadStatus;
	const pct = status ? Math.floor((status.progress || 0) * 100) : movie.downloadStatus === 'ready' ? 100 : 0;
	const rows = [
		[t('movie.state'), state === 'ready' ? t('downloads.status.ready') : state === 'idle' ? '—' : t(`downloads.status.${['downloading', 'metadata', 'error'].includes(state) ? state : 'paused'}`)],
		v && [t('movie.mode'), v.mode === 'direct' ? t('movie.modeDirect') : t('movie.modeTranscode')],
		v?.height && [t('movie.resolution'), `${v.width}×${v.height}`],
		v && [t('movie.codecs'), [v.videoCodec, v.audioCodec].filter(Boolean).join(' / ').toUpperCase()],
		status?.fileSize > 0 && [t('movie.size'), formatBytes(status.fileSize)],
	].filter(Boolean);
	return (
		<div className="side-card glass">
			<h3 className="side-card__title"><IconBolt className="accent" /> {t('movie.stream')}</h3>
			{!status && state === 'idle' ? <p className="muted small">{t('movie.streamIdle')}</p> : (
				<>
					<dl className="kv mono">
						{rows.map(([k, val]) => <div key={k}><dt>{k}</dt><dd>{val}</dd></div>)}
					</dl>
					<div className="dl__progress">
						<div className="lava-track lava-track--lg"><div style={{ width: `${pct}%` }} /></div>
						<span className="mono">{pct}%</span>
					</div>
					{status?.state === 'downloading' && (
						<div className="row gap wrap mono small">
							<span className="accent">▼ {formatBytes(status.downloadSpeed)}/s</span>
							<span>{t('stream.peers', { n: status.peers })}</span>
							{status.webSeeds > 0 && <span>{t('stream.webseeds', { n: status.webSeeds })}</span>}
						</div>
					)}
				</>
			)}
		</div>
	);
}

/** Vote for this film in the Hypertube Awards categories. */
function AwardsCard({ movieId }) {
	const { t } = useI18n();
	const [state, setState] = useState(null);
	const load = useCallback(() => api.get(`/web/movies/${movieId}/awards`).then(setState).catch(() => {}), [movieId]);
	useEffect(() => {
		load();
	}, [load]);
	if (!state) return null;
	const toggle = async (cat) => {
		if (state.voted.includes(cat)) await api.del(`/web/awards/${cat}`).catch(() => {});
		else await api.put(`/web/awards/${cat}`, { movieId }).catch(() => {});
		load();
	};
	return (
		<div className="side-card glass">
			<h3 className="side-card__title"><IconTrophy className="gold" /> {t('awards.title')}</h3>
			<p className="muted small">{t('awards.movieCard')}</p>
			<div className="chips-wrap">
				{state.categories.map((c) => {
					const on = state.voted.includes(c);
					return (
						<button type="button" key={c} className={`chip chip--sm${on ? ' chip--active' : ''}`} aria-pressed={on} onClick={() => toggle(c)}>
							{on && <IconCheck width={13} height={13} />} {t(`awards.cat.${c}`)}
						</button>
					);
				})}
			</div>
			<Link to="/awards" className="link-more">{t('awards.see')} →</Link>
		</div>
	);
}

export default function Movie() {
	const { id } = useParams();
	const { user } = useAuth();
	const { t, lang } = useI18n();
	const navigate = useNavigate();
	const [data, setData] = useState(null);
	const [error, setError] = useState(null);
	const [phase, setPhase] = useState('idle'); // idle | preparing | playing
	const [status, setStatus] = useState(null);
	const [subtitles, setSubtitles] = useState([]);
	const [linking, setLinking] = useState(false);
	const pollRef = useRef(null);

	useEffect(() => {
		let alive = true;
		setData(null);
		setPhase('idle');
		setStatus(null);
		api.get(`/web/movies/${id}`)
			.then((d) => alive && setData(d))
			.catch((err) => alive && setError(err));
		return () => {
			alive = false;
		};
	}, [id]);

	useEffect(() => () => clearTimeout(pollRef.current), []);

	const poll = useCallback(async () => {
		clearTimeout(pollRef.current);
		try {
			const d = await api.get(`/web/movies/${id}/status`);
			setStatus(d.status);
			setSubtitles(d.subtitles);
			setPhase((p) => (p === 'preparing' && d.status.canPlay ? 'playing' : p));
			const done = d.status.state === 'ready' && d.subtitles.length > 0;
			pollRef.current = setTimeout(poll, d.status.canPlay ? (done ? 30000 : 4000) : 1500);
		} catch {
			pollRef.current = setTimeout(poll, 5000);
		}
	}, [id]);

	const start = async () => {
		setPhase('preparing');
		try {
			const d = await api.post(`/web/movies/${id}/play`);
			setStatus(d.status);
			if (d.status.canPlay) setPhase('playing');
			setData((x) => ({ ...x, watched: true }));
		} catch (err) {
			setStatus({ state: 'error', error: errorText(t, err) });
		}
		poll();
	};

	const saveProgress = useCallback((position) => {
		api.post(`/web/movies/${id}/progress`, { position: Math.floor(position) }).catch(() => {});
	}, [id]);

	const requestLanguage = useCallback(async (lang) => {
		const d = await api.post(`/web/movies/${id}/subtitles`, { lang });
		setSubtitles(d.subtitles);
		return d;
	}, [id]);

	const loadLanguages = useCallback(
		() => api.get(`/web/movies/${id}/subtitles/available`).then((d) => d.languages),
		[id],
	);

	const remove = async () => {
		if (!window.confirm(t('movie.deleteConfirm'))) return;
		try {
			await api.del(`/web/movies/${id}`);
			navigate('/library');
		} catch { /* ignore */ }
	};

	if (error) {
		return (
			<div className="page">
				<div className="alert alert--error">{errorText(t, error)}</div>
				<Link to="/library" className="btn btn--basalt"><IconBack width={16} height={16} /> {t('movie.back')}</Link>
			</div>
		);
	}
	if (!data) return <Spinner page />;

	const m = data.movie;
	const resumeAt = data.position > 30 ? data.position : 0;
	const subLang = user?.language && user.language !== m.originalLanguage ? user.language : null;
	const people = [
		[t('movie.director'), m.directors],
		[t('movie.producer'), m.producers],
		[t('movie.writer'), m.writers],
	].filter(([, list]) => list?.length);

	return (
		<div className="page movie">
			{m.backdrop && <div className="movie__backdrop" style={{ backgroundImage: `url("${img(m.backdrop)}")` }} />}
			<Link to="/library" className="back-link"><IconBack width={16} height={16} /> {t('movie.back')}</Link>

			<div className="movie__stage">
				{phase === 'playing' && status?.video ? (
					<Player
						movieId={m.id}
						info={status.video}
						subtitles={subtitles}
						startAt={resumeAt}
						defaultSubtitleLang={subLang}
						preferredLang={user?.language}
						onProgress={saveProgress}
						onRequestLanguage={requestLanguage}
						onLoadLanguages={loadLanguages}
						overlay={<Telemetry status={status} />}
					/>
				) : phase === 'preparing' ? (
					<div className="stage-box"><Preparing status={status} onRetry={start} /></div>
				) : (
					<button type="button" className="stage-box stage-box--poster" onClick={start}
						style={m.backdrop || m.poster ? { backgroundImage: `url("${img(m.backdrop || m.poster)}")` } : undefined}>
						<span className="stage-box__play"><IconPlay width={36} height={36} /></span>
						<span className="stage-box__label">{resumeAt ? t('movie.resume', { time: formatTime(resumeAt) }) : t('movie.play')}</span>
					</button>
				)}
			</div>

			<div className="movie__layout">
				<div className="movie__main">
					<span className="kicker"><span className="dot" /> {phase === 'playing' ? t('movie.inProgress') : t('movie.kicker')}</span>
					<h1 className="movie__title">{m.title}</h1>
					<div className="movie__chips">
						{m.rating !== null
							? <span className="score glass"><IconStar width={16} height={16} /> <strong>{m.rating.toFixed(1)}</strong><span className="mono muted">/10 · {t('movie.votes', { n: m.voteCount })}</span></span>
							: <span className="score glass muted">{t('movie.noRating')}</span>}
						{data.watched && <span className="status status--ready"><IconEye width={13} height={13} /> {t('movie.watched')}</span>}
					</div>
					<div className="tags mono">
						{m.year && <span className="tag">{m.year}</span>}
						{m.runtime && <span className="tag">{formatDuration(m.runtime * 60)}</span>}
						{m.genres?.map((g) => <span key={g} className="tag">{g}</span>)}
						{m.downloadStatus === 'ready' && <span className="tag tag--fire">{t('movie.downloaded')}</span>}
					</div>
					{data.canLink && !m.tmdbId && (
						<div className="link-notice glass">
							<p>{t('movie.link.notFound')}</p>
							<button type="button" className="btn btn--primary btn--small" onClick={() => setLinking(true)}>{t('movie.link.open')}</button>
						</div>
					)}
					<p className="movie__summary">{m.summary || t('movie.noSummary')}</p>

					<dl className="movie__people">
						{people.map(([label, list]) => (
							<div key={label}><dt className="mono-label">{label}</dt><dd>{list.join(', ')}</dd></div>
						))}
						<div>
							<dt className="mono-label">{t('movie.source')}</dt>
							<dd>
								{m.sourceUrl ? <a href={m.sourceUrl} target="_blank" rel="noopener noreferrer">{SOURCE_LABEL[m.source]}</a> : SOURCE_LABEL[m.source]}
								{m.imdbId && <> · <a href={`https://www.imdb.com/title/${m.imdbId}/`} target="_blank" rel="noopener noreferrer">IMDb</a></>}
							</dd>
						</div>
						{data.addedBy && <div><dt className="mono-label">{t('movie.addedBy')}</dt><dd><Link to={`/users/${data.addedBy.id}`}>{data.addedBy.username}</Link></dd></div>}
						{m.licence && <div><dt className="mono-label">{t('movie.licence')}</dt><dd>{m.licence}</dd></div>}
						{m.uploader && <div><dt className="mono-label">{t('movie.uploader')}</dt><dd>{m.uploader}</dd></div>}
					</dl>

					{m.cast?.length > 0 && (
						<section className="block">
							<div className="block__head"><h2 className="block__title"><span className="bar" /> {t('movie.cast')}</h2></div>
							<ul className="cast">
								{m.cast.map((c, i) => {
									const wiki = c.wiki && (c.wiki[lang] || c.wiki.en || Object.values(c.wiki)[0]);
									const body = (
										<>
											<span className="cast__photo">
												{c.photo ? <img src={img(c.photo)} alt="" loading="lazy" /> : <span className="cast__nophoto">{c.name[0]}</span>}
												{wiki && <span className="cast__wiki" aria-hidden="true">W</span>}
											</span>
											<strong>{c.name}</strong>
											{c.character && <span className="accent small">{c.character}</span>}
										</>
									);
									return (
										<li key={`${c.name}-${i}`} className="glass">
											{wiki ? (
												<a href={wiki} target="_blank" rel="noopener noreferrer" className="cast__link" title={t('movie.wikipedia', { name: c.name })}>{body}</a>
											) : body}
										</li>
									);
								})}
							</ul>
						</section>
					)}

					<Comments movieId={m.id} />
				</div>

				<aside className="movie__side">
					<div className="movie__poster">
						{m.poster ? <img src={img(m.poster)} alt={m.title} /> : <div className="card__placeholder">{m.title}</div>}
					</div>
					<StreamCard movie={m} status={status} />
					<AwardsCard movieId={m.id} />
					{data.canLink && m.tmdbId && <button type="button" className="btn btn--block" onClick={() => setLinking(true)}>{t('movie.link.wrong')}</button>}
					{data.canDelete && <button type="button" className="btn btn--danger btn--block" onClick={remove}>{t('movie.delete')}</button>}
				</aside>
			</div>
			{linking && (
				<TmdbLinkDialog
					movie={m}
					onClose={() => setLinking(false)}
					onLinked={(movie) => { setData((x) => ({ ...x, movie })); setLinking(false); }}
				/>
			)}
		</div>
	);
}
