/**
 * A person's full filmography (as actor or director) from Wikidata, so clicking an actor or director
 * shows every one of their titles in the library — not just the ones already looked up.
 */
import { create } from 'zustand';
import { viaShell } from './net';
import { normTitle } from './imdb';

export type Role = 'actor' | 'director';
interface Film { key: string; year?: number }

export const useFilmography = create<{ byPerson: Record<string, Film[] | 'loading' | 'failed'> }>(() => ({ byPerson: {} }));

const sparqlStr = (x: string) => `"${x.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"@en`;

export function loadFilmography(name: string, role: Role) {
  const id = `${role}:${name}`;
  if (useFilmography.getState().byPerson[id]) return;
  const set = (v: Film[] | 'loading' | 'failed') => useFilmography.setState((s) => ({ byPerson: { ...s.byPerson, [id]: v } }));
  set('loading');
  const prop = role === 'director' ? 'wdt:P57' : 'wdt:P161';
  const q = `SELECT DISTINCT ?t ?d WHERE { ?p rdfs:label ${sparqlStr(name)}; wdt:P31 wd:Q5. ?f ${prop} ?p; rdfs:label ?t. FILTER(LANG(?t) = "en") OPTIONAL { ?f wdt:P577 ?d } } LIMIT 800`;
  const url = `https://query.wikidata.org/sparql?${new URLSearchParams({ query: q, format: 'json' })}`;
  fetch(viaShell(url), { headers: { Accept: 'application/sparql-results+json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: { results: { bindings: { t: { value: string }; d?: { value: string } }[] } }) => {
      const films = j.results.bindings.map((b) => ({ key: normTitle(b.t.value), year: b.d ? +b.d.value.slice(0, 4) || undefined : undefined }));
      set(films);
    })
    .catch(() => set('failed'));
}

/** Is this library title in the person's filmography (same name, year within one when both known)? */
export function inFilmography(films: Film[] | undefined, title: string, year?: number): boolean {
  if (!films?.length) return false;
  const k = normTitle(title);
  return films.some((f) => f.key === k && (!year || !f.year || Math.abs(f.year - year) <= 1));
}
