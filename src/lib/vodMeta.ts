/**
 * Movie & series details (genres, director, cast, plot, rating, runtime, artwork) for the playlist's
 * VOD library, which carries none of it. Looked up once per title from free sources and kept in
 * IndexedDB (database `dial-tv-meta`, one record per title):
 *
 *   Series  → TVmaze (keyless): genres, cast, network, summary, image, rating.
 *   Movies  → TMDB when the user saved an API key (full cast/crew/genres/plot/rating);
 *             otherwise Wikidata SPARQL (keyless, 25 titles per query: director, cast, genres,
 *             runtime) + the iTunes Search API (keyless: plot, artwork, director, genre, rating).
 *
 * Matching is by cleaned title + year (±1). Lookups run gently in the background — titles on
 * screen first, then the rest of the library in playlist order — with per-source pacing and
 * back-off. A failed request is retried later; "no match" is remembered (re-checked after 30 days).
 */
import { create } from 'zustand';
import { safeImageUrl } from './url';
import { getSecret } from './secrets';
import { matchKey, titlesMatch } from './vodTitle';

export interface VodMeta {
  /** 1 = at least one source matched. */
  ok: 0 | 1;
  /** Last lookup, epoch ms. */
  at: number;
  /** Sources tried: c = Cinemeta, t = TMDB, w = Wikidata, p = Wikipedia, i = iTunes, v = TVmaze. */
  tried: string;
  title?: string;
  year?: number;
  genres?: string[];
  directors?: string[];
  cast?: string[];
  plot?: string;
  /** Content rating (PG-13, TV-MA). */
  rated?: string;
  /** 0–10 audience score (TMDB / TVmaze). */
  score?: number;
  /** Minutes. */
  runtime?: number;
  poster?: string;
  backdrop?: string;
  network?: string;
  imdb?: string;
  /** English Wikipedia article (from Wikidata): its intro becomes the plot, its image the poster. */
  wp?: string;
  /**
   * How well known the title is: Wikidata = number of Wikipedia languages with an article on it;
   * TMDB = vote count / 50. ~20+ is a mainstream release (see isMainstream).
   */
  fame?: number;
  /** Original language ("English", "Spanish"…), from Wikidata / TVmaze / TMDB. */
  lang?: string;
}

/** Well-known, mainstream title (for Home, recommendations and the featured banner). */
export function isMainstream(m: VodMeta | undefined): boolean {
  if (!m?.ok) return false;
  if (m.fame != null) return m.fame >= 18;
  // In the iTunes store with artwork: a commercial release.
  if (m.tried.includes('i') && m.poster && !m.wp) return true;
  // Older lookups without a fame score: an English Wikipedia article with a director and a real cast.
  return !!m.wp && !!m.directors?.length && (m.cast?.length ?? 0) >= 4;
}

export interface MovieTarget { key: string; title: string; year?: number; /** IMDb id from the playlist (tvg-id), for exact matching. */ imdb?: string }
export interface ShowTarget { key: string; name: string }

export const movieMetaKey = (title: string, year?: number) => `m|${matchKey(title)}|${year ?? ''}`;
export const showMetaKey = (name: string) => `s|${matchKey(name)}`;

const RETRY_NO_MATCH = 30 * 86400e3;
const metas = new Map<string, VodMeta>();
export const getMeta = (key: string): VodMeta | undefined => metas.get(key);
/** IMDb ids of every looked-up title (for lib/imdb.ts ratings). */
export const allImdbIds = () => new Set([...metas.values()].map((m) => m.imdb).filter((x): x is string => !!x && /^tt\d+$/.test(x)));

export interface EnrichStatus {
  movies: { total: number; checked: number; matched: number };
  shows: { total: number; checked: number; matched: number };
  /** Movies source in use. */
  source: 'tmdb' | 'free';
  /** A source is paused after errors (e.g. offline). */
  paused?: string;
}

export const useVodMeta = create<{ version: number; loaded: boolean; status: EnrichStatus }>(() => ({
  version: 0,
  loaded: false,
  status: { movies: { total: 0, checked: 0, matched: 0 }, shows: { total: 0, checked: 0, matched: 0 }, source: 'free' },
}));

// ---------- genres ----------

const GENRE_RULES: [RegExp, string][] = [
  [/sci-?fi|science.?fiction/, 'Science Fiction'], [/fantasy/, 'Fantasy'], [/romantic comedy/, 'Romance'],
  [/comedy|comedies|mockumentary|stand-?up|sitcom/, 'Comedy'], [/drama/, 'Drama'], [/horror|slasher|zombie|splatter/, 'Horror'],
  [/thriller|suspense/, 'Thriller'], [/action|martial arts|disaster|superhero/, 'Action'], [/adventure/, 'Adventure'],
  [/anim|anime|cartoon/, 'Animation'], [/documentar|docuseries/, 'Documentary'], [/romance|romantic/, 'Romance'],
  [/crime|noir|gangster|heist|police|detective/, 'Crime'], [/mystery|whodunit/, 'Mystery'], [/\bwar\b|military/, 'War'],
  [/western/, 'Western'], [/musical/, 'Musical'], [/\bmusic|concert/, 'Music'], [/children|kids|family/, 'Family'],
  [/biograph|biopic/, 'Biography'], [/histor|period|epic/, 'History'], [/sport/, 'Sport'], [/christmas|holiday/, 'Holiday'],
  [/teen|coming.of.age/, 'Teen'], [/lgbt|queer|gay|lesbian/, 'LGBTQ+'], [/supernatural/, 'Supernatural'],
  [/espionage|\bspy/, 'Spy'], [/talk show|late.night/, 'Talk Show'], [/reality/, 'Reality'], [/game show|quiz/, 'Game Show'],
  [/\bnews\b/, 'News'], [/food|cooking/, 'Food'], [/travel/, 'Travel'], [/nature|wildlife/, 'Nature'],
  [/legal|courtroom/, 'Legal'], [/medical/, 'Medical'], [/erotic/, 'Erotic'],
];

/** Free-form genre labels (Wikidata "drama film", iTunes "Action & Adventure", TVmaze "Science-Fiction") → a small shared set. */
export function normGenres(labels: (string | undefined | null)[]): string[] {
  const out = new Set<string>();
  for (const raw of labels) {
    const l = (raw ?? '').toLowerCase();
    if (!l) continue;
    for (const [re, g] of GENRE_RULES) if (re.test(l)) out.add(g);
  }
  return [...out].slice(0, 5);
}

// ---------- parsers (pure) ----------

const decodeEntities = (s: string) => s
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
/** HTML summary → plain text (never rendered as HTML). */
export const plainText = (html?: string | null) => (html ? decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).replace(/[ \t]+/g, ' ').trim() : undefined);
const img = (u?: string | null) => safeImageUrl(u ?? undefined)?.replace(/^http:/, 'https:');
const uniq = (a: string[]) => [...new Set(a.map((x) => x.trim()).filter(Boolean))];
const yearOf = (d?: string | null) => (d && /^\d{4}/.test(d) ? +d.slice(0, 4) : undefined);
const yearOk = (want: number | undefined, got: number | undefined) => !want || !got || Math.abs(want - got) <= 1;

type J = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' ? v : undefined);
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const arr = (v: unknown) => (Array.isArray(v) ? (v as J[]) : []);

/** One name per network: HBO Max / Max originals count as HBO, and so on. */
export function normNetwork(n?: string): string | undefined {
  if (!n) return undefined;
  if (/^(hbo( max)?|max)$/i.test(n)) return 'HBO';
  if (/^(amazon( prime)?( video)?|prime video)$/i.test(n)) return 'Prime Video';
  if (/^(apple ?tv\+?|apple tv)$/i.test(n)) return 'Apple TV+';
  if (/^(paramount\+|paramount plus)$/i.test(n)) return 'Paramount+';
  if (/^(disney\+|disney plus)$/i.test(n)) return 'Disney+';
  if (/^peacock( premium)?$/i.test(n)) return 'Peacock';
  if (/^showtime$/i.test(n)) return 'Showtime';
  return n;
}

/** TVmaze singlesearch (embed=cast) → meta, or null when it is a different show. */
export function fromTvmaze(name: string, j: J | null, exact = false): Partial<VodMeta> | null {
  if (!j || !s(j.name) || (!exact && !titlesMatch(s(j.name)!, name))) return null;
  const type = s(j.type);
  const net = (j.network as J | null)?.name ?? (j.webChannel as J | null)?.name;
  const image = j.image as J | null;
  return {
    title: s(j.name),
    year: yearOf(s(j.premiered)),
    genres: normGenres([...arr(j.genres).map(String), type && type !== 'Scripted' ? type : undefined]),
    cast: uniq(arr((j._embedded as J | undefined)?.cast).map((c) => s((c.person as J | undefined)?.name) ?? '')).slice(0, 20),
    network: normNetwork(s(net)),
    plot: plainText(s(j.summary)),
    poster: img(s(image?.original) ?? s(image?.medium)),
    score: n((j.rating as J | null)?.average),
    // TVmaze "weight" (0–100) is its popularity rank: 60+ is a widely watched show.
    fame: n(j.weight) != null ? Math.round(n(j.weight)! / 3) : undefined,
    runtime: n(j.averageRuntime) ?? n(j.runtime),
    imdb: s((j.externals as J | null)?.imdb),
    lang: s(j.language),
  };
}

/** iTunes Search results → the matching feature film, if any. */
export function fromItunes(t: MovieTarget, j: J | null): Partial<VodMeta> | null {
  const hit = arr(j?.results).find((r) => r.kind === 'feature-movie' && titlesMatch(s(r.trackName) ?? '', t.title) && yearOk(t.year, yearOf(s(r.releaseDate))));
  if (!hit) return null;
  const art = s(hit.artworkUrl100);
  return {
    title: s(hit.trackName),
    year: yearOf(s(hit.releaseDate)),
    directors: uniq((s(hit.artistName) ?? '').split(/\s*(?:&|,| and )\s*/)).slice(0, 3),
    genres: normGenres([s(hit.primaryGenreName)]),
    plot: s(hit.longDescription) ?? s(hit.shortDescription),
    poster: img(art?.replace(/\/\d+x\d+bb\./, '/600x900bb.')),
    rated: s(hit.contentAdvisoryRating),
    runtime: n(hit.trackTimeMillis) ? Math.round(n(hit.trackTimeMillis)! / 60000) : undefined,
  };
}

// ---------- IndexedDB ----------

const DB = 'dial-tv-meta';
const STORE = 'meta';
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.objectStoreNames.contains(STORE) || r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    dbp.catch(() => (dbp = null));
  }
  return dbp;
}

let loadPromise: Promise<void> | null = null;
export function loadMeta(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      if (typeof indexedDB === 'undefined') return;
      const d = await db();
      await new Promise<void>((resolve) => {
        const t = d.transaction(STORE, 'readonly');
        const st = t.objectStore(STORE);
        const keys = st.getAllKeys();
        const vals = st.getAll();
        t.oncomplete = () => {
          keys.result.forEach((k, i) => { const v = vals.result[i] as VodMeta; if (v?.network) v.network = normNetwork(v.network); metas.set(String(k), v); });
          resolve();
        };
        t.onerror = t.onabort = () => resolve();
      });
    } catch {
      /* run without the cache */
    } finally {
      useVodMeta.setState((st) => ({ loaded: true, version: st.version + 1 }));
    }
  })();
  return loadPromise;
}

const dirty = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let bumpTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleFlush() {
  if (!flushTimer) flushTimer = setTimeout(flush, 2000);
  if (!bumpTimer) bumpTimer = setTimeout(() => { bumpTimer = null; refreshStatus(); useVodMeta.setState((st) => ({ version: st.version + 1 })); }, 2500);
}
async function flush() {
  flushTimer = null;
  if (!dirty.size || typeof indexedDB === 'undefined') return;
  const keys = [...dirty];
  dirty.clear();
  try {
    const d = await db();
    const t = d.transaction(STORE, 'readwrite');
    const st = t.objectStore(STORE);
    for (const k of keys) { const v = metas.get(k); if (v) st.put(v, k); }
  } catch {
    /* best effort: kept in memory for this run */
  }
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => void flush());

function save(key: string, src: string, found: Partial<VodMeta> | null, overwrite = false) {
  const prev = metas.get(key);
  const base: VodMeta = prev ?? { ok: 0, at: 0, tried: '' };
  const next: VodMeta = { ...base, at: Date.now(), tried: base.tried.includes(src) ? base.tried : base.tried + src };
  if (found) {
    next.ok = 1;
    for (const [k, v] of Object.entries(found) as [keyof VodMeta, unknown][]) {
      if (v == null || (Array.isArray(v) && !v.length) || v === '') continue;
      const cur = next[k];
      // Genres add up across sources; other fields: the better source (TMDB) overwrites, others fill gaps.
      if (k === 'genres' && Array.isArray(cur)) (next as unknown as J)[k] = uniq([...(overwrite ? (v as string[]) : cur), ...(overwrite ? cur : (v as string[]))]).slice(0, 5);
      else if (overwrite || cur == null || (Array.isArray(cur) && !cur.length)) (next as unknown as J)[k] = v;
    }
  }
  metas.set(key, next);
  dirty.add(key);
  scheduleFlush();
}

/** Needs a lookup from `src`: never tried by it, or nothing matched and it's been a while. */
function needs(key: string, src: string) {
  const m = metas.get(key);
  if (!m) return true;
  if (!m.tried.includes(src)) return true;
  // Films matched before the fame score existed: ask Wikidata once more (it also fills the score).
  // Matched before the fame / language fields existed: ask once more.
  if (src === 'w' && m.ok && !m.tried.includes('X')) return true;
  if (src === 'v' && m.ok && !m.tried.includes('U')) return true;
  // Shows matched by name before: ask TVmaze again by IMDb id once Cinemeta has found it.
  if (src === 'v' && m.imdb && !m.tried.includes('N') && showByKey.has(key)) return true;
  if (src === 't' && m.ok && m.fame == null && !m.tried.includes('T')) return true;
  return !m.ok && Date.now() - m.at > RETRY_NO_MATCH;
}

// ---------- targets + priority ----------

let movies: MovieTarget[] = [];
let shows: ShowTarget[] = [];
const movieByKey = new Map<string, MovieTarget>();
const showByKey = new Map<string, ShowTarget>();
let priority: string[] = [];
let tmdbKey: string | null = null;

/** The library to enrich (deduplicated by key; order = background order). */
export function setTargets(m: MovieTarget[], sh: ShowTarget[]) {
  movies = m;
  shows = sh;
  movieByKey.clear();
  for (const t of m) movieByKey.set(t.key, t);
  showByKey.clear();
  for (const t of sh) showByKey.set(t.key, t);
  cursors.clear();
  refreshStatus();
  start();
}

/** Titles on screen now: looked up before the rest. */
export function prioritize(keys: string[]) {
  priority = keys.slice(0, 120);
  wake();
}

function refreshStatus() {
  const count = (list: { key: string }[], srcs: string) => {
    let checked = 0;
    let matched = 0;
    for (const t of list) {
      const m = metas.get(t.key);
      if (!m) continue;
      if ([...srcs].some((c) => m.tried.includes(c))) checked++;
      if (m.ok) matched++;
    }
    return { total: list.length, checked, matched };
  };
  useVodMeta.setState((st) => ({
    status: {
      ...st.status,
      source: tmdbKey ? 'tmdb' : 'free',
      movies: count(movies, tmdbKey ? 'ct' : 'cwi'),
      shows: count(shows, 'cv'),
    },
  }));
}

const cursors = new Map<string, number>();
/** Next `max` keys that need `src`: on-screen ones first, then the library from a moving cursor. */
function pick(kind: 'm' | 's', src: string, max: number): string[] {
  const list = kind === 'm' ? movies : shows;
  const has = kind === 'm' ? movieByKey : showByKey;
  const out: string[] = [];
  for (const k of priority) if (out.length < max && has.has(k) && needs(k, src) && !out.includes(k)) out.push(k);
  let i = cursors.get(src) ?? 0;
  while (out.length < max && i < list.length) {
    const k = list[i].key;
    if (needs(k, src) && !out.includes(k)) out.push(k);
    i++;
  }
  cursors.set(src, i);
  return out;
}

/** Movie keys whose stored meta passes `ok` and that still need `src` (on screen first). */
function pickWhere(src: string, max: number, ok: (m: VodMeta | undefined) => boolean): string[] {
  const out: string[] = [];
  const consider = (k: string) => { if (out.length < max && movieByKey.has(k) && ok(metas.get(k)) && needs(k, src) && !out.includes(k)) out.push(k); };
  priority.forEach(consider);
  for (const t of movies) { if (out.length >= max) break; consider(t.key); }
  return out;
}

// ---------- fetching ----------

class HttpError extends Error { constructor(readonly status: number) { super(`HTTP ${status}`); } }
async function getJson(url: string, init?: RequestInit, timeoutMs = 25000): Promise<J | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new HttpError(r.status);
    return (await r.json()) as J;
  } finally {
    clearTimeout(t);
  }
}

async function lookupShow(t: ShowTarget) {
  // Exact by IMDb id (from Cinemeta) when known; otherwise TVmaze's name search.
  const tt = metas.get(t.key)?.imdb;
  let found: Partial<VodMeta> | null = null;
  if (tt) {
    const hit = await getJson(`https://api.tvmaze.com/lookup/shows?imdb=${tt}`).catch((e) => { if (e instanceof HttpError && e.status === 404) return null; throw e; });
    const id = (hit as J | null)?.id;
    if (id != null) found = fromTvmaze(t.name, await getJson(`https://api.tvmaze.com/shows/${id}?embed=cast`), true);
  }
  if (!found) found = fromTvmaze(t.name, await getJson(`https://api.tvmaze.com/singlesearch/shows?${new URLSearchParams({ q: t.name, embed: 'cast' })}`).catch((e) => { if (e instanceof HttpError && e.status === 404) return null; throw e; }));
  if (found && tt) {
    // A by-id match is right: replace what an earlier name match put there.
    const prev = metas.get(t.key);
    if (prev) { prev.network = undefined; }
  }
  save(t.key, 'v', found, !!(found && tt));
  const m0 = metas.get(t.key);
  if (m0 && tt && !m0.tried.includes('N')) m0.tried += 'N';
  const m = metas.get(t.key);
  if (m && !m.tried.includes('U')) m.tried += 'U'; // asked with popularity + language
}

// ---------- Cinemeta (Stremio's free catalog: IMDb ids, posters, backdrops, cast, director, plot) ----------
// Keyless and CORS-open. Exact by IMDb id (the playlist's tvg-id); otherwise its search, matched on
// title + year. The best source here, so its fields overwrite the others.
const CM = 'https://v3-cinemeta.strem.io';
export function fromCinemeta(j: J | null): Partial<VodMeta> | null {
  const m = j?.meta as J | undefined;
  if (!m || !s(m.name)) return null;
  const rt = parseInt(String(m.runtime ?? ''), 10);
  const yr = parseInt(String(m.year ?? m.releaseInfo ?? ''), 10);
  const score = parseFloat(String(m.imdbRating ?? ''));
  return {
    title: s(m.name),
    year: Number.isFinite(yr) ? yr : undefined,
    genres: normGenres(arr(m.genres ?? m.genre).map(String)),
    directors: arr(m.director).map(String).slice(0, 3),
    cast: arr(m.cast).map(String).slice(0, 15),
    plot: s(m.description),
    score: Number.isFinite(score) && score > 0 ? score : undefined,
    runtime: Number.isFinite(rt) && rt > 0 ? rt : undefined,
    poster: img(s(m.poster)?.replace('/poster/small/', '/poster/medium/')),
    backdrop: img(s(m.background)),
    imdb: s(m.imdb_id) ?? (/^tt\d+$/.test(String(m.id)) ? String(m.id) : undefined),
  };
}

async function cinemetaFind(type: 'movie' | 'series', name: string, year?: number): Promise<string | undefined> {
  const j = await getJson(`${CM}/catalog/${type}/top/search=${encodeURIComponent(name)}.json`);
  const hit = arr(j?.metas).find((x) => titlesMatch(s(x.name) ?? '', name) && yearOk(year, parseInt(String(x.releaseInfo ?? x.year ?? ''), 10) || undefined));
  const id = s(hit?.imdb_id) ?? s(hit?.id);
  return id && /^tt\d+$/.test(id) ? id : undefined;
}

function saveExact(key: string, found: Partial<VodMeta> | null) {
  const prev = metas.get(key);
  // An earlier name-based match that was a different film: start over with this one.
  if (found && prev?.ok && prev.imdb && found.imdb && prev.imdb !== found.imdb) metas.set(key, { ok: 0, at: 0, tried: prev.tried });
  save(key, 'c', found, true);
}

async function lookupCinemeta(t: MovieTarget) {
  const id = t.imdb ?? (await cinemetaFind('movie', t.title, t.year));
  saveExact(t.key, id ? fromCinemeta(await getJson(`${CM}/meta/movie/${id}.json`)) : null);
}

async function lookupCinemetaShow(t: ShowTarget) {
  const id = await cinemetaFind('series', t.name);
  saveExact(t.key, id ? fromCinemeta(await getJson(`${CM}/meta/series/${id}.json`)) : null);
}

async function lookupItunes(t: MovieTarget) {
  // media=movie / entity=movie currently return nothing; media=all still lists feature films.
  const j = await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ term: t.title, media: 'all', limit: '50', country: 'US' })}`);
  save(t.key, 'i', fromItunes(t, j));
}

// Wikidata: films (and TV films, documentaries, animated films...) by exact English label.
const WD_TYPES = 'wd:Q11424 wd:Q506240 wd:Q24869 wd:Q202866 wd:Q93204 wd:Q226730 wd:Q17517379 wd:Q24862 wd:Q1261214 wd:Q20667187 wd:Q29168811';
const SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'with', 'from', 'vs', 'vs.']);
/** Label spellings to try: as written, and title case ("Fight To The Death" → "Fight to the Death"). */
export function labelVariants(title: string): string[] {
  const tc = title.split(' ').map((w, i) => (i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
  const out = new Set([title, tc, title.replace(/ - /g, ': ')]);
  return [...out].filter((x) => x.length <= 200);
}
const sparqlStr = (x: string) => `"${x.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"@en`;

interface WdFilm { label: string; years: Set<number>; d: string[]; c: [string, number][]; g: string[]; r?: number; i?: string; wp?: string; sl?: number; lang?: string }
export function parseWikidata(j: J | null): Map<string, WdFilm> {
  const films = new Map<string, WdFilm>();
  for (const b of arr((j?.results as J | undefined)?.bindings)) {
    const v = (k: string) => s((b[k] as J | undefined)?.value);
    const id = v('film');
    const kind = v('k');
    if (!id || !kind) continue;
    let f = films.get(id);
    if (!f) films.set(id, (f = { label: v('t') ?? '', years: new Set(), d: [], c: [], g: [] }));
    if (kind === 'p') { const m = /^https:\/\/en\.wikipedia\.org\/wiki\/(.+)$/.exec(v('v') ?? ''); if (m) f.wp = decodeURIComponent(m[1]).replace(/_/g, ' '); continue; }
    const val = v('vLabel') ?? v('v') ?? '';
    if (/^Q\d+$/.test(val) || /^https?:/.test(val)) continue; // no English label
    if (kind === 'y') { const y = yearOf(v('v')); if (y) f.years.add(y); }
    else if (kind === 'd') f.d.push(val);
    else if (kind === 'c') f.c.push([val, +(v('sl') ?? 0)]);
    else if (kind === 'g') f.g.push(val);
    else if (kind === 'r') f.r = Math.round(+val) || undefined;
    else if (kind === 'i') f.i = val;
    else if (kind === 'l') f.lang = f.lang ?? val.replace(/ language$/i, '').replace(/^./, (c) => c.toUpperCase());
    else if (kind === 's') f.sl = Math.max(f.sl ?? 0, +(v('v') ?? 0) || 0);
  }
  return films;
}

/** The Wikidata film for a target: label variant + year within one (closest year, then most cast). */
export function pickWikidata(t: MovieTarget, films: Map<string, WdFilm>): Partial<VodMeta> | null {
  const labels = new Set(labelVariants(t.title));
  // The playlist's IMDb id decides when there is one; otherwise English label + year.
  const byId = t.imdb ? [...films.values()].filter((f) => f.i === t.imdb) : [];
  const cands = byId.length ? byId : [...films.values()].filter((f) => labels.has(f.label) && (t.year ? [...f.years].some((y) => Math.abs(y - t.year!) <= 1) : true));
  if (!cands.length || (!t.year && cands.length > 1)) return null;
  const dist = (f: WdFilm) => (t.year ? Math.min(...[...f.years].map((y) => Math.abs(y - t.year!))) : 0);
  cands.sort((a, b) => dist(a) - dist(b) || b.c.length - a.c.length);
  const f = cands[0];
  const cast = [...new Map(f.c.map(([nm, sl]) => [nm, sl])).entries()].sort((a, b) => b[1] - a[1]).map(([nm]) => nm);
  return {
    title: f.label,
    year: t.year && f.years.has(t.year) ? t.year : f.years.size ? Math.min(...f.years) : t.year,
    directors: uniq(f.d).slice(0, 3),
    cast: cast.slice(0, 15),
    genres: normGenres(f.g),
    fame: f.sl,
    lang: f.lang,
    runtime: f.r && f.r > 20 && f.r < 400 ? f.r : undefined,
    imdb: f.i,
    wp: f.wp,
  };
}

export function wikidataUrl(ts: MovieTarget[]): string {
  const vals = [...new Set(ts.flatMap((t) => labelVariants(t.title)))].map(sparqlStr).join(' ');
  const q = `SELECT ?film ?t ?k ?v ?vLabel ?sl WHERE { VALUES ?t { ${vals} } ?film rdfs:label ?t; wdt:P31 ?type. VALUES ?type { ${WD_TYPES} }
{ ?film wdt:P577 ?v. BIND("y" AS ?k) } UNION { ?film wdt:P57 ?v. BIND("d" AS ?k) } UNION { ?film wdt:P161 ?v. BIND("c" AS ?k) OPTIONAL { ?v wikibase:sitelinks ?sl } }
UNION { ?film wikibase:sitelinks ?v. BIND("s" AS ?k) } UNION { ?film wdt:P364 ?v. BIND("l" AS ?k) } UNION { ?film wdt:P136 ?v. BIND("g" AS ?k) } UNION { ?v schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>. BIND("p" AS ?k) } UNION { ?film wdt:P2047 ?v. BIND("r" AS ?k) } UNION { ?film wdt:P345 ?v. BIND("i" AS ?k) }
SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
  return `https://query.wikidata.org/sparql?${new URLSearchParams({ query: q, format: 'json' })}`;
}

async function lookupWikidata(ts: MovieTarget[]) {
  const j = await getJson(wikidataUrl(ts), { headers: { Accept: 'application/sparql-results+json' } }, 65000);
  const films = parseWikidata(j);
  for (const t of ts) {
    save(t.key, 'w', pickWikidata(t, films));
    const m = metas.get(t.key);
    if (m && !m.tried.includes('X')) m.tried += 'X'; // asked with fame + language (never re-asked for them)
  }
}

/** Wikipedia intros + lead images for films Wikidata matched (20 per request). */
export function fromWikipedia(j: J | null): Map<string, { plot?: string; poster?: string }> {
  const q = j?.query as J | undefined;
  const alias = new Map<string, string>(); // normalized / redirected title → requested title
  for (const x of [...arr(q?.normalized), ...arr(q?.redirects)]) {
    const from = s(x.from), to = s(x.to);
    if (from && to) alias.set(to, alias.get(from) ?? from);
  }
  const out = new Map<string, { plot?: string; poster?: string }>();
  for (const p of Object.values((q?.pages as Record<string, J> | undefined) ?? {})) {
    const title = s(p.title);
    if (!title || p.missing !== undefined) continue;
    let extract = s(p.extract)?.trim();
    if (extract && extract.length > 900) extract = extract.slice(0, 900).replace(/\s+\S*$/, '') + '…';
    const thumb = s((p.thumbnail as J | undefined)?.source);
    out.set(alias.get(title) ?? title, { plot: extract || undefined, poster: img(thumb) });
  }
  return out;
}

export const wikipediaUrl = (titles: string[]) => `https://en.wikipedia.org/w/api.php?${new URLSearchParams({
  action: 'query', format: 'json', origin: '*', redirects: '1', prop: 'extracts|pageimages',
  exintro: '1', explaintext: '1', exlimit: '20', piprop: 'thumbnail', pithumbsize: '500', pilicense: 'any', titles: titles.join('|'),
})}`;

async function lookupWikipedia(keys: string[]) {
  const titles = keys.map((k) => metas.get(k)?.wp).filter(Boolean) as string[];
  const j = await getJson(wikipediaUrl(titles));
  const got = fromWikipedia(j);
  for (const k of keys) {
    const r = got.get(metas.get(k)?.wp ?? '');
    save(k, 'p', r && (r.plot || r.poster) ? r : null);
  }
}

// TMDB (optional key: v3 API key or v4 read-access token).
const TMDB = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p/';
async function tmdb(path: string, params: Record<string, string>) {
  const bearer = tmdbKey && tmdbKey.length > 40;
  const qs = new URLSearchParams(bearer ? params : { ...params, api_key: tmdbKey ?? '' });
  return getJson(`${TMDB}${path}?${qs}`, bearer ? { headers: { Authorization: `Bearer ${tmdbKey}` } } : undefined);
}
async function lookupTmdb(t: MovieTarget) {
  try { await lookupTmdbInner(t); } finally { const m = metas.get(t.key); if (m && !m.tried.includes('T')) m.tried += 'T'; }
}

async function lookupTmdbInner(t: MovieTarget) {
  let res = arr((await tmdb('/search/movie', { query: t.title, ...(t.year ? { year: String(t.year) } : {}), include_adult: 'false' }))?.results);
  if (!res.length && t.year) res = arr((await tmdb('/search/movie', { query: t.title, include_adult: 'false' }))?.results);
  const hit = res.find((r) => (titlesMatch(s(r.title) ?? '', t.title) || titlesMatch(s(r.original_title) ?? '', t.title)) && yearOk(t.year, yearOf(s(r.release_date))));
  if (!hit) return save(t.key, 't', null);
  const d = await tmdb(`/movie/${n(hit.id)}`, { append_to_response: 'credits,release_dates' });
  if (!d) return save(t.key, 't', null);
  const credits = d.credits as J | undefined;
  const us = arr((d.release_dates as J | undefined)?.results).find((r) => r.iso_3166_1 === 'US');
  const rated = arr(us?.release_dates).map((r) => s(r.certification)).find(Boolean);
  save(t.key, 't', {
    title: s(d.title),
    year: yearOf(s(d.release_date)),
    genres: normGenres(arr(d.genres).map((g) => s(g.name))),
    directors: uniq(arr(credits?.crew).filter((c) => c.job === 'Director').map((c) => s(c.name) ?? '')).slice(0, 3),
    cast: uniq(arr(credits?.cast).map((c) => s(c.name) ?? '')).slice(0, 20),
    plot: s(d.overview),
    rated,
    score: n(d.vote_count) && n(d.vote_count)! >= 5 ? n(d.vote_average) : undefined,
    fame: n(d.vote_count) != null ? Math.round(n(d.vote_count)! / 50) : undefined,
    lang: s(d.original_language) ? (new Intl.DisplayNames(['en'], { type: 'language' }).of(s(d.original_language)!) ?? undefined) : undefined,
    runtime: n(d.runtime) || undefined,
    poster: s(d.poster_path) ? `${TMDB_IMG}w500${s(d.poster_path)}` : undefined,
    backdrop: s(d.backdrop_path) ? `${TMDB_IMG}w1280${s(d.backdrop_path)}` : undefined,
    imdb: s(d.imdb_id),
  }, true);
}

// ---------- loops ----------

export const TMDB_SECRET = 'tmdb';
let started = false;
const wakers = new Set<() => void>();
const wake = () => { for (const w of [...wakers]) w(); };
const sleep = (ms: number) => new Promise<void>((r) => {
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); wakers.delete(done); r(); }
  // Idle loops wake early when new titles come on screen; busy ones keep their pace.
  if (ms > 5000) wakers.add(done);
});

/** One paced worker: `step` does one request; pause grows after failures (offline, rate limit). */
async function loop(name: string, gap: number, step: () => Promise<boolean>) {
  let fails = 0;
  for (;;) {
    let did = false;
    try {
      did = await step();
      fails = 0;
      if (useVodMeta.getState().status.paused === name) useVodMeta.setState((st) => ({ status: { ...st.status, paused: undefined } }));
    } catch (e) {
      fails++;
      cursors.clear(); // retry the title that failed
      if (fails >= 3) useVodMeta.setState((st) => ({ status: { ...st.status, paused: name } }));
      const limited = e instanceof HttpError && (e.status === 429 || e.status === 403 || e.status === 503);
      await sleep(Math.min(15 * 60e3, (limited ? 60e3 : 10e3) * 2 ** Math.min(fails - 1, 5)));
      continue;
    }
    await sleep(did ? gap : 30e3);
  }
}

let wdBatch = 15;
function start() {
  if (started) return;
  started = true;
  void (async () => {
    await loadMeta();
    tmdbKey = (await getSecret(TMDB_SECRET).catch(() => null))?.trim() || null;
    refreshStatus();
    // Cinemeta: the main source for movies and shows (about 3 requests / s).
    // Six at a time (~15 / s): every movie gets its director, cast and poster within minutes.
    void loop('Cinemeta', 250, async () => {
      const ks = pick('m', 'c', 6);
      if (ks.length) {
        await Promise.all(ks.map((k) => { const t = movieByKey.get(k); return t ? lookupCinemeta(t).catch((e) => { if (e instanceof HttpError && (e.status === 429 || e.status === 503)) throw e; save(k, 'c', null); }) : undefined; }));
        return true;
      }
      const ss = pick('s', 'c', 6);
      if (!ss.length) return false;
      await Promise.all(ss.map((k) => { const t = showByKey.get(k); return t ? lookupCinemetaShow(t).catch((e) => { if (e instanceof HttpError && (e.status === 429 || e.status === 503)) throw e; save(k, 'c', null); }) : undefined; }));
      return true;
    });
    // TVmaze allows 20 calls / 10 s; we use under 2 / s.
    void loop('TVmaze', 500, async () => {
      const ks = pick('s', 'v', 2);
      if (!ks.length) return false;
      await Promise.all(ks.map((k) => { const t = showByKey.get(k); return t ? lookupShow(t) : undefined; }));
      return true;
    });
    void loop('TMDB', 400, async () => {
      if (!tmdbKey) return false;
      const [k] = pick('m', 't', 1);
      const t = k && movieByKey.get(k);
      if (!t) return false;
      await lookupTmdb(t);
      return true;
    });
    // Wikidata: one query (up to 20 titles) every 5 s; smaller batches after a timeout, long pause on 429.
    void loop('Wikidata', 5000, async () => {
      if (tmdbKey) return false;
      const ts = pick('m', 'w', wdBatch).map((k) => movieByKey.get(k)!).filter(Boolean);
      if (!ts.length) return false;
      try {
        await lookupWikidata(ts);
        wdBatch = Math.min(20, wdBatch + 1);
      } catch (e) {
        cursors.delete('w'); // re-pick these next time
        if (ts.length === 1) {
          save(ts[0].key, 'w', null);
          const m = metas.get(ts[0].key);
          if (m && !m.tried.includes('X')) m.tried += 'X'; // don't ask about this title again
          return true;
        }
        wdBatch = Math.max(1, Math.floor(ts.length / 2));
        if (e instanceof HttpError && e.status === 429) throw e;
        if (!(e instanceof HttpError) && (e as Error)?.name !== 'AbortError') throw e; // offline: back off
      }
      return true;
    });
    // Wikipedia: intros + lead images for Wikidata matches, 20 per request every 3 s.
    void loop('Wikipedia', 3000, async () => {
      if (tmdbKey) return false;
      const keys = pickWhere('p', 20, (m) => !!m?.wp);
      if (!keys.length) return false;
      await lookupWikipedia(keys);
      return true;
    });
    // iTunes:
    // iTunes: ~20 calls / minute is its documented limit; one every 3.5 s.
    void loop('iTunes', 3500, async () => {
      if (tmdbKey) return false;
      const [k] = pick('m', 'i', 1);
      const t = k && movieByKey.get(k);
      if (!t) return false;
      await lookupItunes(t);
      return true;
    });
  })();
}

/** The TMDB key changed in Settings: use it from now on (titles not yet checked with TMDB get it). */
export async function reloadTmdbKey() {
  tmdbKey = (await getSecret(TMDB_SECRET).catch(() => null))?.trim() || null;
  cursors.clear();
  refreshStatus();
  wake();
}

/** Forget every looked-up title (Settings → "Look up again"). */
export async function clearMeta() {
  metas.clear();
  dirty.clear();
  cursors.clear();
  try {
    const d = await db();
    d.transaction(STORE, 'readwrite').objectStore(STORE).clear();
  } catch {
    /* ignore */
  }
  refreshStatus();
  useVodMeta.setState((st) => ({ version: st.version + 1 }));
  wake();
}
