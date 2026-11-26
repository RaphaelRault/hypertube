import { useEffect, useState } from 'react';
import { api } from './api.js';

/** Polls a web API endpoint while the tab is visible. */
export function usePoll(url, intervalMs, enabled = true) {
	const [data, setData] = useState(null);
	useEffect(() => {
		if (!enabled) return undefined;
		let alive = true;
		let timer;
		const tick = async () => {
			if (document.visibilityState === 'visible') {
				try {
					const d = await api.get(url);
					if (alive) setData(d);
				} catch { /* keep the last value */ }
			}
			if (alive) timer = setTimeout(tick, intervalMs);
		};
		tick();
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	}, [url, intervalMs, enabled]);
	return data;
}

export function formatBytes(n) {
	if (!n) return '0 B';
	const u = ['B', 'KB', 'MB', 'GB', 'TB'];
	const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
	return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function formatDuration(seconds) {
	const s = Math.max(0, Math.round(seconds || 0));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	return h ? `${h}h ${String(m).padStart(2, '0')}min` : `${m}min`;
}
