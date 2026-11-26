import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import {
	IconPlay, IconPause, IconVolume, IconMute, IconFullscreen, IconExitFullscreen, IconSettings, IconSubtitles, IconGlobe,
} from './Icons.jsx';
import Spinner from './Spinner.jsx';
import { api } from '../api.js';

// ISO 639-2 (used in video files) -> ISO 639-1
const ISO1 = {
	fre: 'fr', fra: 'fr', eng: 'en', spa: 'es', ger: 'de', deu: 'de', ita: 'it', por: 'pt', jpn: 'ja', chi: 'zh', zho: 'zh',
	rus: 'ru', ara: 'ar', dut: 'nl', nld: 'nl', pol: 'pl', swe: 'sv', kor: 'ko', hin: 'hi', tur: 'tr', dan: 'da', nor: 'no',
	fin: 'fi', gre: 'el', ell: 'el', heb: 'he', cze: 'cs', ces: 'cs', hun: 'hu', ukr: 'uk', rum: 'ro', ron: 'ro', cat: 'ca',
};
const iso1 = (l) => (!l ? null : l.length === 2 ? l : ISO1[l] || l);

function trackLabel(tr, uiLang, t) {
	const code = iso1(tr.lang);
	let name = null;
	try {
		if (code) name = new Intl.DisplayNames([uiLang], { type: 'language' }).of(code);
	} catch { /* unknown code */ }
	if (name && name.toLowerCase() === String(code).toLowerCase()) name = null;
	if (name) name = name[0].toUpperCase() + name.slice(1);
	const parts = [name || tr.title || t('player.track', { n: tr.index + 1 })];
	if (name && tr.title && !tr.title.toLowerCase().includes(name.toLowerCase())) parts.push(tr.title);
	if (tr.channels) parts.push(tr.channels >= 6 ? '5.1' : tr.channels === 2 ? t('player.stereo') : `${tr.channels} ch`);
	return parts.join(' · ');
}

// languages that can be asked for (same list as the server)
const SUB_LANGS = {
	en: 'English', fr: 'Français', es: 'Español', de: 'Deutsch', it: 'Italiano', pt: 'Português',
	nl: 'Nederlands', ru: 'Русский', ja: '日本語', zh: '中文', ar: 'العربية', pl: 'Polski', sv: 'Svenska',
};

export function formatTime(s) {
	if (!Number.isFinite(s) || s < 0) s = 0;
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const sec = Math.floor(s % 60);
	return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

function parseTimestamp(s) {
	const p = s.trim().replace(',', '.').split(':').map(Number);
	if (p.some((n) => Number.isNaN(n))) return NaN;
	return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
}

/** Minimal WebVTT parser -> [{ start, end, text }] (tags are stripped, text is rendered escaped by React). */
export function parseVtt(text) {
	const cues = [];
	const blocks = text.replace(/\r/g, '').split(/\n{2,}/);
	for (const block of blocks) {
		const lines = block.split('\n');
		const i = lines.findIndex((l) => l.includes('-->'));
		if (i < 0) continue;
		const [a, b] = lines[i].split('-->');
		const start = parseTimestamp(a);
		const end = parseTimestamp((b || '').trim().split(/\s+/)[0]);
		if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
		const body = lines.slice(i + 1).join('\n').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
		if (body) cues.push({ start, end, text: body });
	}
	return cues.sort((x, y) => x.start - y.start);
}

const readPref = (k, d) => {
	try {
		const v = localStorage.getItem(k);
		return v === null ? d : JSON.parse(v);
	} catch {
		return d;
	}
};
const writePref = (k, v) => {
	try {
		localStorage.setItem(k, JSON.stringify(v));
	} catch { /* storage disabled */ }
};

/**
 * Video player.
 * - "direct" mode: the original file is streamed with HTTP ranges (native seeking)
 * - "transcode" mode: the server converts on the fly; seeking restarts the conversion at the new position
 */
export default function Player({ movieId, info, subtitles = [], startAt = 0, defaultSubtitleLang, preferredLang, onProgress, onRequestLanguage, onLoadLanguages, overlay }) {
	const { t, lang: uiLang } = useI18n();
	const videoRef = useRef(null);
	const boxRef = useRef(null);
	const hideTimer = useRef(null);
	const pendingSeek = useRef(null);
	const lastSaved = useRef(0);

	const initialQuality = useMemo(() => {
		if (info.mode === 'direct' || info.videoCodec === 'h264') return 'source';
		return info.qualities.includes('720') ? '720' : 'source';
	}, [info]);

	const [quality, setQuality] = useState(initialQuality);
	const [forceTranscode, setForceTranscode] = useState(false);
	// audio tracks: the browser plays the default one natively, any other one needs the server conversion
	const tracks = useMemo(() => info.audioTracks || [], [info]);
	const nativeAudio = useMemo(() => Math.max(0, tracks.findIndex((x) => x.default)), [tracks]);
	const [audio, setAudio] = useState(() => {
		const preferred = tracks.findIndex((x) => preferredLang && iso1(x.lang) === preferredLang);
		return preferred >= 0 ? preferred : nativeAudio;
	});
	const direct = info.mode === 'direct' && quality === 'source' && !forceTranscode && audio === nativeAudio;
	// start (in seconds) of the current converted stream; null while the exact restart point is computed
	const [offset, setOffset] = useState(direct ? 0 : null);
	const [gen, setGen] = useState(0);
	const restartReq = useRef(0);
	const [time, setTime] = useState(startAt);
	const [bufferedEnd, setBufferedEnd] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [waiting, setWaiting] = useState(true);
	const [error, setError] = useState(false);
	const [volume, setVolume] = useState(() => readPref('ht_volume', 1));
	const [muted, setMuted] = useState(() => readPref('ht_muted', false));
	const [fullscreen, setFullscreen] = useState(false);
	const [controls, setControls] = useState(true);
	const [menu, setMenu] = useState(null); // 'settings' | 'subtitles' | null
	const [drag, setDrag] = useState(null);
	const [subId, setSubId] = useState(null);
	const [cues, setCues] = useState([]);
	const [subDelay, setSubDelay] = useState(0);
	const [langBusy, setLangBusy] = useState(null);
	const [langMissing, setLangMissing] = useState([]);
	const [available, setAvailable] = useState(null); // languages that exist for this movie (null = unknown yet)

	// ask once which subtitle languages exist, so the menu only offers real ones
	useEffect(() => {
		let alive = true;
		if (!onLoadLanguages) {
			setAvailable([]);
			return undefined;
		}
		onLoadLanguages().then((l) => alive && setAvailable(l || [])).catch(() => alive && setAvailable([]));
		return () => {
			alive = false;
		};
	}, [onLoadLanguages]);
	const subChosen = useRef(false);

	const duration = info.duration || 0;

	const src = direct
		? `/web/stream/${movieId}/direct`
		: offset === null ? undefined : `/web/stream/${movieId}/transcode?start=${offset.toFixed(3)}&quality=${quality}&audio=${audio}&n=${gen}`;

	/**
	 * (Re)starts the converted stream as close as possible to `target`.
	 * The server answers with the exact time the stream will start at (a keyframe when the video
	 * is copied without re-encoding): the displayed time and the subtitles stay in sync.
	 */
	const restartAt = useCallback(async (target, q) => {
		const req = ++restartReq.current;
		setWaiting(true);
		let start = Math.max(0, target);
		try {
			const d = await api.get(`/web/stream/${movieId}/seekpoint?t=${start.toFixed(3)}&quality=${q}`);
			if (Number.isFinite(d.start)) start = d.start;
		} catch { /* keep the requested time */ }
		if (req !== restartReq.current) return;
		setOffset(start);
		setTime(start);
		setGen((g) => g + 1);
	}, [movieId]);

	// initial position
	useEffect(() => {
		if (direct) {
			if (startAt > 0) pendingSeek.current = startAt;
		} else {
			restartAt(startAt, quality);
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// default subtitle: the user's language when it differs from the movie's
	useEffect(() => {
		if (subChosen.current || !defaultSubtitleLang) return;
		const s = subtitles.find((x) => x.lang === defaultSubtitleLang);
		if (s) {
			subChosen.current = true;
			setSubId(s.id);
		}
	}, [subtitles, defaultSubtitleLang]);

	useEffect(() => {
		let cancelled = false;
		if (!subId) {
			setCues([]);
			return undefined;
		}
		const s = subtitles.find((x) => x.id === subId);
		if (!s) return undefined;
		fetch(s.url, { credentials: 'same-origin' })
			.then((r) => (r.ok ? r.text() : ''))
			.then((txt) => !cancelled && setCues(parseVtt(txt)))
			.catch(() => !cancelled && setCues([]));
		return () => {
			cancelled = true;
		};
	}, [subId, subtitles]);

	const absTime = useCallback(() => {
		const v = videoRef.current;
		if (!v) return 0;
		return direct ? v.currentTime : (offset ?? 0) + v.currentTime;
	}, [direct, offset]);

	const play = useCallback(() => {
		const v = videoRef.current;
		if (!v) return;
		const p = v.play();
		if (p) p.catch(() => setPlaying(false));
	}, []);

	const toggle = useCallback(() => {
		const v = videoRef.current;
		if (!v) return;
		if (v.paused) play();
		else v.pause();
	}, [play]);

	const seek = useCallback((target) => {
		const v = videoRef.current;
		if (!v) return;
		const t2 = Math.max(0, Math.min(duration ? duration - 0.5 : target, target));
		setTime(t2);
		if (direct) {
			v.currentTime = t2;
		} else {
			// already received by the browser? then a local seek is enough
			const rel = t2 - (offset ?? 0);
			let local = false;
			for (let i = 0; i < v.buffered.length; i++) {
				if (rel >= v.buffered.start(i) && rel <= v.buffered.end(i) - 0.5) local = true;
			}
			if (local) v.currentTime = rel;
			else restartAt(t2, quality);
		}
	}, [direct, duration, offset, quality, restartAt]);

	const changeQuality = (q) => {
		const at = absTime();
		setMenu(null);
		if (q === quality) return;
		setWaiting(true);
		setQuality(q);
		if (info.mode === 'direct' && q === 'source' && !forceTranscode && audio === nativeAudio) pendingSeek.current = at;
		else restartAt(at, q);
	};

	const changeAudio = (i) => {
		const at = absTime();
		setMenu(null);
		if (i === audio) return;
		setWaiting(true);
		setAudio(i);
		if (info.mode === 'direct' && quality === 'source' && !forceTranscode && i === nativeAudio) pendingSeek.current = at;
		else restartAt(at, quality);
	};

	const requestLanguage = async (lang) => {
		if (!onRequestLanguage || langBusy) return;
		setLangBusy(lang);
		try {
			const d = await onRequestLanguage(lang);
			const track = d.found && d.subtitles.find((x) => x.lang === lang);
			if (track) {
				subChosen.current = true;
				setSubId(track.id);
				setSubDelay(0);
				setMenu(null);
			} else {
				setLangMissing((l) => [...l, lang]);
			}
		} catch {
			setLangMissing((l) => [...l, lang]);
		} finally {
			setLangBusy(null);
		}
	};

	// video element events
	useEffect(() => {
		const v = videoRef.current;
		if (!v) return undefined;
		v.volume = volume;
		v.muted = muted;
		const onTime = () => {
			const now = direct ? v.currentTime : (offset ?? 0) + v.currentTime;
			setTime(now);
			if (v.buffered.length) setBufferedEnd((direct ? 0 : (offset ?? 0)) + v.buffered.end(v.buffered.length - 1));
			if (onProgress && Math.abs(now - lastSaved.current) > 15) {
				lastSaved.current = now;
				onProgress(now);
			}
		};
		const onMeta = () => {
			if (pendingSeek.current !== null) {
				v.currentTime = pendingSeek.current;
				pendingSeek.current = null;
			}
			play();
		};
		const onPlay = () => setPlaying(true);
		const onPause = () => {
			setPlaying(false);
			if (onProgress) onProgress(direct ? v.currentTime : (offset ?? 0) + v.currentTime);
		};
		const onWaiting = () => setWaiting(true);
		const onPlaying = () => {
			setWaiting(false);
			setError(false);
		};
		const onCanPlay = () => setWaiting(false);
		const onError = () => {
			if (!v.error) return;
			if (direct && !forceTranscode) {
				// the browser cannot decode this file after all: convert it
				const at = v.currentTime || startAt;
				setForceTranscode(true);
				restartAt(at, quality);
				return;
			}
			setError(true);
			setWaiting(false);
		};
		v.addEventListener('timeupdate', onTime);
		v.addEventListener('progress', onTime);
		v.addEventListener('loadedmetadata', onMeta);
		v.addEventListener('play', onPlay);
		v.addEventListener('pause', onPause);
		v.addEventListener('waiting', onWaiting);
		v.addEventListener('playing', onPlaying);
		v.addEventListener('canplay', onCanPlay);
		v.addEventListener('error', onError);
		return () => {
			v.removeEventListener('timeupdate', onTime);
			v.removeEventListener('progress', onTime);
			v.removeEventListener('loadedmetadata', onMeta);
			v.removeEventListener('play', onPlay);
			v.removeEventListener('pause', onPause);
			v.removeEventListener('waiting', onWaiting);
			v.removeEventListener('playing', onPlaying);
			v.removeEventListener('canplay', onCanPlay);
			v.removeEventListener('error', onError);
		};
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [direct, offset, forceTranscode, play, onProgress, restartAt, quality]);

	// stop the download stream when leaving the page
	useEffect(() => () => {
		const v = videoRef.current;
		if (v) {
			v.pause();
			v.removeAttribute('src');
			v.load();
		}
	}, []);

	useEffect(() => {
		const v = videoRef.current;
		if (v) {
			v.volume = volume;
			v.muted = muted;
		}
		writePref('ht_volume', volume);
		writePref('ht_muted', muted);
	}, [volume, muted]);

	useEffect(() => {
		const onFs = () => setFullscreen(document.fullscreenElement === boxRef.current);
		document.addEventListener('fullscreenchange', onFs);
		return () => document.removeEventListener('fullscreenchange', onFs);
	}, []);

	const toggleFullscreen = () => {
		const box = boxRef.current;
		if (!box) return;
		if (document.fullscreenElement) {
			document.exitFullscreen?.().catch(() => {});
		} else if (box.requestFullscreen) {
			box.requestFullscreen().catch(() => {});
		} else if (videoRef.current?.webkitEnterFullscreen) {
			videoRef.current.webkitEnterFullscreen();
		}
	};

	const showControls = () => {
		setControls(true);
		clearTimeout(hideTimer.current);
		hideTimer.current = setTimeout(() => setControls(false), 3000);
	};
	useEffect(() => () => clearTimeout(hideTimer.current), []);

	const onKey = (e) => {
		if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
		const k = e.key;
		if (k === ' ' || k === 'k') {
			e.preventDefault();
			toggle();
		} else if (k === 'ArrowRight' && e.target.type !== 'range') {
			e.preventDefault();
			seek(absTime() + 10);
		} else if (k === 'ArrowLeft' && e.target.type !== 'range') {
			e.preventDefault();
			seek(absTime() - 10);
		} else if (k === 'f') {
			toggleFullscreen();
		} else if (k === 'm') {
			setMuted((m) => !m);
		}
		showControls();
	};

	const shown = drag ?? time;
	// subDelay > 0: subtitles appear later
	const cueTime = shown - subDelay;
	const cue = cues.find((c) => cueTime >= c.start && cueTime <= c.end);
	const pct = (x) => (duration ? Math.min(100, (x / duration) * 100) : 0);
	const visible = controls || !playing || menu;

	return (
		// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
		<div
			ref={boxRef}
			className={`player${visible ? '' : ' player--idle'}${fullscreen ? ' player--fs' : ''}`}
			onMouseMove={showControls}
			onTouchStart={showControls}
			onKeyDown={onKey}
			tabIndex={0}
		>
			<video
				ref={videoRef}
				className="player__video"
				src={src}
				preload="auto"
				playsInline
				onClick={() => {
					setMenu(null);
					toggle();
				}}
				onDoubleClick={toggleFullscreen}
			/>

			{cue && <div className="player__cue"><span>{cue.text}</span></div>}

			{(waiting && !error) && <div className="player__center"><Spinner /></div>}
			{!playing && !waiting && !error && (
				<button type="button" className="player__big-play" onClick={toggle} aria-label={t('player.play')}>
					<IconPlay width={36} height={36} />
				</button>
			)}
			{error && (
				<div className="player__center player__error">
					<p>{t('player.error')}</p>
					<button type="button" className="btn btn--primary" onClick={() => { setError(false); setForceTranscode(true); restartAt(absTime(), quality); }}>
						{t('stream.retry')}
					</button>
				</div>
			)}
			{overlay && <div className="player__overlay">{overlay}</div>}

			<div className="player__controls" onClick={(e) => e.stopPropagation()}>
				<div className="player__seek">
					<div className="player__track">
						<div className="player__buffered" style={{ width: `${pct(bufferedEnd)}%` }} />
						<div className="player__played" style={{ width: `${pct(shown)}%` }} />
					</div>
					<input
						type="range"
						min={0}
						max={duration || 0}
						step={0.1}
						value={Math.min(shown, duration || 0)}
						aria-label="seek"
						onChange={(e) => setDrag(Number(e.target.value))}
						onPointerUp={() => { if (drag !== null) { seek(drag); setDrag(null); } }}
						onTouchEnd={() => { if (drag !== null) { seek(drag); setDrag(null); } }}
						onKeyUp={() => { if (drag !== null) { seek(drag); setDrag(null); } }}
					/>
				</div>
				<div className="player__bar">
					<button type="button" className="icon-btn" onClick={toggle} aria-label={playing ? t('player.pause') : t('player.play')}>
						{playing ? <IconPause /> : <IconPlay />}
					</button>
					<div className="player__volume">
						<button type="button" className="icon-btn" onClick={() => setMuted((m) => !m)} aria-label={muted ? t('player.unmute') : t('player.mute')}>
							{muted || volume === 0 ? <IconMute /> : <IconVolume />}
						</button>
						<input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label="volume"
							onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }} />
					</div>
					<span className="player__time">{formatTime(shown)} / {formatTime(duration)}</span>
					<span className="player__spacer" />
					{!direct && <span className="player__tag">{t('stream.convert')}</span>}
					<div className="player__menu-wrap">
						<button type="button" className={`icon-btn player__pill${subId ? ' icon-btn--on' : ''}`} onClick={() => setMenu(menu === 'subtitles' ? null : 'subtitles')}
							aria-label={t('player.subtitles')} title={t('player.subtitles')}>
							<IconSubtitles />
							<span className="player__btn-label">{subtitles.find((x) => x.id === subId)?.lang.toUpperCase() || t('player.off')}</span>
						</button>
						{menu === 'subtitles' && (
							<div className="player__menu">
								<div className="player__menu-title">{t('player.subtitles')}</div>
								<button type="button" className={!subId ? 'active' : ''} onClick={() => { subChosen.current = true; setSubId(null); setMenu(null); }}>{t('player.off')}</button>
								{subtitles.map((s) => (
									<button type="button" key={s.id} className={subId === s.id ? 'active' : ''}
										onClick={() => { subChosen.current = true; setSubId(s.id); setSubDelay(0); setMenu(null); }}>
										{s.lang === 'und' ? (s.label && s.label !== 'Subtitles' ? s.label : t('player.unknownLang')) : s.label}
										{subtitles.filter((x) => x.lang === s.lang).length > 1 ? ` (${t(`player.src.${s.source}`)})` : ''}
									</button>
								))}
								{subId && (
									<div className="player__delay">
										<span>{t('player.delay')}</span>
										<div>
											<button type="button" onClick={() => setSubDelay((d) => Math.round((d - 0.5) * 10) / 10)} aria-label="-0.5 s">−</button>
											<button type="button" onClick={() => setSubDelay(0)} title={t('player.reset')}>{subDelay > 0 ? '+' : ''}{subDelay.toFixed(1)} s</button>
											<button type="button" onClick={() => setSubDelay((d) => Math.round((d + 0.5) * 10) / 10)} aria-label="+0.5 s">+</button>
										</div>
									</div>
								)}
								{onRequestLanguage && available === null && (
									<div className="player__menu-title">{t('player.moreLanguages')} — {t('player.searching')}</div>
								)}
								{onRequestLanguage && available && Object.keys(SUB_LANGS).some((c) => available.includes(c) && !subtitles.some((x) => x.lang === c)) && (
									<>
										<div className="player__menu-title">{t('player.moreLanguages')}</div>
										{Object.entries(SUB_LANGS).filter(([code]) => available.includes(code) && !subtitles.some((x) => x.lang === code)).map(([code, name]) => {
											const missing = langMissing.includes(code);
											return (
												<button type="button" key={code} disabled={missing || !!langBusy} className={missing ? 'muted' : ''}
													onClick={() => requestLanguage(code)}>
													{name}{langBusy === code ? ` — ${t('player.searching')}` : missing ? ` — ${t('player.unavailable')}` : ''}
												</button>
											);
										})}
									</>
								)}
							</div>
						)}
					</div>
					{tracks.length > 1 && (
						<div className="player__menu-wrap">
							<button type="button" className="icon-btn player__pill" onClick={() => setMenu(menu === 'audio' ? null : 'audio')}
								aria-label={t('player.audio')} title={t('player.audio')}>
								<IconGlobe />
								<span className="player__btn-label">{(iso1(tracks[audio]?.lang) || String(audio + 1)).toUpperCase()}</span>
							</button>
							{menu === 'audio' && (
								<div className="player__menu">
									<div className="player__menu-title">{t('player.audio')}</div>
									{tracks.map((tr) => (
										<button type="button" key={tr.index} className={audio === tr.index ? 'active' : ''} onClick={() => changeAudio(tr.index)}>
											{trackLabel(tr, uiLang, t)}
										</button>
									))}
								</div>
							)}
						</div>
					)}
					<div className="player__menu-wrap">
						<button type="button" className="icon-btn player__pill" onClick={() => setMenu(menu === 'settings' ? null : 'settings')}
							aria-label={t('player.quality')} title={t('player.quality')}>
							<IconSettings />
							<span className="player__btn-label">{quality === 'source' ? (info.height ? `${info.height}p` : t('player.source')) : `${quality}p`}</span>
						</button>
						{menu === 'settings' && (
							<div className="player__menu">
								<div className="player__menu-title">{t('player.quality')}</div>
								{info.qualities.map((q) => (
									<button type="button" key={q} className={quality === q ? 'active' : ''} onClick={() => changeQuality(q)}>
										{q === 'source' ? `${t('player.source')}${info.height ? ` (${info.height}p)` : ''}` : `${q}p`}
									</button>
								))}
							</div>
						)}
					</div>
					<button type="button" className="icon-btn" onClick={toggleFullscreen} aria-label={fullscreen ? t('player.exitFullscreen') : t('player.fullscreen')}>
						{fullscreen ? <IconExitFullscreen /> : <IconFullscreen />}
					</button>
				</div>
			</div>
		</div>
	);
}
