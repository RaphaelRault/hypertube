import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useI18n, errorText, fieldText } from '../i18n/index.jsx';
import Avatar from './Avatar.jsx';
import Spinner from './Spinner.jsx';

const MAX = 1000;

function CommentItem({ comment, onChange, onDelete }) {
	const { user } = useAuth();
	const { t, lang } = useI18n();
	const [editing, setEditing] = useState(false);
	const [text, setText] = useState(comment.content);
	const [error, setError] = useState(null);
	const mine = user?.id === comment.author.id;

	const save = async (e) => {
		e.preventDefault();
		const content = text.trim();
		if (!content) return setError('comment.empty');
		try {
			const data = await api.patch(`/web/comments/${comment.id}`, { content });
			onChange(data.comment);
			setEditing(false);
			setError(null);
		} catch (err) {
			setError(err.fields?.content || null);
		}
	};

	const remove = async () => {
		if (!window.confirm(t('comments.deleteConfirm'))) return;
		try {
			await api.del(`/web/comments/${comment.id}`);
			onDelete(comment.id);
		} catch { /* ignore */ }
	};

	return (
		<li className="comment">
			<Link to={`/users/${comment.author.id}`} aria-label={comment.author.username}><Avatar user={comment.author} size={40} /></Link>
			<div className="comment__body">
				<div className="comment__head">
					<Link to={`/users/${comment.author.id}`} className="comment__author">{comment.author.username}</Link>
					<time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleString(lang)}</time>
					{comment.updatedAt && <span className="muted small">({t('comments.edited')})</span>}
				</div>
				{editing ? (
					<form onSubmit={save} className="comment__edit">
						<textarea value={text} maxLength={MAX} rows={3} onChange={(e) => setText(e.target.value)} aria-label={t('comments.edit')} />
						{error && <p className="field__error">{fieldText(t, error)}</p>}
						<div className="row gap">
							<button type="submit" className="btn btn--primary btn--small">{t('comments.save')}</button>
							<button type="button" className="btn btn--ghost btn--small" onClick={() => { setEditing(false); setText(comment.content); }}>{t('comments.cancel')}</button>
						</div>
					</form>
				) : (
					<p className="comment__text">{comment.content}</p>
				)}
				{mine && !editing && (
					<div className="comment__actions">
						<button type="button" className="link-btn" onClick={() => setEditing(true)}>{t('comments.edit')}</button>
						<button type="button" className="link-btn link-btn--danger" onClick={remove}>{t('comments.delete')}</button>
					</div>
				)}
			</div>
		</li>
	);
}

export default function Comments({ movieId }) {
	const { user } = useAuth();
	const { t } = useI18n();
	const [comments, setComments] = useState(null);
	const [text, setText] = useState('');
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let alive = true;
		api.get(`/web/movies/${movieId}/comments`)
			.then((d) => alive && setComments(d.comments))
			.catch(() => alive && setComments([]));
		return () => {
			alive = false;
		};
	}, [movieId]);

	const submit = async (e) => {
		e.preventDefault();
		const content = text.trim();
		if (!content) return setError('comment.empty');
		if (content.length > MAX) return setError('comment.too_long');
		setBusy(true);
		try {
			const data = await api.post(`/web/movies/${movieId}/comments`, { content });
			setComments((c) => [data.comment, ...(c || [])]);
			setText('');
			setError(null);
		} catch (err) {
			setError(err.fields?.content || null);
			if (!err.fields) window.alert(errorText(t, err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<section className="section comments">
			<h2>{t('comments.title')} {comments && <span className="muted">({comments.length})</span>}</h2>
			<form className="comments__form" onSubmit={submit} noValidate>
				<Avatar user={user} size={40} />
				<div className="grow">
					<textarea
						value={text}
						onChange={(e) => { setText(e.target.value); setError(null); }}
						placeholder={t('comments.placeholder')}
						maxLength={MAX}
						rows={3}
						aria-label={t('comments.placeholder')}
						aria-invalid={!!error}
					/>
					<div className="row between">
						<span className={`small ${text.length > MAX - 50 ? 'warn' : 'muted'}`}>{text.length}/{MAX}</span>
						<button type="submit" className="btn btn--primary" disabled={busy || !text.trim()}>{t('comments.submit')}</button>
					</div>
					{error && <p className="field__error">{fieldText(t, error)}</p>}
				</div>
			</form>
			{comments === null ? <Spinner /> : comments.length === 0 ? (
				<p className="muted">{t('comments.empty')}</p>
			) : (
				<ul className="comments__list">
					{comments.map((c) => (
						<CommentItem
							key={c.id}
							comment={c}
							onChange={(nc) => setComments((list) => list.map((x) => (x.id === nc.id ? nc : x)))}
							onDelete={(id) => setComments((list) => list.filter((x) => x.id !== id))}
						/>
					))}
				</ul>
			)}
		</section>
	);
}
