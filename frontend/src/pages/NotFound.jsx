import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/index.jsx';

export default function NotFound() {
	const { t } = useI18n();
	return (
		<div className="container section notfound">
			<p className="notfound__code">404</p>
			<h1>{t('notFound.title')}</h1>
			<p className="muted">{t('notFound.text')}</p>
			<Link to="/" className="btn btn--primary">{t('notFound.home')}</Link>
		</div>
	);
}
