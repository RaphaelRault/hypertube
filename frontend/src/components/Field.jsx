import { useId } from 'react';
import { useI18n, fieldText } from '../i18n/index.jsx';

/** Labelled input with an error message (error = field error code). */
export default function Field({ label, error, hint, as = 'input', children, ...props }) {
	const id = useId();
	const { t } = useI18n();
	const Tag = as;
	return (
		<div className={`field${error ? ' field--error' : ''}`}>
			<label htmlFor={id}>{label}</label>
			{children || <Tag id={id} aria-invalid={!!error} {...props} />}
			{error ? <p className="field__error">{fieldText(t, error)}</p> : hint ? <p className="field__hint">{hint}</p> : null}
		</div>
	);
}
