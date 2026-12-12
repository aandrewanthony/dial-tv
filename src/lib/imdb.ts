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

/**
 * Relevance for ranking: IMDb votes (log scale) plus rating, else the looked-up popularity score,
 * else 0 — popular mainstream titles first, everything else after.
 */
export function relevance(m: VodMeta | undefined, title = ''): number {
  let base = 0;
  if (m?.ok) {
    const ir = imdbRating(m.imdb);
    if (ir && ir.v > 0) base = Math.log10(ir.v + 1) * 10 + ir.r;
    else if (m.fame != null) base = Math.min(45, m.fame);
    else base = m.wp ? 8 : 2;
  }
  // English first: foreign-language titles stay in the library, just further down.
  return isForeign(m, title) ? base * 0.45 - 5 : base;
}

/** Non-English original language, or a title written in a non-Latin script (Cyrillic, Arabic, CJK, Hindi…). */
export function isForeign(m: VodMeta | undefined, title = ''): boolean {
  if (m?.lang) return !/^english\b/i.test(m.lang);
  return /[\u0400-\u04ff\u0590-\u06ff\u0900-\u0dff\u0e00-\u0eff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(title);
}

/** Notable enough to count toward the Directors / Actors lists. */
export const notable = (m: VodMeta | undefined) => relevance(m) >= 40; // ~10k+ IMDb votes, or very well known
