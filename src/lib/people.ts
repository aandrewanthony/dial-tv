/**
 * Actor / director photos and one-line descriptions from Wikidata (P18 image, English description),
 * fetched in batches by name and kept for the session. Used by the Cast & crew row and person pages.
 */
import { create } from 'zustand';
import { viaShell } from './net';

export interface Person { photo?: string; about?: string; born?: number }

export const usePeople = create<{ byName: Record<string, Person | null> }>(() => ({ byName: {} }));

const asked = new Set<string>();
const queue = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

const sparqlStr = (x: string) => `"${x.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"@en`;

/** Ask for these people (batched with other requests made in the same moment). */
export function loadPeople(names: string[]) {
  for (const n of names) if (n && !asked.has(n)) { asked.add(n); queue.add(n); }
  if (!queue.size || timer) return;
  timer = setTimeout(flush, 60);
}

function flush() {
  timer = null;
  const names = [...queue].slice(0, 40);
  names.forEach((n) => queue.delete(n));
  if (queue.size) timer = setTimeout(flush, 60);
  // Humans with this English label; prefer ones with a photo and the most sitelinks (the famous one).
  const q = `SELECT ?name ?img ?desc ?born ?links WHERE {
    VALUES ?name { ${names.map(sparqlStr).join(' ')} }
    ?p rdfs:label ?name; wdt:P31 wd:Q5; wikibase:sitelinks ?links.
    OPTIONAL { ?p wdt:P18 ?img }
    OPTIONAL { ?p schema:description ?desc. FILTER(LANG(?desc) = "en") }
    OPTIONAL { ?p wdt:P569 ?born }
  }`;
  const url = `https://query.wikidata.org/sparql?${new URLSearchParams({ query: q, format: 'json' })}`;
  type B = { name: { value: string }; img?: { value: string }; desc?: { value: string }; born?: { value: string }; links: { value: string } };
  fetch(viaShell(url), { headers: { Accept: 'application/sparql-results+json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j: { results: { bindings: B[] } }) => {
      const best = new Map<string, B>();
      for (const b of j.results.bindings) {
        const n = b.name.value;
        const cur = best.get(n);
        const score = (x: B) => +x.links.value + (x.img ? 1000 : 0);
        if (!cur || score(b) > score(cur)) best.set(n, b);
      }
      const add: Record<string, Person | null> = {};
      for (const n of names) {
        const b = best.get(n);
        add[n] = b ? {
          // Commons "Special:FilePath" URL → a small thumbnail.
          photo: b.img ? `${b.img.value.replace(/^http:/, 'https:')}?width=300` : undefined,
          about: b.desc?.value,
          born: b.born ? +b.born.value.slice(0, 4) || undefined : undefined,
        } : null;
      }
      usePeople.setState((s) => ({ byName: { ...s.byName, ...add } }));
    })
    .catch(() => names.forEach((n) => asked.delete(n)));
}
