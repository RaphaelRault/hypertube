// Inline SVG icons (no external requests).
const base = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };

export const IconPlay = (p) => <svg {...base} {...p}><path d="M6 4l14 8-14 8z" fill="currentColor" /></svg>;
export const IconPause = (p) => <svg {...base} {...p}><rect x="6" y="4" width="4" height="16" fill="currentColor" /><rect x="14" y="4" width="4" height="16" fill="currentColor" /></svg>;
export const IconVolume = (p) => <svg {...base} {...p}><path d="M11 5L6 9H2v6h4l5 4z" fill="currentColor" /><path d="M15.5 8.5a5 5 0 010 7M19 5a10 10 0 010 14" /></svg>;
export const IconMute = (p) => <svg {...base} {...p}><path d="M11 5L6 9H2v6h4l5 4z" fill="currentColor" /><path d="M23 9l-6 6M17 9l6 6" /></svg>;
export const IconFullscreen = (p) => <svg {...base} {...p}><path d="M8 3H5a2 2 0 00-2 2v3M21 8V5a2 2 0 00-2-2h-3M3 16v3a2 2 0 002 2h3M16 21h3a2 2 0 002-2v-3" /></svg>;
export const IconExitFullscreen = (p) => <svg {...base} {...p}><path d="M8 3v3a2 2 0 01-2 2H3M21 8h-3a2 2 0 01-2-2V3M3 16h3a2 2 0 012 2v3M16 21v-3a2 2 0 012-2h3" /></svg>;
export const IconSubtitles = (p) => <svg {...base} {...p}><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M7 15h4M14 15h3M7 11h2M12 11h5" /></svg>;
export const IconSettings = (p) => <svg {...base} {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" /></svg>;
export const IconSearch = (p) => <svg {...base} {...p}><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></svg>;
export const IconLogout = (p) => <svg {...base} {...p}><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" /></svg>;
export const IconMenu = (p) => <svg {...base} {...p}><path d="M3 6h18M3 12h18M3 18h18" /></svg>;
export const IconClose = (p) => <svg {...base} {...p}><path d="M18 6L6 18M6 6l12 12" /></svg>;
export const IconStar = (p) => <svg {...base} {...p}><path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" fill="currentColor" stroke="none" /></svg>;
export const IconEye = (p) => <svg {...base} {...p}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z" /><circle cx="12" cy="12" r="3" /></svg>;
export const IconFilter = (p) => <svg {...base} {...p}><path d="M22 3H2l8 9.5V19l4 2v-8.5z" /></svg>;
export const IconMagnet = (p) => <svg {...base} {...p}><path d="M6 3v8a6 6 0 0012 0V3h-4v8a2 2 0 01-4 0V3zM6 7h4M14 7h4" /></svg>;
export const IconBack = (p) => <svg {...base} {...p}><path d="M19 12H5M12 19l-7-7 7-7" /></svg>;
export const IconGlobe = (p) => <svg {...base} {...p}><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20" /></svg>;
export const IconDownload = (p) => <svg {...base} {...p}><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>;
export const IconReel = (p) => <svg {...base} {...p}><circle cx="11" cy="11" r="8.5" /><circle cx="11" cy="11" r="1.2" /><circle cx="11" cy="6.3" r="1.8" /><circle cx="15.5" cy="12.5" r="1.8" /><circle cx="6.5" cy="12.5" r="1.8" /><path d="M11 19.5h10" /></svg>;
// flame in the default theme, film reel in retro mode (switched by CSS)
export const IconFlame = ({ className = '', ...p }) => (
	<>
		<svg {...base} {...p} className={`${className} only-inferno`}><path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 1.5-4.7 2.5-6.2.3 2.3 1.5 3.3 2.4 3.4C10.3 7.5 12 5 12 2z" /></svg>
		<IconReel {...p} className={`${className} only-retro`} />
	</>
);
export const IconExplore = (p) => <svg {...base} {...p}><circle cx="10.5" cy="10.5" r="6.5" /><path d="M21 21l-5.6-5.6M8 10.5h5M10.5 8v5" /></svg>;
export const IconBolt = (p) => <svg {...base} {...p}><path d="M13 2L4 14h7l-1 8 9-12h-7z" /></svg>;
export const IconHistory = (p) => <svg {...base} {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>;
export const IconUsers = (p) => <svg {...base} {...p}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></svg>;
export const IconCode = (p) => <svg {...base} {...p}><path d="M8 6l-6 6 6 6M16 6l6 6-6 6M14 4l-4 16" /></svg>;
export const IconPeers = (p) => <svg {...base} {...p}><circle cx="12" cy="5" r="2.5" /><circle cx="5" cy="17" r="2.5" /><circle cx="19" cy="17" r="2.5" /><path d="M10.8 7.2L6.3 14.8M13.2 7.2l4.5 7.6M7.5 17h9" /></svg>;
export const IconDisk = (p) => <svg {...base} {...p}><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></svg>;
export const IconShield = (p) => <svg {...base} {...p}><path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z" /><path d="M9 12l2 2 4-4" /></svg>;
export const IconChevron = (p) => <svg {...base} {...p}><path d="M9 6l6 6-6 6" /></svg>;
export const IconFilm = (p) => <svg {...base} {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M7 3v18M17 3v18M3 7.5h4M3 12h4M3 16.5h4M17 7.5h4M17 12h4M17 16.5h4" /></svg>;
export const IconTrophy = (p) => <svg {...base} {...p}><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" /></svg>;
export const IconCheck = (p) => <svg {...base} {...p}><path d="M20 6L9 17l-5-5" /></svg>;
