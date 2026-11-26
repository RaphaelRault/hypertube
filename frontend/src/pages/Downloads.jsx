import { Link } from 'react-router-dom';
import { img } from '../api.js';
import { useI18n } from '../i18n/index.jsx';
import { usePoll, formatBytes } from '../hooks.js';
import Spinner from '../components/Spinner.jsx';
import { IconDownload, IconPeers, IconBolt, IconDisk, IconPlay, IconShield } from '../components/Icons.jsx';

function Stat({ icon: Icon, label, value, unit, foot, children }) {
	return (
		<div className="stat glass">
			<div className="stat__head">
				<span className="mono-label"><span className="dot" /> {label}</span>
				<Icon className="accent" width={20} height={20} />
			</div>
			<div className="stat__value">{value}{unit && <small>{unit}</small>}</div>
			{children}
			{foot && <div className="stat__foot mono">{foot}</div>}
		</div>
	);
}

function splitBytes(n) {
	const [v, u] = formatBytes(n).split(' ');
	return { v, u };
}

export default function Downloads() {
	const { t, lang } = useI18n();
	const data = usePoll('/web/engine', 3000);

	if (!data) return <Spinner page />;
	const speed = splitBytes(data.downloadSpeed);
	const used = splitBytes(data.disk.used);
	const pct = data.disk.size ? Math.round(((data.disk.size - data.disk.free) / data.disk.size) * 100) : 0;

	return (
		<div className="page">
			<h1 className="page__title"><IconBolt className="accent" /> {t('nav.downloads')}</h1>

			<div className="stats">
				<Stat icon={IconDownload} label={t('downloads.speed')} value={speed.v} unit={`${speed.u}/s`} />
				<Stat icon={IconPeers} label={t('downloads.peers')} value={data.peers} />
				<Stat icon={IconBolt} label={t('downloads.active')} value={data.active} />
				<Stat icon={IconDisk} label={t('downloads.cache')} value={used.v} unit={used.u}
					foot={t('downloads.free', { size: formatBytes(data.disk.free) })}>
					<div className="ring" style={{ '--pct': `${pct}%` }} aria-label={`${pct}%`}><span className="mono">{pct}%</span></div>
				</Stat>
			</div>

			<section className="block">
				<div className="block__head">
					<h2 className="block__title"><span className="bar" /> {t('downloads.list')}</h2>
				</div>
				{data.movies.length === 0 ? <p className="empty">{t('downloads.empty')}</p> : (
					<div className="dl-list">
						{data.movies.map((m) => {
							const pc = Math.floor(m.progress * 100);
							return (
								<article key={m.id} className={`dl glass dl--${m.status}`}>
									<Link to={`/movies/${m.id}`} className="dl__poster">
										{m.poster ? <img src={img(m.poster)} alt="" loading="lazy" /> : <span />}
									</Link>
									<div className="dl__body">
										<div className="row gap wrap">
											<Link to={`/movies/${m.id}`} className="dl__title">{m.title}</Link>
											<span className={`status status--${m.status}`}><span className="dot" /> {t(`downloads.status.${m.status}`)}</span>
										</div>
										<div className="tags mono">
											{m.year && <span className="tag">{m.year}</span>}
											{m.video?.height && <span className="tag">{m.video.height}p</span>}
											{m.video?.codec && <span className="tag">{m.video.codec.toUpperCase()}</span>}
											{m.video && <span className="tag">{m.video.mode === 'direct' ? t('stream.direct') : t('stream.transcoding')}</span>}
											{m.fileSize > 0 && <span className="tag">{formatBytes(m.fileSize)}</span>}
										</div>
										<div className="dl__meta mono">
											{m.status === 'downloading' && <span className="accent">▼ {formatBytes(m.downloadSpeed)}/s</span>}
											{m.status === 'downloading' && <span>{t('stream.peers', { n: m.peers })}{m.webSeeds ? ` · ${t('stream.webseeds', { n: m.webSeeds })}` : ''}</span>}
											<span className="muted">{t('downloads.purgeOn', { date: new Date(m.purgeAt).toLocaleDateString(lang) })}</span>
										</div>
										<div className="dl__progress">
											<div className="lava-track lava-track--lg"><div style={{ width: `${pc}%` }} /></div>
											<span className="mono">{pc}%</span>
										</div>
									</div>
									<Link to={`/movies/${m.id}`} className="btn btn--primary btn--small dl__open"><IconPlay width={16} height={16} /> <span className="hide-sm">{t('downloads.open')}</span></Link>
								</article>
							);
						})}
					</div>
				)}
			</section>

			<section className="retention glass">
				<div className="retention__icon"><IconShield width={26} height={26} /></div>
				<div>
					<h2 className="row gap wrap">{t('downloads.retention')} <span className="mono-tag mono-tag--fire">{t('downloads.automatic')}</span></h2>
					<p className="muted">{t('downloads.retentionText', { days: data.retentionDays })}</p>
				</div>
			</section>
		</div>
	);
}
