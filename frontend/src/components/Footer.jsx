import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';
import { FlameLogo } from './Fire.jsx';

export default function Footer() {
	const { t } = useI18n();
	return (
		<footer className="footer">
			<div className="footer__brand">
				<FlameLogo size={20} />
				<span className="mono-label">Hypertube</span>
				<span className="footer__muted">{t('footer.made')}</span>
			</div>
			<div className="footer__meta">
				<span>{t('footer.sources')}</span>
				<span>{t('footer.tmdb')}</span>
				<span><Link to="/api-docs">{t('nav.api')}</Link> · © {new Date().getFullYear()} Hypertube</span>
			</div>
		</footer>
	);
}
