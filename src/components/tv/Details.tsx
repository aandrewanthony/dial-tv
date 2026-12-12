import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BookmarkPlus, BookmarkCheck, Check, Eye, EyeOff, Film, Heart, Play, RotateCcw, Star } from 'lucide-react';
import type { Channel } from '../../types';
import { Modal } from '../ui';
import { markWatched, toggleIn, useTv, type VodProgress } from '../../store/tv';
import { getMeta, prioritize, useVodMeta, type VodMeta } from '../../lib/vodMeta';
import { loadPeople, usePeople } from '../../lib/people';
import { isBadVersion } from '../../lib/badVersions';
import { imdbUrl, useImdb } from '../../lib/imdb';
import { episodeName, epLabel, type Show } from './library';
import { preferredVersion, versionLabel, type MovieEntry } from './vodIndex';
import { Poster, fmtDur } from './Poster';
import { playVod } from './VodPlayer';

const pct = (p?: VodProgress) => (p && p.dur ? p.pos / p.dur : 0);

/** A rail filter picked from the details panel (genre, director / network, actor). */
export type DetailFilter = { kind: 'genre' | 'person' | 'actor'; value: string };

const runtime = (min?: number) => (min ? (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim() : `${min} min`) : undefined);

const fmtVotes = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(v));

/** Year · runtime · rating · score line, genres, people and plot from the looked-up details. */
function MetaBlock({ meta, kind, onFilter, extra }: { meta?: VodMeta; kind: 'movie' | 'series'; onFilter?: (f: DetailFilter) => void; extra?: (string | undefined)[] }) {
  useVodMeta((s) => s.version); // re-render as details arrive
  const ir = useImdb((s) => (meta?.imdb ? s.ratings.get(meta.imdb) : undefined));
  const link = (f: DetailFilter) => (onFilter ? (
    <button key={f.value} className="link tvMetaLink" onClick={() => onFilter(f)}>{f.value}</button>
  ) : <span key={f.value}>{f.value}</span>);
  const line = [...(extra ?? []), runtime(meta?.runtime), meta?.rated].filter(Boolean);
  const people = kind === 'movie' ? meta?.directors : meta?.network ? [meta.network] : [];
  void people;
  return (
    <>
      <p className="tvDetailsMeta">
        {line.join(' · ')}
        {ir ? (
          <span className="tvImdb" title={`${ir.v.toLocaleString()} IMDb votes`}><b>IMDb</b> {ir.r.toFixed(1)} <small>({fmtVotes(ir.v)})</small></span>
        ) : meta?.score ? <span className="tvScore"><Star /> {meta.score.toFixed(1)}</span> : null}
        {meta?.imdb && <a className="tvImdbLink" href={imdbUrl(meta.imdb)} target="_blank" rel="noreferrer">View on IMDb ↗</a>}
        {meta?.lang && !/^english/i.test(meta.lang) && <span className="tvLang">{meta.lang}</span>}
      </p>
      {!!meta?.genres?.length && <div className="tvGenres">{meta.genres.map((g) => (onFilter ? <button key={g} className="tvGenre" onClick={() => onFilter({ kind: 'genre', value: g })}>{g}</button> : <span key={g} className="tvGenre">{g}</span>))}</div>}
      {meta?.plot && <p className="tvPlot">{meta.plot}</p>}
      {kind === 'series' && !!people?.length && (
        <p className="tvCredits"><span>Network</span>{people.map((p, i) => <span key={p}>{i > 0 && ', '}{link({ kind: 'person', value: p })}</span>)}</p>
      )}
      <CastRow directors={kind === 'movie' ? meta?.directors ?? [] : []} cast={meta?.cast ?? []} onFilter={onFilter} />
      {!meta && <p className="small muted">Looking up details…</p>}
      {meta && !meta.ok && <p className="small muted">No details found for this title.</p>}
    </>
  );
}

/** Cast & crew with photos, like Plex: director(s) first, then the top-billed actors. */
function CastRow({ directors, cast, onFilter }: { directors: string[]; cast: string[]; onFilter?: (f: DetailFilter) => void }) {
  const list = useMemo(() => [
    ...directors.slice(0, 2).map((name) => ({ name, role: 'Director', kind: 'person' as const })),
    ...cast.slice(0, 10).map((name) => ({ name, role: '', kind: 'actor' as const })),
  ], [directors, cast]);
  useEffect(() => { loadPeople(list.map((x) => x.name)); }, [list]);
  const people = usePeople((s) => s.byName);
  if (!list.length) return null;
  return (
    <div className="castRow">
      <h4>Cast &amp; crew</h4>
      <div className="castScroll">
        {list.map((x) => {
          const ph = people[x.name]?.photo;
          return (
            <button key={x.kind + x.name} className="castCard" disabled={!onFilter} onClick={() => onFilter?.({ kind: x.kind, value: x.name })} title={`See everything with ${x.name}`}>
              <span className="castPhoto">{ph ? <img src={ph} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <b>{x.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}</b>}</span>
              <b>{x.name}</b>
              {x.role && <small>{x.role}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const trailerUrl = (title: string, year?: number) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${title} ${year ?? ''} official trailer`)}`;

function Hero({ meta, poster, title, kind, sub }: { meta?: VodMeta; poster?: string; title: string; kind: 'movie' | 'series'; sub?: string }) {
  const bg = meta?.backdrop ?? poster;
  return (
    <div className="tvHero">
      {bg && <div className="tvHeroBg" style={{ backgroundImage: `url("${bg.replace(/["\\]/g, '')}")` }} aria-hidden />}
      <Poster src={poster} title={title} kind={kind} sub={sub} />
    </div>
  );
}

export function MovieDetails({ entry, onClose, onFilter, similar }: { entry: MovieEntry; onClose: () => void; onFilter?: (f: DetailFilter) => void; similar?: ReactNode }) {
  useEffect(() => prioritize([entry.key]), [entry.key]);
  const progress = useTv((s) => s.progress);
  const [picked, setPicked] = useState<Channel>(() => preferredVersion(entry, progress));
  const item = entry.versions.includes(picked) ? picked : entry.versions[0];
  const p = progress[item.id];
  const fav = useTv((s) => entry.versions.some((v) => s.favorites.includes(v.id)));
  const wl = useTv((s) => entry.versions.some((v) => s.watchlist.includes(v.id)));
  const meta = getMeta(entry.key);
  const canResume = p && !p.watched && p.pos >= 30;
  const watched = entry.versions.some((v) => progress[v.id]?.watched);
  const poster = entry.logo ?? meta?.poster;
  const toggle = (list: 'favorites' | 'watchlist', on: boolean) => {
    // Saved under the version being shown; removing clears every version.
    if (on) entry.versions.forEach((v) => useTv.getState()[list].includes(v.id) && toggleIn(list, v.id));
    else toggleIn(list, item.id);
  };
  return (
    <Modal title={entry.title} onClose={onClose} wide>
      <div className="tvDetails">
        <Hero meta={meta} poster={poster} title={entry.title} kind="movie" sub={entry.year ? String(entry.year) : undefined} />
        <div className="tvDetailsBody">
          <MetaBlock meta={meta} kind="movie" onFilter={onFilter} extra={[entry.year ? String(entry.year) : undefined, !meta?.runtime && p?.dur ? fmtDur(p.dur) : undefined]} />
          {entry.versions.length > 1 && (
            <div className="chips tvVersions" role="radiogroup" aria-label="Version">
              {entry.versions.map((v) => (
                <button key={v.id} role="radio" aria-checked={v === item} className={v === item ? 'on' : ''} onClick={() => setPicked(v)} title={isBadVersion(v.id) ? 'This copy is a different movie' : undefined}>{versionLabel(v)}{isBadVersion(v.id) ? ' · wrong file' : ''}</button>
              ))}
            </div>
          )}
          {canResume && <div className="tvResume"><div className="bar"><i style={{ width: `${pct(p) * 100}%` }} /></div><small>{fmtDur(p.pos)} watched{p.dur ? ` of ${fmtDur(p.dur)}` : ''}</small></div>}
          {watched && <p className="tvWatched"><Check /> Watched</p>}
          <div className="row">
            <button className="primary" autoFocus onClick={() => playVod(item.id)}><Play /> {canResume ? `Resume ${fmtDur(p.pos)}` : 'Play'}</button>
            {canResume && <button onClick={() => playVod(item.id, { startOver: true })}><RotateCcw /> Start over</button>}
            <a className="btnLike ghostLink" href={trailerUrl(entry.title, entry.year ?? meta?.year)} target="_blank" rel="noreferrer"><Film /> Trailer</a>
          </div>
          <div className="row">
            <button onClick={() => toggle('favorites', fav)}><Heart fill={fav ? 'currentColor' : 'none'} /> {fav ? 'Favorite' : 'Add to favorites'}</button>
            <button onClick={() => toggle('watchlist', wl)}>{wl ? <BookmarkCheck /> : <BookmarkPlus />} {wl ? 'In Library' : 'Save'}</button>
            <button onClick={() => markWatched(item.id, !p?.watched)}>{p?.watched ? <EyeOff /> : <Eye />} {p?.watched ? 'Mark unwatched' : 'Mark watched'}</button>
          </div>
        </div>
      </div>
      {similar}
    </Modal>
  );
}

/** The episode to offer first: in progress, else the one after the last watched, else the first. */
export function upNextEpisode(show: Show, progress: Record<string, VodProgress>): Channel | undefined {
  let lastWatched = -1;
  let latest: { i: number; at: number } | null = null;
  show.episodes.forEach((e, i) => {
    const p = progress[e.id];
    if (!p) return;
    if (p.watched) lastWatched = Math.max(lastWatched, i);
    else if (p.pos >= 30 && (!latest || p.at > latest.at)) latest = { i, at: p.at };
  });
  if (latest) return show.episodes[(latest as { i: number }).i];
  return show.episodes[lastWatched + 1] ?? show.episodes[0];
}

export function ShowDetails({ show, metaKey, onClose, onFilter, similar }: { show: Show; metaKey: string; onClose: () => void; onFilter?: (f: DetailFilter) => void; similar?: ReactNode }) {
  useEffect(() => prioritize([metaKey]), [metaKey]);
  const progress = useTv((s) => s.progress);
  const fav = useTv((s) => s.favorites.includes(show.key));
  const wl = useTv((s) => s.watchlist.includes(show.key));
  const meta = getMeta(metaKey);
  const nextUp = useMemo(() => upNextEpisode(show, progress), [show, progress]);
  const [season, setSeason] = useState(() => nextUp?.series?.season ?? show.seasons[0]?.season ?? 1);
  const eps = show.seasons.find((s) => s.season === season)?.episodes ?? [];
  const np = nextUp ? progress[nextUp.id] : undefined;
  const resuming = np && !np.watched && np.pos >= 30;
  const seasons = `${show.seasons.length} season${show.seasons.length === 1 ? '' : 's'}`;
  return (
    <Modal title={show.name} onClose={onClose} wide>
      <div className="tvDetails">
        <Hero meta={meta} poster={show.logo ?? meta?.poster} title={show.name} kind="series" sub={seasons} />
        <div className="tvDetailsBody">
          <MetaBlock meta={meta} kind="series" onFilter={onFilter} extra={[meta?.year ? String(meta.year) : undefined, seasons, `${show.episodes.length} episodes`]} />
          <div className="row">
            {nextUp && (
              <button className="primary" autoFocus onClick={() => playVod(nextUp.id)}>
                <Play /> {resuming ? `Resume ${epLabel(nextUp)}` : `Play ${epLabel(nextUp)}`}
              </button>
            )}
            <button onClick={() => toggleIn('favorites', show.key)}><Heart fill={fav ? 'currentColor' : 'none'} /> {fav ? 'Favorite' : 'Add to favorites'}</button>
            <button onClick={() => toggleIn('watchlist', show.key)}>{wl ? <BookmarkCheck /> : <BookmarkPlus />} {wl ? 'In Library' : 'Save'}</button>
            <a className="btnLike ghostLink" href={trailerUrl(show.name, meta?.year)} target="_blank" rel="noreferrer"><Film /> Trailer</a>
          </div>
          <div className="chips tvSeasons" role="tablist" aria-label="Seasons">
            {show.seasons.map((s) => (
              <button key={s.season} role="tab" aria-selected={s.season === season} className={s.season === season ? 'on' : ''} onClick={() => setSeason(s.season)}>Season {s.season}</button>
            ))}
          </div>
          <div className="tvEpisodes">
            {eps.map((e) => {
              const p = progress[e.id];
              return (
                <div key={e.id} className={`tvEpisode ${nextUp?.id === e.id ? 'next' : ''}`}>
                  <button className="tvEpisodePlay" onClick={() => playVod(e.id)} aria-label={`Play ${epLabel(e)}`}><Play /></button>
                  <div className="tvEpisodeText">
                    <b>{epLabel(e)} · {episodeName(e)}</b>
                    {p && !p.watched && p.dur > 0 && <div className="bar"><i style={{ width: `${pct(p) * 100}%` }} /></div>}
                  </div>
                  <button className="icon" title={p?.watched ? 'Mark unwatched' : 'Mark watched'} onClick={() => markWatched(e.id, !p?.watched)}>
                    {p?.watched ? <Check className="tvOk" /> : <Eye />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {similar}
    </Modal>
  );
}
