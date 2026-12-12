/**
 * Movie copies that turned out to be a different film (the playlist labels it "Kill Bill: Vol. 2" but
 * the file is 94 minutes of something else). Found by comparing the file's length with the film's
 * real runtime; remembered so Dial TV plays another copy next time.
 */
import { create } from 'zustand';

const KEY = 'dialtv.badVod';
const load = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };

export const useBadVersions = create<{ ids: string[] }>(() => ({ ids: load() }));
export const isBadVersion = (id: string) => useBadVersions.getState().ids.includes(id);
export function markBadVersion(id: string) {
  const ids = [...new Set([...useBadVersions.getState().ids, id])].slice(-2000);
  useBadVersions.setState({ ids });
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* best effort */ }
}

/** Is a file of `seconds` clearly not a film of `runtimeMin` minutes? (allows cuts, credits, PAL speed-up) */
export const wrongLength = (seconds: number, runtimeMin: number) =>
  seconds > 300 && runtimeMin > 30 && Math.abs(seconds / 60 - runtimeMin) > Math.max(15, runtimeMin * 0.18);
