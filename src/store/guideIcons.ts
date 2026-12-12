/**
 * Channel logos from the guide: the XMLTV `<icon src>` of the guide channel each playlist channel
 * is matched to. ChannelMark uses it when the playlist has no tvg-logo (or it fails to load).
 * Kept apart from store/guide.ts so ui.tsx doesn't pull in the guide loader.
 */
import { create } from 'zustand';
import type { Channel } from '../types';

export const useGuideIcons = create<{ icons: Map<string, string> }>(() => ({ icons: new Map() }));

export function setGuideIcons(icons: Map<string, string>) {
  const cur = useGuideIcons.getState().icons;
  if (cur.size === icons.size && [...icons].every(([k, v]) => cur.get(k) === v)) return;
  useGuideIcons.setState({ icons });
}

/** The guide's logo for a channel (a merged channel also checks its duplicates). */
export function useGuideIcon(c: Channel): string | undefined {
  const members = (c as { memberIds?: string[] }).memberIds;
  return useGuideIcons((s) => {
    const own = s.icons.get(c.id);
    if (own || !members) return own;
    for (const id of members) {
      const v = s.icons.get(id);
      if (v) return v;
    }
    return undefined;
  });
}
