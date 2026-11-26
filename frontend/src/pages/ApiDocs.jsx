import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import Spinner from '../components/Spinner.jsx';

const METHODS = ['get', 'post', 'patch', 'put', 'delete'];

export default function ApiDocs() {
	const { t } = useI18n();
	const [spec, setSpec] = useState(null);

	useEffect(() => {
		fetch('/api/openapi.json').then((r) => r.json()).then(setSpec).catch(() => setSpec(false));
	}, []);

	const origin = window.location.origin;
	return (
		<div className="container section api-docs">
			<h1>{t('api.title')}</h1>
			<p className="muted">{t('api.intro')}</p>

			<h2>{t('api.auth')}</h2>
			<pre className="codeblock">{`# 1. ${t('profile.createClient')} (${t('nav.profile')} > ${t('profile.api')})
# 2. client credentials -> access token
curl -X POST ${origin}/api/oauth/token \\
  -H "Content-Type: application/json" \\
  -d '{"grant_type":"client_credentials","client_id":"<id>","client_secret":"<secret>"}'
# -> {"access_token":"…","token_type":"Bearer","expires_in":3600}

# 3. call the API
curl ${origin}/api/users -H "Authorization: Bearer <access_token>"`}</pre>

			<h2>{t('api.endpoints')}</h2>
			{spec === null ? <Spinner /> : spec === false ? null : (
				<ul className="endpoints">
					{Object.entries(spec.paths).flatMap(([path, ops]) => METHODS.filter((m) => ops[m]).map((m) => (
						<li key={`${m}${path}`}>
							<span className={`method method--${m}`}>{m.toUpperCase()}</span>
							<code>/api{path}</code>
							<span className="grow">{ops[m].summary}</span>
							<span className={`pill${ops[m].security ? '' : ' pill--ok'}`}>{ops[m].security ? t('api.protected') : t('api.public')}</span>
						</li>
					)))}
				</ul>
			)}
			<p><a href="/api/openapi.json" target="_blank" rel="noopener noreferrer">{t('api.spec')}</a></p>
		</div>
	);
}
