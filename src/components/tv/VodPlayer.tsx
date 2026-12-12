import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, SkipForward, X } from 'lucide-react';
import Player, { type PlayerHandle } from '../../player/Player';
import { useApp } from '../../store/app';
import { markWatched, resumeAt, saveProgress, useTv } from '../../store/tv';
import { navigate, replaceRoute } from '../../app/router';
import { LockedScreen, useLockedOut } from '../ui';
import { buildLibrary, cleanName, episodeName, epLabel, nextEpisode, titleOf } from './library';
import { buildIndex, preferredVersion, versionLabel } from './vodIndex';
import { getMeta, movieMetaKey } from '../../lib/vodMeta';
import { loadPopular, popOf } from '../../lib/imdb';
import { isBadVersion, markBadVersion, wrongLength } from '../../lib/badVersions';

const COUNTDOWN = 10;

/** One-shot "start from the beginning" request for the next VOD player view. */
let startOverId: string | null = null;
export function playVod(id: string, opts: { startOver?: boolean } = {}) {
  startOverId = opts.startOver ? id : null;
  navigate('movies', id);
}

/** Full player view for a movie / episode (#/movies/<id>), with resume and next-episode autoplay. */
export function VodPlayerView({ id }: { id: string }) {
  const channels = useApp((s) => s.channels);
  const loading = useApp((s) => s.loadingSources);
  const resume = useApp((s) => s.settings.playback.resumeVod);
  const tvReady = useTv((s) => s.hydrated);
  const lib = useMemo(() => buildLibrary(channels), [channels]);
  const item = lib.byId.get(id);
  const next = item?.kind === 'series' ? nextEpisode(lib, id) : undefined;
  const lockedOut = useLockedOut(id);
  const player = useRef<PlayerHandle>(null);
  const [count, setCount] = useState<number | null>(null);
  const [wrongAll, setWrongAll] = useState(false);
  useEffect(() => loadPopular(), []);
  // Movies: the real runtime, to catch playlist copies that are a different film.
  const checkRef = useRef<string | null>(null);
  const expected = useMemo(() => {
    if (item?.kind !== 'movie') return undefined;
    const { title, year } = cleanName(item);
    const tt = item.tvgId && /^tt\d+$/i.test(item.tvgId) ? item.tvgId.toLowerCase() : undefined;
    return popOf(title, year, 'm', tt)?.runtime ?? getMeta(movieMetaKey(title, year))?.runtime;
  }, [item]);
  /** Mark this copy as the wrong film and play another copy (automatic on wrong length, or the button). */
  const switchCopy = (why: string) => {
    if (!item) return;
    markBadVersion(id);
    const entry = buildIndex(lib).entryOf.get(id);
    const other = entry && preferredVersion(entry, useTv.getState().progress);
    const alt = entry?.versions.find((v) => v.id === other?.id && !isBadVersion(v.id)) ?? entry?.versions.find((v) => !isBadVersion(v.id));
    if (alt) {
      useApp.getState().toast({ kind: 'info', title: 'Switched to another copy', body: `${why} Playing ${versionLabel(alt)} instead.` });
      replaceRoute('movies', alt.id);
    } else setWrongAll(true);
  };
  const onDuration = (d: number) => {
    if (!item || item.kind !== 'movie' || !expected || checkRef.current === id || !(d > 0)) return;
    checkRef.current = id;
    if (wrongLength(d, expected)) switchCopy(`The ${versionLabel(item)} file is ${Math.round(d / 60)} min — this movie runs ${expected} min.`);
  };
  const otherCopies = item?.kind === 'movie' ? (buildIndex(lib).entryOf.get(id)?.versions.length ?? 1) > 1 : false;

  // Decided once per item (after the TV store has loaded), so progress saves don't re-seek.
  const startAt = useMemo(() => {
    if (!tvReady) return undefined;
    if (startOverId === id) { startOverId = null; return 0; }
    return resume ? resumeAt(id) ?? 0 : 0;
  }, [id, tvReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setCount(null); setWrongAll(false); }, [id]);
  useEffect(() => {
    if (count == null) return;
    if (count <= 0) {
      if (next) replaceRoute('movies', next.id);
      return;
    }
    const t = setTimeout(() => setCount((c) => (c == null ? c : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [count, next]);

  // Player keys + Esc back to the library.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest?.('input, select, textarea, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.scrim, [role=dialog]')) return;
      const p = player.current;
      switch (e.key) {
        case ' ': case 'k': if (t?.closest?.('button, a, [role=switch]')) return; e.preventDefault(); p?.togglePlay(); break;
        case 'm': p?.toggleMute(); break;
        case 'f': p?.fullscreen(); break;
        case 'i': p?.toggleStats(); break;
        case '[': p?.volume(-0.1); break;
        case ']': p?.volume(0.1); break;
        case 'Escape': if (!document.fullscreenElement) navigate('movies'); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!item) {
    return (
      <div className="empty">
        <b>{loading || !channels.length ? 'Loading your library…' : 'This title is not in your playlists anymore.'}</b>
        <button className="ghost" onClick={() => (history.length > 1 ? history.back() : navigate('movies'))}><ArrowLeft /> Back</button>
      </div>
    );
  }

  const title = item.kind === 'series' ? `${item.series?.show ?? titleOf(item)} · ${epLabel(item)}` : titleOf(item);
  return (
    <div className="tvVodView">
      <div className="tvVodBar">
        <button className="ghost" onClick={() => (history.length > 1 ? history.back() : navigate('movies'))}><ArrowLeft /> Back</button>
        <div className="tvVodTitle"><b>{title}</b><small>{item.year ? `${item.year} · ` : ''}{item.group}</small></div>
        {next && <button onClick={() => replaceRoute('movies', next.id)}><SkipForward /> Next: {epLabel(next)}</button>}
        {item.kind === 'movie' && <button className="ghost" onClick={() => (otherCopies ? switchCopy(`Marked the ${versionLabel(item)} copy as the wrong movie.`) : (markBadVersion(id), setWrongAll(true)))} title="This isn't the right movie — try another copy">Wrong movie?</button>}
      </div>
      {wrongAll && <div className="banner warn" role="alert">Every copy of this movie in your playlist looks like a different film (wrong length). Your provider has it mislabeled.</div>}
      <div className="screen tvVodScreen">
        {lockedOut ? <LockedScreen /> : startAt == null ? null : (
          <Player
            key={id}
            ref={player}
            channel={item}
            vod
            startAt={startAt}
            onProgress={(s: number, d: number) => { saveProgress(id, s, d); onDuration(d); }}
            onEnded={() => {
              markWatched(id, true);
              if (next) setCount(COUNTDOWN);
            }}
            overlay={count != null && next ? (
              <div className="tvNextUp" role="status">
                <small>NEXT EPISODE</small>
                <b>{epLabel(next)} · {episodeName(next)}</b>
                <span>Starting in {count} s</span>
                <div className="row">
                  <button className="primary" onClick={() => replaceRoute('movies', next.id)}><SkipForward /> Play now</button>
                  <button onClick={() => setCount(null)}><X /> Cancel</button>
                </div>
              </div>
            ) : undefined}
          />
        )}
      </div>
    </div>
  );
}
