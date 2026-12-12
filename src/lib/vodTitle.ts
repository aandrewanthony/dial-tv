/**
 * Movie / show names as IPTV playlists write them ("Cek Khodam (2026) 1080p WEBRip-WORLD [1080p] [WEB]",
 * "Lyst (2017) 5 1-WORLD [WEB]", "EN| The Thing 1982 BluRay") → a clean display title + year, and
 * a normalized key for matching against metadata sources. Pure (no imports): unit-testable in Node.
 */

/** Release / encode tags that never belong to a title. */
const JUNK = new RegExp(
  '\\b(?:4k|uhd|fhd|hd|sd|hq|1080[pi]?|720p|480p|576p|2160p|hevc|avc|h\\.?26[45]|x26[45]|10.?bit|hdr(?:10)?(?:\\+)?|dv|' +
  'web(?:-?dl|-?rip)?|webrip|blu-?ray|brrip|bdrip|dvdrip|dvdscr|hdtv|hdrip|hdcam|cam|ts|tc|remux|proper|repack|extended|' +
  'unrated|remastered|imax|aac\\d?|ac3|eac3|ddp?\\d?|atmos|dts(?:-hd)?|truehd|5[ .]1|7[ .]1|2[ .]0|multi(?:-?sub)?|subbed|dubbed|' +
  'vostfr|vose|dual(?:[ .-]?audio)?|nf|amzn|dsnp|hmax|atvp|pcok|hulu|yts|yify|rarbg|megusta|world|jebaited|internal|limited)\\b',
  'gi',
);
const LANG_PREFIX = /^\s*(?:\[[^\]]{1,12}\]|\|[A-Z]{2,4}\|?|[A-Z]{2,4}(?:-[A-Z]{2})?\s*[:|]|[A-Z]{2,3}\s+-\s+)\s*/;

export interface VodName {
  title: string;
  year?: number;
}

const tidy = (s: string) =>
  // Scene names ("The.Thing.1982") use dots / underscores as spaces; normal titles keep "Dr." and "...".
  (/\s/.test(s.trim()) ? s.replace(/_/g, ' ') : s.replace(/[._]/g, ' '))
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s:|\-–]+|[\s:|\-–,]+$/g, '')
    .trim();

/** Clean display title and year from a raw playlist name. */
export function parseVodName(raw: string): VodName {
  let s = (raw || '').replace(LANG_PREFIX, '').replace(/\.(mp4|mkv|avi|mov|m4v|ts)$/i, '');
  const thisYear = new Date().getFullYear() + 2;
  const okYear = (y: number) => y >= 1900 && y <= thisYear;
  // 1) "Title (2019) junk", "Title [2019] junk": the first bracketed year ends the title.
  const br = /^(.+?)\s*[([]((?:19|20)\d{2})[)\]]/.exec(s);
  if (br && br[1].trim() && okYear(+br[2])) return { title: tidy(br[1]), year: +br[2] };
  // 2) Strip bracket groups and release tags, then a trailing bare year ("The Thing 1982").
  s = s.replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(/-[A-Za-z0-9]+$/, (m) => (JUNK.test(m.slice(1)) ? ' ' : m));
  JUNK.lastIndex = 0;
  // Cut at the first junk token (release info follows the title).
  const firstJunk = s.search(JUNK);
  JUNK.lastIndex = 0;
  if (firstJunk > 2) s = s.slice(0, firstJunk);
  s = s.replace(/\(\s*\)/g, ' ');
  const tail = /^(.+?)[\s.(-]+((?:19|20)\d{2})\)?[\s.-]*$/.exec(s);
  if (tail && tail[1].trim().length > 1 && okYear(+tail[2])) return { title: tidy(tail[1]), year: +tail[2] };
  return { title: tidy(s) || (raw || '').trim() };
}

const ARTICLES = /^(?:the|a|an|le|la|les|el|los|las|der|die|das|il)\s+/;

/** Normalized key for matching: lowercase, accents removed, "&" → "and", punctuation dropped. */
export function matchKey(title: string, dropArticle = false): string {
  let s = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (dropArticle) s = s.replace(ARTICLES, '');
  return s;
}

/** True when two titles are the same film/show (exact key, or one is the other plus a subtitle). */
export function titlesMatch(a: string, b: string): boolean {
  const x = matchKey(a, true);
  const y = matchKey(b, true);
  if (!x || !y) return false;
  if (x === y) return true;
  // "Mission Impossible" vs "Mission Impossible Dead Reckoning Part One" — only when the short one is substantial.
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 8 && long.startsWith(short + ' ') && long.length - short.length <= 40;
}
