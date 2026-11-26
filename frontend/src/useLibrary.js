import { useCallback, useEffect, useRef, useState } from 'react';
import { api, qs } from './api.js';

/**
 * Paginated library (search or popular films) loaded page after page while scrolling:
 * the sentinel element triggers the next page when it becomes visible (no "next page" link).
 */
export function useLibrary(filters) {
	const key = JSON.stringify(filters);
	const [items, setItems] = useState([]);
	const [page, setPage] = useState(0);
	const [hasMore, setHasMore] = useState(true);
	const [total, setTotal] = useState(null);
	const [genres, setGenres] = useState([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(null);
	const reqId = useRef(0);
	const loadingRef = useRef(false);
	const sentinel = useRef(null);

	const load = useCallback(async (nextPage, reset) => {
		const id = ++reqId.current;
		loadingRef.current = true;
		setLoading(true);
		setError(null);
		try {
			const d = await api.get(`/web/library${qs({ ...JSON.parse(key), page: nextPage })}`);
			if (id !== reqId.current) return;
			setItems((prev) => {
				const base = reset ? [] : prev;
				const seen = new Set(base.map((m) => m.id));
				return [...base, ...d.items.filter((m) => !seen.has(m.id))];
			});
			setPage(nextPage);
			setHasMore(d.hasMore);
			setTotal(d.total);
			setGenres(d.genres);
		} catch (err) {
			if (id === reqId.current) {
				setError(err);
				setHasMore(false);
			}
		} finally {
			if (id === reqId.current) {
				loadingRef.current = false;
				setLoading(false);
			}
		}
	}, [key]);

	useEffect(() => {
		setItems([]);
		setHasMore(true);
		setTotal(null);
		load(1, true);
	}, [load]);

	useEffect(() => {
		const el = sentinel.current;
		if (!el) return undefined;
		const obs = new IntersectionObserver((entries) => {
			if (entries[0].isIntersecting && hasMore && !loadingRef.current && page > 0) load(page + 1, false);
		}, { rootMargin: '600px' });
		obs.observe(el);
		return () => obs.disconnect();
	}, [hasMore, page, load]);

	return { items, total, genres, hasMore, loading, error, sentinel };
}
