export default function Spinner({ page = false, small = false }) {
	const s = <span className={`spinner${small ? ' spinner--small' : ''}`} role="status" aria-label="loading" />;
	return page ? <div className="spinner-page">{s}</div> : s;
}
