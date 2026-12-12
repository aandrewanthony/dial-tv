/**
 * A person's full filmography (as actor or director), so clicking an actor or director shows every one
 * of their titles in the library — not just the ones already looked up.
 *  - Wikidata: films and series where they're cast (P161), a voice (P725) or the director (P57), with
 *    each title's IMDb id so library titles match exactly (by the playlist's / Cinemeta's id).
 *  - TVmaze (actors): every show they've been cast in, with IMDb ids — Wikidata's TV casts are thin.
 */
import { create } from 'zustand';
import { viaShell } from './net';
import { normTitle } from './imdb';

export type Role = 'actor' | 'director';
interface Film { key: string; year?: number; imdb?: string }

export const useFilmography = create<{ byPerson: Record<string, Film[] | 'loading' | 'failed'> }>(() => ({ byPerson: {} }));

const sparqlStr = (x: string) => `"${x.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"@en`;

async function wikidata(name: string, role: Role): Promise<Film[]> {
  const props = role === 'director' ? 'wdt:P57' : 'wdt:P161|wdt:P725';
  const q = `SELECT DISTINCT ?t ?d ?i WHERE { ?p rdfs:label ${sparqlStr(name)}; wdt:P31 wd:Q5. ?f ${props} ?p. OPTIONAL { ?f rdfs:label ?t. FILTER(LANG(?t) = "en") } OPTIONAL { ?f wdt:P577 ?d } OPTIONAL { ?f wdt:P345 ?i } } LIMIT 2000`;
  const r = await fetch(viaShell(`https://query.wikidata.org/sparql?${new URLSearchParams({ query: q, format: 'json' })}`), { headers: { Accept: 'application/sparql-results+json' } });
  if (!r.ok) throw new Error(String(r.status));
  const j = (await r.json()) as { results: { bindings: { t?: { value: string }; d?: { value: string }; i?: { value: string } }[] } };
  return j.results.bindings.filter((b) => b.t || b.i).map((b) => ({ key: b.t ? normTitle(b.t.value) : '', year: b.d ? +b.d.value.slice(0, 4) || undefined : undefined, imdb: b.i?.value }));
}

async function tvmaze(name: string): Promise<Film[]> {
  const r = await fetch(viaShell(`https://api.tvmaze.com/search/people?${new URLSearchParams({ q: name })}`));
  if (!r.ok) return [];
  const hits = (await r.json()) as { person: { id: number; name: string } }[];
  const exact = hits.filter((h) => normTitle(h.person.name) === normTitle(name)).slice(0, 2);
  const out: Film[] = [];
  for (const h of exact) {
    const c = await fetch(viaShell(`https://api.tvmaze.com/people/${h.person.id}/castcredits?embed=show`));
    if (!c.ok) continue;
    for (const cr of (await c.json()) as { _embedded?: { show?: { name: string; premiered?: string; externals?: { imdb?: string } } } }[]) {
      const sh = cr._embedded?.show;
      if (sh) out.push({ key: normTitle(sh.name), year: sh.premiered ? +sh.premiered.slice(0, 4) : undefined, imdb: sh.externals?.imdb ?? undefined });
    }
  }
  return out;
}

export function loadFilmography(name: string, role: Role) {
  const id = `${role}:${name}`;
  if (useFilmography.getState().byPerson[id]) return;
  const set = (v: Film[] | 'loading' | 'failed') => useFilmography.setState((s) => ({ byPerson: { ...s.byPerson, [id]: v } }));
  set('loading');
  void Promise.allSettled([wikidata(name, role), role === 'actor' ? tvmaze(name) : Promise.resolve([])]).then(([w, t]) => {
    const films = [...(w.status === 'fulfilled' ? w.value : []), ...(t.status === 'fulfilled' ? t.value : [])];
    set(films.length || w.status === 'fulfilled' ? films : 'failed');
  });
}

/** Is this library title in the person's filmography? Exact by IMDb id; else same name, year within one. */
export function inFilmography(films: Film[] | undefined, title: string, year?: number, imdb?: string): boolean {
  if (!films?.length) return false;
  if (imdb && films.some((f) => f.imdb === imdb)) return true;
  const k = normTitle(title);
  return films.some((f) => f.key === k && (!year || !f.year || Math.abs(f.year - year) <= 1));
}
