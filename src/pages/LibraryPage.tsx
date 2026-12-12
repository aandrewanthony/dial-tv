import { useEffect, useMemo } from 'react';
import { Play } from 'lucide-react';
import { useApp } from '../store/app';
import { useTv } from '../store/tv';
import { navigate } from '../app/router';
import { buildLibrary, epLabel, titleOf } from '../components/tv/library';
import { buildIndex } from '../components/tv/vodIndex';
import { Poster } from '../components/tv/Poster';
import { getMeta, useVodMeta } from '../lib/vodMeta';
import { playVod } from '../components/tv/VodPlayer';

/** Your library: what you're in the middle of, and the movies and shows you saved. */
export default function LibraryPage() {
  const channels = useApp((s) => s.channels);
  const progress = useTv((s) => s.progress);
  const saved = useTv((s) => s.watchlist);
  const favs = useTv((s) => s.favorites);
  useVodMeta((s) => s.version);
  const lib = useMemo(() => buildLibrary(channels), [channels]);
  const idx = useMemo(() => buildIndex(lib), [lib]);
  useEffect(() => { document.querySelector('main')?.scrollTo(0, 0); }, []);

  const showOfEp = useMemo(() => {
    const m = new Map<string, (typeof lib.shows)[number]>();
    for (const sh of lib.shows) for (const ep of sh.episodes) m.set(ep.id, sh);
    return m;
  }, [lib]);

  // Continue watching: newest first, one card per movie / show.
  const resume = useMemo(() => {
    const seen = new Set<string>();
    return Object.entries(progress).filter(([, p]) => !p.watched && p.pos >= 30 && p.dur > 0)
      .sort((a, b) => b[1].at - a[1].at)
      .map(([id, p]) => {
        const item = lib.byId.get(id);
        if (!item) return null;
        const sh = item.kind === 'series' ? showOfEp.get(id) : undefined;
        const entry = item.kind === 'movie' ? idx.entryOf.get(id) : undefined;
        const key = sh?.key ?? entry?.key ?? id;
        if (seen.has(key)) return null;
        seen.add(key);
        const meta = sh ? getMeta(idx.showKeyOf(sh)) : entry ? getMeta(entry.key) : undefined;
        return { id, key, pct: p.pos / p.dur, title: sh?.name ?? entry?.title ?? titleOf(item), sub: sh ? epLabel(item) : entry?.year ? String(entry.year) : '', art: meta?.backdrop ?? meta?.poster ?? sh?.logo ?? entry?.logo ?? item.logo };
      }).filter(Boolean).slice(0, 20) as { id: string; key: string; pct: number; title: string; sub: string; art?: string }[];
  }, [progress, lib, idx, showOfEp]);

  const set = useMemo(() => new Set([...saved, ...favs]), [saved, favs]);
  const movies = idx.movies.filter((e) => e.versions.some((v) => set.has(v.id)));
  const shows = lib.shows.filter((sh) => set.has(sh.key));

  return (
    <div className="libraryPage">
      <h2 className="pageTitle">Library</h2>
      {resume.length > 0 && (
        <section className="homeRow">
          <div className="homeRowHead"><h3>Continue watching</h3></div>
          <div className="rowScroll">
            {resume.map((r) => (
              <button key={r.key} className="resumeCard" onClick={() => playVod(r.id)}>
                <span className="resumeArt">{r.art ? <img src={r.art} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}<i><Play /></i><em style={{ width: `${Math.round(r.pct * 100)}%` }} /></span>
                <b>{r.title}</b><small>{r.sub}</small>
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="homeRow">
        <div className="homeRowHead"><h3>Movies</h3><small className="muted">{movies.length}</small></div>
        {movies.length ? (
          <div className="libGrid">
            {movies.map((e) => (
              <button key={e.key} className="tvCard" onClick={() => navigate('movies', `browse:open:${e.key}`)}>
                <Poster src={e.logo ?? getMeta(e.key)?.poster} title={e.title} />
                <b>{e.title}</b><small>{e.year ?? ''}</small>
              </button>
            ))}
          </div>
        ) : <p className="muted">Open any movie and press <b>Save</b> to keep it here.</p>}
      </section>
      <section className="homeRow">
        <div className="homeRowHead"><h3>Shows</h3><small className="muted">{shows.length}</small></div>
        {shows.length ? (
          <div className="libGrid">
            {shows.map((sh) => (
              <button key={sh.key} className="tvCard" onClick={() => navigate('shows', `browse:open:${sh.key}`)}>
                <Poster src={getMeta(idx.showKeyOf(sh))?.poster ?? sh.logo} title={sh.name} />
                <b>{sh.name}</b><small>{sh.episodes.length} episodes</small>
              </button>
            ))}
          </div>
        ) : <p className="muted">Open any show and press <b>Save</b> to keep it here.</p>}
      </section>
    </div>
  );
}
