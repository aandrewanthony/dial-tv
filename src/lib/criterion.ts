/** The Criterion Collection (films with a spine number, from Wikidata): matched to the library by IMDb id, else title + year. */
import { create } from 'zustand';
import { normTitle } from './imdb';

interface Crit { byId: Map<string, number>; byTitle: Map<string, { s: number; y: number }[]> }
export const useCriterion = create<{ data: Crit | null }>(() => ({ data: null }));

let loading = false;
export function loadCriterion() {
  if (loading) return;
  loading = true;
  void import('../data/criterion.js').then(({ default: rows }) => {
    const byId = new Map<string, number>();
    const byTitle = new Map<string, { s: number; y: number }[]>();
    for (const [s, id, t, y] of rows) {
      if (id) byId.set(id, s);
      if (t) { const k = normTitle(t); byTitle.set(k, [...(byTitle.get(k) ?? []), { s, y }]); }
    }
    useCriterion.setState({ data: { byId, byTitle } });
  }).catch(() => { loading = false; });
}

/** Spine number if this film is in the Criterion Collection. */
export function criterionSpine(d: Crit | null, title: string, year?: number, imdb?: string): number | undefined {
  if (!d) return undefined;
  if (imdb) { const s = d.byId.get(imdb); if (s != null) return s; }
  const hit = d.byTitle.get(normTitle(title))?.find((x) => !year || !x.y || Math.abs(x.y - year) <= 1);
  // Title-only matches need a year on both sides (too many films share a name).
  return hit && year && hit.y ? hit.s : undefined;
}
