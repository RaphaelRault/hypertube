import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useI18n, errorText, fieldText } from '../i18n/index.jsx';
import { MAGNET_RE } from '../validation.js';
import { IconClose, IconMagnet } from './Icons.jsx';

const MAX_TORRENT = 2 * 1024 * 1024;
const MAX_FILES = 20;

const fileError = (f) => {
	if (!/\.torrent$/i.test(f.name)) return 'torrent.invalid';
	if (f.size > MAX_TORRENT) return 'torrent.too_large';
	return null;
};

/**
 * Adds legal torrents to the library: a magnet link, or one or several .torrent files.
 * Several files are sent one after the other; each one gets its own result line.
 */
export default function MagnetDialog({ onClose }) {
	const { t } = useI18n();
	const navigate = useNavigate();
	const [mode, setMode] = useState('magnet'); // magnet | torrent
	const [magnet, setMagnet] = useState('');
	const [files, setFiles] = useState([]); // { file, status: ready|invalid|sending|done|error, error, movie }
	const [title, setTitle] = useState('');
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);
	const [finished, setFinished] = useState(false);

	const msg = (code) => (code.includes('.') ? fieldText(t, code) : errorText(t, { code }));
	const ready = files.filter((f) => f.status === 'ready');
	const multi = files.length > 1;

	const onFiles = (e) => {
		const list = [...(e.target.files || [])];
		setError(null);
		setFinished(false);
		if (list.length > MAX_FILES) {
			e.target.value = '';
			setFiles([]);
			return setError('torrent.too_many');
		}
		setFiles(list.map((file) => {
			const err = fileError(file);
			return { file, status: err ? 'invalid' : 'ready', error: err };
		}));
	};

	const update = (i, patch) => setFiles((prev) => prev.map((f, j) => (j === i ? { ...f, ...patch } : f)));

	const sendFile = (file, name) => {
		const fd = new FormData();
		fd.append('torrent', file);
		if (name) fd.append('title', name);
		return api.post('/web/movies/torrent', fd);
	};

	const submit = async (e) => {
		e.preventDefault();
		setError(null);
		if (mode === 'magnet') {
			if (!MAGNET_RE.test(magnet.trim())) return setError('magnet.invalid');
			setBusy(true);
			try {
				const d = await api.post('/web/movies', { magnet: magnet.trim(), title: title.trim() || undefined });
				navigate(`/movies/${d.movie.id}`);
			} catch (err) {
				setError(err.fields?.magnet || err.code);
				setBusy(false);
			}
			return;
		}

		if (!files.length) return setError('torrent.missing');
		if (!ready.length) return setError(files[0].error || 'torrent.invalid');

		// a single file: same as before, open the film once added
		if (!multi) {
			setBusy(true);
			try {
				const d = await sendFile(files[0].file, title.trim() || undefined);
				navigate(`/movies/${d.movie.id}`);
			} catch (err) {
				setError(err.fields?.torrent || err.code);
				setBusy(false);
			}
			return;
		}

		setBusy(true);
		for (let i = 0; i < files.length; i++) {
			if (files[i].status !== 'ready') continue;
			update(i, { status: 'sending' });
			try {
				const d = await sendFile(files[i].file);
				update(i, { status: 'done', movie: d.movie });
			} catch (err) {
				update(i, { status: 'error', error: err.fields?.torrent || err.code });
				if (err.code === 'too_many_requests') {
					// stop here: the next ones would fail the same way
					for (let j = i + 1; j < files.length; j++) if (files[j].status === 'ready') update(j, { status: 'error', error: 'too_many_requests' });
					break;
				}
			}
		}
		setBusy(false);
		setFinished(true);
	};

	const switchMode = (m) => {
		setMode(m);
		setError(null);
	};

	const added = files.filter((f) => f.status === 'done').length;

	return (
		<div className="modal" role="dialog" aria-modal="true" onClick={busy ? undefined : onClose}>
			<form className="modal__box glass" onSubmit={submit} onClick={(e) => e.stopPropagation()} noValidate>
				<div className="row between">
					<h2 className="row gap"><IconMagnet /> {t('library.magnetTitle')}</h2>
					<button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label={t('common.close')}><IconClose /></button>
				</div>
				<p className="muted">{t('library.magnetText')}</p>
				<div className="seg" role="tablist">
					<button type="button" role="tab" aria-selected={mode === 'magnet'} className={mode === 'magnet' ? 'active' : ''} onClick={() => switchMode('magnet')} disabled={busy}>{t('library.modeMagnet')}</button>
					<button type="button" role="tab" aria-selected={mode === 'torrent'} className={mode === 'torrent' ? 'active' : ''} onClick={() => switchMode('torrent')} disabled={busy}>{t('library.modeTorrent')}</button>
				</div>
				<div className={`field${error ? ' field--error' : ''}`}>
					{mode === 'magnet' ? (
						<textarea rows={3} value={magnet} maxLength={4096} placeholder={t('library.magnetPlaceholder')} aria-label="magnet"
							className="mono" onChange={(e) => { setMagnet(e.target.value); setError(null); }} autoFocus />
					) : (
						<>
							<input type="file" multiple accept=".torrent,application/x-bittorrent" onChange={onFiles} disabled={busy} aria-label={t('library.modeTorrent')} />
							<p className="field__hint">{t('library.torrentHint')}</p>
						</>
					)}
					{error && <p className="field__error">{msg(error)}</p>}
				</div>

				{mode === 'torrent' && multi && (
					<ul className="uploads" aria-live="polite">
						{files.map((f, i) => (
							<li key={`${f.file.name}-${i}`} className={`uploads__item uploads__item--${f.status}`}>
								<span className="uploads__name" title={f.file.name}>
									{f.status === 'done' ? <Link to={`/movies/${f.movie.id}`} onClick={onClose}>{f.movie.title || f.file.name}</Link> : f.file.name}
								</span>
								<span className="uploads__state">
									{f.status === 'ready' && t('library.upload.ready')}
									{f.status === 'sending' && t('library.upload.sending')}
									{f.status === 'done' && t('library.upload.done')}
									{(f.status === 'invalid' || f.status === 'error') && msg(f.error)}
								</span>
							</li>
						))}
					</ul>
				)}

				{!(mode === 'torrent' && multi) && (
					<div className="field">
						<input value={title} maxLength={200} placeholder={t('library.magnetName')} aria-label={t('library.magnetName')} onChange={(e) => setTitle(e.target.value)} />
					</div>
				)}

				{finished ? (
					<>
						<p className="small">{t('library.upload.summary', { ok: added, total: files.length })}</p>
						{added > 0 && (
							<button type="button" className="btn btn--primary btn--block" onClick={() => { onClose(); navigate('/search?source=community'); }}>
								{t('library.upload.see')}
							</button>
						)}
						<button type="button" className="btn btn--block" onClick={onClose}>{t('common.close')}</button>
					</>
				) : (
					<button type="submit" className="btn btn--primary btn--block" disabled={busy || (mode === 'torrent' && multi && !ready.length)}>
						{mode === 'torrent' && multi ? t('library.upload.addAll', { n: ready.length }) : t('library.magnetSubmit')}
					</button>
				)}
			</form>
		</div>
	);
}
