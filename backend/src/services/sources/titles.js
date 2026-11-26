// Extracts a clean movie title and year from messy source titles / release names:
//   "TPB.AFK.2013.720p.h264-SimonKlose"           -> { title: "TPB AFK", year: 2013 }
//   "Wings (1927) - Fedi.Video Edition with ..."  -> { title: "Wings", year: 1927 }
//   "Metropolis Film completo HD 1927 - sub ita"  -> { title: "Metropolis", year: 1927 }

const JUNK = /\b(1080p|720p|480p|360p|2160p|4k|uhd|hd|sd|x264|x265|h264|h265|hevc|xvid|divx|bluray|brrip|bdrip|webrip|web-dl|dvdrip|hdtv|aac|ac3|full movie|film completo|pelicula completa|film complet|complete film|sub ita|vostfr|subtitled|subtitles|colorized|remastered|restored|public domain|silent film|feature film)\b/gi;

const YEAR = /\b(18[89]\d|19\d\d|20[0-3]\d)\b/;

export function parseTitle(raw) {
	let t = String(raw || '').trim();
	if (!t.includes(' ')) t = t.replace(/[._]+/g, ' ');
	t = t.replace(/_/g, ' ');
	let year = null;
	const inParens = /[([]\s*(18[89]\d|19\d\d|20[0-3]\d)\s*[)\]]/.exec(t);
	const anywhere = YEAR.exec(t);
	if (inParens) year = Number(inParens[1]);
	else if (anywhere && anywhere.index > 0) year = Number(anywhere[1]);

	// Release names: everything after the year is noise ("Title 2013 720p ...")
	if (!inParens && anywhere && anywhere.index > 0) t = t.slice(0, anywhere.index);
	t = t.split(/\s[-|–—:]\s/)[0];
	t = t.replace(/\(.*?\)|\[.*?\]|\{.*?\}/g, ' ');
	t = t.replace(JUNK, ' ');
	t = t.replace(YEAR, ' ');
	t = t.replace(/[-_.|]+$/g, ' ').replace(/\s+/g, ' ').trim();
	if (!t) t = String(raw || '').trim();
	return { title: t, year };
}
