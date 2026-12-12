/**
 * IMDb ratings: IMDb's free daily dataset (datasets.imdbws.com/title.ratings.tsv.gz, ~9 MB, every
 * title's average rating and vote count). Downloaded about once a week, streamed and filtered to the
 * IMDb ids in this library (from Wikidata / TVmaze / TMDB lookups), and kept in IndexedDB.
 *
 * The vote count is the main "how relevant is this" signal: a film with 500k votes is mainstream, one
 * with 300 isn't. relevance() ranks every list so the popular titles come first, the rest after.
 * Non-commercial personal use per IMDb's dataset terms.
 */
import { create } from 'zustand';
import { kv } from '../store/db';
import { viaShell } from './net';
import type { VodMeta } from './vodMeta';

const SOURCE = 'https://datasets.imdbws.com/title.ratings.tsv.gz';
const KEY = 'imdb:ratings';
const MAX_AGE = 7 * 86400e3;

export interface ImdbRating { r: number; v: number }

interface Stored { at: number; ids: number; ratings: Record<string, [number, number]> }

export const useImdb = create<{ ratings: Map<string, ImdbRating>; at: number; loading: boolean; error?: string; version: number }>(() => ({
  ratings: new Map(), at: 0, loading: false, version: 0,
}));

export const imdbRating = (id?: string): ImdbRating | undefined => (id ? useImdb.getState().ratings.get(id) : undefined);
export const imdbUrl = (id: string) => `https://www.imdb.com/title/${id}/`;

let loaded = false;
let running: Promise<void> | null = null;

async function loadCache() {
  if (loaded) return;
  loaded = true;
  const s = await kv.get<Stored>(KEY).catch(() => undefined);
  if (!s?.ratings) return;
  const m = new Map<string, ImdbRating>();
  for (const [id, [r, v]] of Object.entries(s.ratings)) m.set(id, { r, v });
  useImdb.setState((st) => ({ ratings: m, at: s.at, version: st.version + 1 }));
}

/**
 * Make sure ratings cover these IMDb ids: reads the saved copy, and downloads again when it's a week
 * old or when many ids found since aren't in it yet (at most once a day for that).
 */
export async function ensureImdb(ids: Set<string>): Promise<void> {
  await loadCache();
  if (running) return running;
  const st = useImdb.getState();
  const missing = [...ids].filter((id) => !st.ratings.has(id)).length;
  const age = Date.now() - st.at;
  const stale = age > MAX_AGE || (missing > 150 && age > 86400e3) || (!st.at && ids.size > 0);
  if (!stale || !ids.size) return;
  running = download(ids).finally(() => { running = null; });
  return running;
}

async function download(ids: Set<string>) {
  useImdb.setState({ loading: true, error: undefined });
  try {
    const res = await fetch(viaShell(SOURCE));
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const text = res.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream());
    const reader = text.getReader();
    const out: Record<string, [number, number]> = {};
    let rest = '';
    let n = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = rest + value;
      const lines = chunk.split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const tab = line.indexOf('\t');
        if (tab < 0) continue;
        const id = line.slice(0, tab);
        if (!ids.has(id)) continue;
        const [, r, v] = line.split('\t');
        out[id] = [+r, +v];
      }
      // Let the page breathe on big chunks.
      if (++n % 40 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    const m = new Map<string, ImdbRating>();
    for (const [id, [r, v]] of Object.entries(out)) m.set(id, { r, v });
    const at = Date.now();
    await kv.set<Stored>(KEY, { at, ids: ids.size, ratings: out }).catch(() => false);
    useImdb.setState((st) => ({ ratings: m, at, loading: false, version: st.version + 1 }));
  } catch (e) {
    // Web build: IMDb's server doesn't allow browser downloads (no CORS). Desktop / iPad / TV work.
    useImdb.setState({ loading: false, error: (e as Error).message });
  }
}

// ---- Popular titles list (built into the app from IMDb data by scripts/imdb-popular.mjs) ----
// Every movie / series with a few thousand IMDb votes. Library titles are matched to it by name and
// year, so every title has a popularity right away — no one-by-one lookups needed.

export interface Pop { v: number; r: number; tt: string; genres: string[]; runtime?: number }
type Row = [string, number, number, number, string, string, number, string?];
const pop: { m: Map<string, Row[]>; s: Map<string, Row[]> } = { m: new Map(), s: new Map() };
const popId = new Map<string, Row>();
let popLoaded = false;

/** Title key for matching: lowercase, no accents / punctuation / leading article. */
export const normTitle = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(the|a|an) /, '');

export function loadPopular() {
  if (popLoaded) return;
  popLoaded = true;
  void import('../data/imdbPopular.js').then(({ default: data }) => {
    for (const k of ['m', 's'] as const) {
      for (const row of data[k]) {
        popId.set(`tt${row[4]}`, row);
        for (const name of [row[0], row[7]]) {
          if (!name) continue;
          const key = normTitle(name);
          const list = pop[k].get(key);
          if (list) list.push(row); else pop[k].set(key, [row]);
        }
      }
    }
    popCache.clear();
    useImdb.setState((st) => ({ version: st.version + 1 }));
  }).catch(() => { popLoaded = false; });
}

const popCache = new Map<string, Pop | null>();
/** The IMDb popular-list entry for a library title (by name, and year when known). */
/** By IMDb id (the playlist's tvg-id "tt0378194"): exact, no name guessing. */
export function popById(tt: string | undefined): Pop | undefined {
  const row = tt && /^tt\d+$/.test(tt) ? popId.get(tt) : undefined;
  return row ? { v: row[2], r: row[3] / 10, tt: `tt${row[4]}`, genres: row[5] ? row[5].split(',') : [], runtime: row[6] || undefined } : undefined;
}

export function popOf(title: string, year: number | undefined, kind: 'm' | 's', tt?: string): Pop | undefined {
  const byId = popById(tt);
  if (byId) return byId;
  const ck = `${kind}|${title}|${year ?? ''}`;
  const hit = popCache.get(ck);
  if (hit !== undefined) return hit ?? undefined;
  const list = pop[kind].get(normTitle(title));
  let row: Row | undefined;
  if (list) {
    // Same name, closest year (within a year); no year known → the most popular one.
    row = year ? list.find((r) => !r[1] || Math.abs(r[1] - year) <= 1) : list[0];
  }
  const out = row ? { v: row[2], r: row[3] / 10, tt: `tt${row[4]}`, genres: row[5] ? row[5].split(',') : [], runtime: row[6] || undefined } : null;
  if (popLoaded) popCache.set(ck, out);
  return out ?? undefined;
}

/**
 * Relevance for ranking: IMDb votes (log scale) + rating, from the built-in popular list or the
 * downloaded ratings; titles not on IMDb's popular list always rank below those that are.
 */
export function relevance(m: VodMeta | undefined, title = '', year?: number, kind: 'm' | 's' = 'm', tt?: string): number {
  const p = title || tt ? popOf(title, year ?? m?.year, kind, tt) : undefined;
  const ir = p ?? imdbRating(m?.imdb);
  let base: number;
  if (ir && ir.v > 0) base = 20 + Math.log10(ir.v + 1) * 10 + ir.r;
  else if (m?.ok) base = Math.min(18, (m.fame ?? 0) / 3 + (m.wp ? 4 : 0));
  else base = 0;
  // English first: foreign-language titles stay in the library, just further down.
  return isForeign(m, title) ? base * 0.5 - 5 : base;
}

/** On IMDb's popular list (a few thousand votes or more). */
export const isPopular = (m: VodMeta | undefined, title = '', year?: number, kind: 'm' | 's' = 'm', tt?: string) =>
  !!((title || tt) && popOf(title, year ?? m?.year, kind, tt)) || (imdbRating(m?.imdb)?.v ?? 0) >= 4000;

/** Non-English original language, or a title written in a non-Latin script (Cyrillic, Arabic, CJK, Hindi…). */
export function isForeign(m: VodMeta | undefined, title = ''): boolean {
  if (m?.lang) return !/^english\b/i.test(m.lang);
  return /[\u0400-\u04ff\u0590-\u06ff\u0900-\u0dff\u0e00-\u0eff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(title);
}

/** Notable enough to count toward the Directors / Actors lists. */
export const notable = (m: VodMeta | undefined, title = '', kind: 'm' | 's' = 'm') => relevance(m, title, undefined, kind) >= 60; // ~10k+ IMDb votes
