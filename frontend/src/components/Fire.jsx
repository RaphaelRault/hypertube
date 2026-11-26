import { useId, useMemo } from 'react';

const REEL_HOLES = [0, 72, 144, 216, 288].map((a) => {
	const rad = ((a - 90) * Math.PI) / 180;
	return { cx: (14 + 6.3 * Math.cos(rad)).toFixed(2), cy: (14 + 6.3 * Math.sin(rad)).toFixed(2) };
});

/** Film reel logo mark (retro theme). */
export function ReelLogo({ size = 28, className = '' }) {
	return (
		<svg className={`reel-logo ${className}`} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
			<path d="M14 25.6H30" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" fill="none" />
			<g className="reel-logo__wheel">
				<circle cx="14" cy="14" r="11.6" fill="none" stroke="currentColor" strokeWidth="2.2" />
				<circle cx="14" cy="14" r="1.9" fill="currentColor" />
				{REEL_HOLES.map((h) => <circle key={h.cx + h.cy} cx={h.cx} cy={h.cy} r="2.7" fill="none" stroke="currentColor" strokeWidth="1.7" />)}
			</g>
		</svg>
	);
}

/** Brand mark: a flame, or a film reel in retro mode. */
export function FlameLogo({ size = 28 }) {
	return (
		<>
			<FlameSvg size={size} />
			<ReelLogo size={size} className="only-retro" />
		</>
	);
}

function FlameSvg({ size }) {
	const id = useId().replace(/:/g, '');
	return (
		<svg className="flame-logo only-inferno" viewBox="0 0 24 32" width={size * 0.75} height={size} aria-hidden="true">
			<defs>
				<linearGradient id={`fl-${id}`} x1="0" y1="1" x2="0" y2="0">
					<stop offset="0" stopColor="#ff2d00" />
					<stop offset="0.55" stopColor="#ff8a00" />
					<stop offset="1" stopColor="#ffd84a" />
				</linearGradient>
			</defs>
			<path d="M12 1c1 6 7.5 9 7.5 17.5a7.5 7.5 0 0 1-15 0c0-4.2 2-6.5 3.2-8.6.4 3.1 2 4.4 3.2 4.6C9.6 9.3 12 5.6 12 1z" fill={`url(#fl-${id})`} />
			<path d="M12.2 15.5c.6 3 4.1 4.4 4.1 8.2a4.3 4.3 0 0 1-8.6 0c0-2.1 1-3.4 2-4.3.1 1.6 1 2.3 1.6 2.4-.5-2.2.1-4.4.9-6.3z" fill="#fff1c2" opacity="0.92" />
		</svg>
	);
}

// deterministic pseudo-random numbers (same flames on every render)
function rand(seed) {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
}

/** Row of organic flame tongues (S-shaped curves, slightly leaning, overlapping). */
function flamePath(width, height, tongues, seed, minH, maxH) {
	const r = rand(seed);
	const step = width / tongues;
	const base = height * 0.94;
	let d = `M0 ${height} L0 ${base}`;
	for (let i = 0; i < tongues; i++) {
		const x0 = i * step - step * 0.15;
		const w = step * 1.3;
		const peak = height * (1 - (minH + r() * (maxH - minH)));
		const lean = (r() - 0.5) * w * 0.5;
		const tip = x0 + w * 0.5 + lean;
		d += ` C${x0 + w * 0.12} ${base - (base - peak) * 0.45} ${tip - w * 0.38} ${peak + (base - peak) * 0.35} ${tip} ${peak}`;
		d += ` C${tip + w * 0.12} ${peak + (base - peak) * 0.4} ${x0 + w * 0.92} ${base - (base - peak) * 0.4} ${x0 + w} ${base}`;
	}
	return `${d} L${width} ${base} L${width} ${height} Z`;
}

/** Strip of animated flames (decorative). */
export function Flames({ className = '' }) {
	const id = useId().replace(/:/g, '');
	const layers = useMemo(() => [
		{ d: flamePath(1200, 160, 11, 7, 0.55, 0.95), cls: 'flames__l1', fill: `url(#fa-${id})` },
		{ d: flamePath(1200, 160, 15, 42, 0.4, 0.75), cls: 'flames__l2', fill: `url(#fb-${id})` },
		{ d: flamePath(1200, 160, 21, 1337, 0.2, 0.5), cls: 'flames__l3', fill: `url(#fc-${id})` },
	], [id]);
	return (
		<svg className={`flames ${className}`} viewBox="0 0 1200 160" preserveAspectRatio="none" aria-hidden="true">
			<defs>
				<linearGradient id={`fa-${id}`} x1="0" y1="1" x2="0" y2="0">
					<stop offset="0" stopColor="#c21800" />
					<stop offset="0.6" stopColor="#ff3d00" stopOpacity="0.75" />
					<stop offset="1" stopColor="#ff6a00" stopOpacity="0" />
				</linearGradient>
				<linearGradient id={`fb-${id}`} x1="0" y1="1" x2="0" y2="0">
					<stop offset="0" stopColor="#ff6a00" />
					<stop offset="0.65" stopColor="#ff9500" stopOpacity="0.7" />
					<stop offset="1" stopColor="#ffb300" stopOpacity="0" />
				</linearGradient>
				<linearGradient id={`fc-${id}`} x1="0" y1="1" x2="0" y2="0">
					<stop offset="0" stopColor="#ffd34d" />
					<stop offset="0.6" stopColor="#ffe9a3" stopOpacity="0.65" />
					<stop offset="1" stopColor="#fff6d6" stopOpacity="0" />
				</linearGradient>
			</defs>
			{layers.map((l) => <path key={l.cls} className={l.cls} d={l.d} fill={l.fill} />)}
		</svg>
	);
}

/** Glowing embers rising in the background (decorative, pure CSS animation). */
export function Embers({ count = 26, className = '' }) {
	const embers = useMemo(() => {
		const r = rand(2024);
		return Array.from({ length: count }, (_, i) => ({
			key: i,
			style: {
				'--x': `${(r() * 100).toFixed(2)}%`,
				'--size': `${(2 + r() * 4).toFixed(1)}px`,
				'--dur': `${(9 + r() * 12).toFixed(1)}s`,
				'--delay': `${(-r() * 20).toFixed(1)}s`,
				'--sway': `${(r() * 80 - 40).toFixed(0)}px`,
			},
		}));
	}, [count]);
	return (
		<div className={`embers ${className}`} aria-hidden="true">
			{embers.map((e) => <span key={e.key} style={e.style} />)}
		</div>
	);
}
