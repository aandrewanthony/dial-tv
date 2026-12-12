/** A shuffle that is new each app start but stays put while you use the app (no jumping rows). */
const SEED = Math.floor(Math.random() * 2 ** 31);

function hash(str: string): number {
  let h = SEED ^ 0x9e3779b9;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x5bd1e995) ^ (h >>> 15);
  return h >>> 0;
}

/** Pick `n` from the first `pool` items (already best-first), in this session's random order. */
export function sessionPick<T>(items: T[], keyOf: (t: T) => string, n: number, pool = n * 3): T[] {
  return items.slice(0, pool).map((t) => ({ t, h: hash(keyOf(t)) })).sort((a, b) => a.h - b.h).slice(0, n).map((x) => x.t);
}
