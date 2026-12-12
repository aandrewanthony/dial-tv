import type { Channel } from '../../types';
import { getMeta, movieMetaKey, normGenres, showMetaKey, type VodMeta, normNetwork } from '../../lib/vodMeta';
import { notable, popOf } from '../../lib/imdb';
import { isBadVersion } from '../../lib/badVersions';
import { cleanName, type Library, type Show } from './library';

/**
 * One card per film: playlists list the same movie several times (720p / 1080p / 2160p, WEB / BluRay).
 * Versions share the metadata key (clean title + year).
 */
export interface MovieEntry {
  key: string;
  title: string;
  year?: number;
  versions: Channel[];
  /** Playlist group (provider category) of the first version. */
  group: string;
  logo?: string;
  /** Playlist position of the first version (lower = newer in most playlists). */
  order: number;
  /** IMDb id from the playlist (tvg-id "tt…"), when it has one. */
  imdb?: string;
}

export interface VodIndex {
  movies: MovieEntry[];
  movieByKey: Map<string, MovieEntry>;
  /** Channel id → its movie entry. */
  entryOf: Map<string, MovieEntry>;
  showKeyOf: (s: Show) => string;
}


/** Quality label of a version from its raw name ("2160p · BluRay"). */
export function versionLabel(c: Channel): string {
  const res = /\b(2160p|4k|1080p|720p|480p)\b/i.exec(c.name)?.[1];
  const src = /\b(blu-?ray|web-?dl|webrip|web|hdtv|dvd(?:rip)?)\b/i.exec(c.name)?.[1];
  return [res?.toLowerCase() === '4k' ? '2160p' : res, src && src.replace(/-/g, '')].filter(Boolean).join(' · ') || 'Version';
}
const RES_RANK: Record<string, number> = { '1080p': 0, '2160p': 1, '720p': 2 };
const rank = (c: Channel) => RES_RANK[/\b(2160p|1080p|720p)\b/i.exec(c.name)?.[1].toLowerCase() ?? ''] ?? 3;

/** The version to play: one in progress, else 1080p, 2160p, 720p, else the first listed. */
export function preferredVersion(e: MovieEntry, progress: Record<string, { at: number; pos: number; watched?: boolean }>): Channel {
  const started = e.versions.filter((v) => !isBadVersion(v.id) && progress[v.id] && !progress[v.id].watched && progress[v.id].pos >= 30).sort((a, b) => progress[b.id].at - progress[a.id].at);
  if (started[0]) return started[0];
  // Skip copies already found to be a different film.
  const good = e.versions.filter((v) => !isBadVersion(v.id));
  return [...(good.length ? good : e.versions)].sort((a, b) => rank(a) - rank(b))[0];
}

const cache = new WeakMap<Library, VodIndex>();
export function buildIndex(lib: Library): VodIndex {
  const hit = cache.get(lib);
  if (hit) return hit;
  const movieByKey = new Map<string, MovieEntry>();
  const entryOf = new Map<string, MovieEntry>();
  for (const m of lib.movies) {
    const { title, year } = cleanName(m);
    const key = movieMetaKey(title, year);
    let e = movieByKey.get(key);
    if (!e) movieByKey.set(key, (e = { key, title, year, versions: [], group: m.group, logo: m.logo, order: lib.order.get(m.id) ?? 0 }));
    e.versions.push(m);
    if (!e.logo && m.logo) e.logo = m.logo;
    if (!e.imdb && m.tvgId && /^tt\d+$/i.test(m.tvgId)) e.imdb = m.tvgId.toLowerCase();
    entryOf.set(m.id, e);
  }
  const showKeys = new WeakMap<Show, string>();
  const idx: VodIndex = {
    movies: [...movieByKey.values()],
    movieByKey,
    entryOf,
    showKeyOf: (s) => {
      let k = showKeys.get(s);
      if (!k) showKeys.set(s, (k = showMetaKey(s.name)));
      return k;
    },
  };
  cache.set(lib, idx);
  return idx;
}

export const metaOfMovie = (e: MovieEntry): VodMeta | undefined => getMeta(e.key);

/** Counts for the rail: [name, count] sorted by count, then name. */
export type Facet = [string, number][];
export interface Facets { genres: Facet; decades: Facet; people: Facet; actors: Facet; groups: Facet; languages: Facet }

const bump = (m: Map<string, number>, k: string | undefined) => k && m.set(k, (m.get(k) ?? 0) + 1);
const sorted = (m: Map<string, number>, min = 1, max = Infinity): Facet =>
  [...m.entries()].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max);
export const decadeOf = (y?: number) => (y ? `${Math.floor(y / 10) * 10}s` : undefined);

/**
 * Facets over a set of titles. `people` = directors for movies, networks for series.
 * Top lists keep names that appear at least twice (a long tail of one-offs isn't browsable).
 */
export function facets<T>(items: T[], get: (t: T) => { meta?: VodMeta; year?: number; group: string; title?: string }, kind: 'movie' | 'series'): Facets {
  const g = new Map<string, number>(), d = new Map<string, number>(), p = new Map<string, number>(), a = new Map<string, number>(), gr = new Map<string, number>(), l = new Map<string, number>();
  for (const it of items) {
    const { meta, year, group, title = '' } = get(it);
    const k = kind === 'movie' ? 'm' : 's';
    bump(gr, group);
    bump(d, decadeOf(year ?? meta?.year));
    if (!meta?.ok) {
      // Not looked up yet: genres from IMDb's popular list.
      normGenres(popOf(title, year, k)?.genres ?? []).forEach((x) => bump(g, x));
      continue;
    }
    (meta.genres?.length ? meta.genres : normGenres(popOf(title, year ?? meta.year, k)?.genres ?? [])).forEach((x) => bump(g, x));
    bump(l, meta.lang);
    // Directors / actors: only from titles people know (IMDb votes or very well known), the top billing.
    const known = notable(meta, title, k);
    if (kind === 'movie') { if (known) meta.directors?.slice(0, 2).forEach((x) => bump(p, x)); }
    else bump(p, normNetwork(meta.network));
    if (known) meta.cast?.slice(0, 5).forEach((x) => bump(a, x));
  }
  return {
    genres: sorted(g),
    decades: [...d.entries()].sort((x, y) => y[0].localeCompare(x[0])),
    people: sorted(p, 2, kind === 'movie' ? 25 : 30),
    actors: sorted(a, 3, 30),
    languages: sorted(l, 3, 20),
    groups: sorted(gr),
  };
}
