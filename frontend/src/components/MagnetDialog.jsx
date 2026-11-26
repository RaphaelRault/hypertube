import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useI18n, errorText, fieldText } from '../i18n/index.jsx';
import { MAGNET_RE } from '../validation.js';
import { IconClose, IconMagnet } from './Icons.jsx';

const MAX_TORRENT = 2 * 1024 * 1024;

/** Adds a legal torrent to the library, from a magnet link or an uploaded .torrent file. */
export default function MagnetDialog({ onClose }) {
	const { t } = useI18n();
	const navigate = useNavigate();
	const [mode, setMode] = useState('magnet'); // magnet | torrent
	const [magnet, setMagnet] = useState('');
	const [file, setFile] = useState(null);
	const [title, setTitle] = useState('');
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);

	const onFile = (e) => {
		const f = e.target.files?.[0] || null;
		setError(null);
		if (f && !/\.torrent$/i.test(f.name)) {
			e.target.value = '';
			setFile(null);
			return setError('torrent.invalid');
		}
		if (f && f.size > MAX_TORRENT) {
			e.target.value = '';
			setFile(null);
			return setError('torrent.too_large');
		}
		setFile(f);
	};

	const submit = async (e) => {
		e.preventDefault();
		let request;
		if (mode === 'magnet') {
			if (!MAGNET_RE.test(magnet.trim())) return setError('magnet.invalid');
			request = () => api.post('/web/movies', { magnet: magnet.trim(), title: title.trim() || undefined });
		} else {
			if (!file) return setError('torrent.missing');
			const fd = new FormData();
			fd.append('torrent', file);
			if (title.trim()) fd.append('title', title.trim());
			request = () => api.post('/web/movies/torrent', fd);
		}
		setBusy(true);
		try {
			const d = await request();
			navigate(`/movies/${d.movie.id}`);
		} catch (err) {
			setError(err.fields?.magnet || err.fields?.torrent || err.code);
			setBusy(false);
		}
	};

	const switchMode = (m) => {
		setMode(m);
		setError(null);
	};

	return (
		<div className="modal" role="dialog" aria-modal="true" onClick={onClose}>
			<form className="modal__box glass" onSubmit={submit} onClick={(e) => e.stopPropagation()} noValidate>
				<div className="row between">
					<h2 className="row gap"><IconMagnet /> {t('library.magnetTitle')}</h2>
					<button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}><IconClose /></button>
				</div>
				<p className="muted">{t('library.magnetText')}</p>
				<div className="seg" role="tablist">
					<button type="button" role="tab" aria-selected={mode === 'magnet'} className={mode === 'magnet' ? 'active' : ''} onClick={() => switchMode('magnet')}>{t('library.modeMagnet')}</button>
					<button type="button" role="tab" aria-selected={mode === 'torrent'} className={mode === 'torrent' ? 'active' : ''} onClick={() => switchMode('torrent')}>{t('library.modeTorrent')}</button>
				</div>
				<div className={`field${error ? ' field--error' : ''}`}>
					{mode === 'magnet' ? (
						<textarea rows={3} value={magnet} maxLength={4096} placeholder={t('library.magnetPlaceholder')} aria-label="magnet"
							className="mono" onChange={(e) => { setMagnet(e.target.value); setError(null); }} autoFocus />
					) : (
						<>
							<input type="file" accept=".torrent,application/x-bittorrent" onChange={onFile} aria-label={t('library.modeTorrent')} />
							<p className="field__hint">{t('library.torrentHint')}</p>
						</>
					)}
					{error && <p className="field__error">{error.includes('.') ? fieldText(t, error) : errorText(t, { code: error })}</p>}
				</div>
				<div className="field">
					<input value={title} maxLength={200} placeholder={t('library.magnetName')} aria-label={t('library.magnetName')} onChange={(e) => setTitle(e.target.value)} />
				</div>
				<button type="submit" className="btn btn--primary btn--block" disabled={busy}>{t('library.magnetSubmit')}</button>
			</form>
		</div>
	);
}
