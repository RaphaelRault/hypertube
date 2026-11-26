import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useI18n, errorText, fieldText } from '../i18n/index.jsx';
import { MAGNET_RE } from '../validation.js';
import { IconClose, IconMagnet } from './Icons.jsx';

export default function MagnetDialog({ onClose }) {
	const { t } = useI18n();
	const navigate = useNavigate();
	const [magnet, setMagnet] = useState('');
	const [title, setTitle] = useState('');
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);

	const submit = async (e) => {
		e.preventDefault();
		if (!MAGNET_RE.test(magnet.trim())) return setError('magnet.invalid');
		setBusy(true);
		try {
			const d = await api.post('/web/movies', { magnet: magnet.trim(), title: title.trim() || undefined });
			navigate(`/movies/${d.movie.id}`);
		} catch (err) {
			setError(err.fields?.magnet || err.code);
			setBusy(false);
		}
	};

	return (
		<div className="modal" role="dialog" aria-modal="true" onClick={onClose}>
			<form className="modal__box glass" onSubmit={submit} onClick={(e) => e.stopPropagation()} noValidate>
				<div className="row between">
					<h2 className="row gap"><IconMagnet /> {t('library.magnetTitle')}</h2>
					<button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}><IconClose /></button>
				</div>
				<p className="muted">{t('library.magnetText')}</p>
				<div className={`field${error ? ' field--error' : ''}`}>
					<textarea rows={3} value={magnet} maxLength={4096} placeholder={t('library.magnetPlaceholder')} aria-label="magnet"
						className="mono" onChange={(e) => { setMagnet(e.target.value); setError(null); }} autoFocus />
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
