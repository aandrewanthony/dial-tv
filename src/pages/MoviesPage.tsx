import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Bookmark, CalendarRange, Clapperboard, Clock3, Drama, FolderOpen, History, LayoutGrid, Megaphone, Search, Settings2, Sparkles, Tv, User, X, House, Play, Info, Languages,
} from 'lucide-react';
import { useApp } from '../store/app';
import { useTv, type VodProgress } from '../store/tv';
import { useRoute } from '../app/router';
import { buildLibrary, cleanName, epLabel, titleOf, type Show } from '../components/tv/library';
import { Poster } from '../components/tv/Poster';
import { VirtualGrid } from '../components/tv/VirtualGrid';
import { MovieDetails, ShowDetails, type DetailFilter } from '../components/tv/Details';
import { VodPlayerView, playVod } from '../components/tv/VodPlayer';
import { buildIndex, decadeOf, facets, type Facet, type MovieEntry } from '../components/tv/vodIndex';
import { GroupRail, type RailItem } from '../components/channels/GroupRail';
import { MetaSettings, enrichLine } from '../components/tv/MetaSettings';
import { Modal } from '../components/ui';
import { allImdbIds, getMeta, loadMeta, prioritize, setTargets, useVodMeta, type VodMeta } from '../lib/vodMeta';
import { ensureImdb, isPopular, loadPopular, popOf, relevance, useImdb } from '../lib/imdb';
import { inFilmography, loadFilmography, useFilmography } from '../lib/filmography';
import { normGenres } from '../lib/vodMeta';

/** Genres from the looked-up details, else from IMDb's popular list. */
const genresOf = (m: VodMeta | undefined, title: string, year: number | undefined, kind: 'm' | 's') =>
  m?.genres?.length ? m.genres : normGenres(popOf(title, year ?? m?.year, kind)?.genres ?? []);

type Tab = 'movies' | 'series';
type Sort = 'popular' | 'recent' | 'az' | 'year' | 'rating';
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const RECENT = 500;

/**
 * Movies & Series: the playlist's VOD library (#/movies), and the player view (#/movies/<id>).
 * `#/movies/browse:<rail key>` opens the library on a rail entry (e.g. browse:actor:Tom Hanks).
 */
export default function MoviesPage() {
  const { param } = useRoute();
  if (param && !param.startsWith('browse:')) return <VodPlayerView id={param} />;
  return <Library initial={param?.slice('browse:'.length)} />;
}

const inProgress = (p?: VodProgress) => !!p && !p.watched && p.pos >= 30;

function Library({ initial }: { initial?: string }) {
  const channels = useApp((s) => s.channels);
  const loading = useApp((s) => s.loadingSources);
  const progress = useTv((s) => s.progress);
  const favorites = useTv((s) => s.favorites);
  const watchlist = useTv((s) => s.watchlist);
  const metaVersion = useVodMeta((s) => s.version);
  const status = useVodMeta((s) => s.status);
  const lib = useMemo(() => buildLibrary(channels), [channels]);
  const idx = useMemo(() => buildIndex(lib), [lib]);
  const [tab, setTab] = useState<Tab>(() => (initial?.startsWith('series:') ? 'series' : lib.movies.length || !lib.shows.length ? 'movies' : 'series'));
  const [rail, setRail] = useState(() => initial?.replace(/^(movies|series):/, '') || 'home');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim().toLowerCase());
  // Most popular first (IMDb votes), so the mainstream titles lead and everything else follows.
  const [sort, setSort] = useState<Sort>('popular');
  const imdbVersion = useImdb((s) => s.version);
  useEffect(() => loadPopular(), []);
  // IMDb ratings for the ids found so far (downloaded about weekly; re-checked as lookups find more).
  useEffect(() => {
    const t = setTimeout(() => void ensureImdb(allImdbIds()), 3000);
    return () => clearTimeout(t);
  }, [metaVersion]);
  const [openMovie, setOpenMovie] = useState<MovieEntry | null>(null);
  const [openShow, setOpenShow] = useState<Show | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [folds, setFolds] = useState<Set<string>>(() => new Set(['sec:groups', 'sec:langs']));
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Look titles up in the background (once per library): the popular ones (on IMDb's list) first,
  // most-voted first, then the rest newest first — so posters and details fill in where it matters.
  useEffect(() => {
    void loadMeta();
    const movieRank = (e: MovieEntry) => popOf(e.title, e.year, 'm')?.v ?? 0;
    const showRank = (s: Show) => popOf(s.name, undefined, 's')?.v ?? 0;
    const shows = [...lib.shows].sort((a, b) => showRank(b) - showRank(a) || a.order - b.order);
    setTargets(
      [...idx.movies].sort((a, b) => movieRank(b) - movieRank(a) || a.order - b.order).map((e) => ({ key: e.key, title: e.title, year: e.year })),
      shows.map((s) => ({ key: idx.showKeyOf(s), name: s.name })),
    );
  }, [lib, idx, imdbVersion]);

  const showMeta = useCallback((s: Show) => getMeta(idx.showKeyOf(s)), [idx]);
  const showYear = (s: Show, m?: VodMeta) => {
    if (m?.year) return m.year;
    const ys = s.episodes.map((e) => e.year).filter((y): y is number => !!y);
    return ys.length ? Math.min(...ys) : undefined;
  };

  const favSet = useMemo(() => new Set([...favorites, ...watchlist]), [favorites, watchlist]);

  // ---------- facets (fill in as details arrive) ----------
  const movieFacets = useMemo(() => facets(idx.movies, (e) => ({ meta: getMeta(e.key), year: e.year, group: e.group, title: e.title }), 'movie'), [idx, metaVersion, imdbVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const showFacets = useMemo(() => facets(lib.shows, (s) => { const m = showMeta(s); return { meta: m, year: showYear(s, m), group: s.group, title: s.name }; }, 'series'), [lib, showMeta, metaVersion, imdbVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const fx = tab === 'movies' ? movieFacets : showFacets;

  // ---------- rail selection → predicate ----------
  const [railKind, railValue] = useMemo(() => {
    const i = rail.indexOf(':');
    return i < 0 ? [rail, ''] : [rail.slice(0, i), rail.slice(i + 1)];
  }, [rail]);
  // Actor / director: their whole filmography, matched against the library.
  useEffect(() => { if (railKind === 'actor' || (railKind === 'person' && tab === 'movies')) loadFilmography(railValue, railKind === 'actor' ? 'actor' : 'director'); }, [railKind, railValue, tab]);
  const films = useFilmography((st) => st.byPerson[`${railKind === 'actor' ? 'actor' : 'director'}:${railValue}`]);
  const filmList = Array.isArray(films) ? films : undefined;

  const metaMatches = (m: VodMeta | undefined, year: number | undefined, group: string, title: string, kind: 'm' | 's') => {
    switch (railKind) {
      case 'genre': return genresOf(m, title, year, kind).includes(railValue);
      case 'decade': return decadeOf(year ?? m?.year) === railValue;
      case 'person': return tab === 'movies' ? !!m?.directors?.includes(railValue) || inFilmography(filmList, title, year) : m?.network === railValue;
      case 'actor': return !!m?.cast?.includes(railValue) || inFilmography(filmList, title, year);
      case 'group': return group === railValue;
      case 'lang': return m?.lang === railValue;
      default: return true;
    }
  };

  const movieText = (e: MovieEntry) => {
    const m = getMeta(e.key);
    return `${e.title} ${e.year ?? ''} ${m?.directors?.join(' ') ?? ''} ${m?.cast?.join(' ') ?? ''}`.toLowerCase();
  };
  const showText = (s: Show) => {
    const m = showMeta(s);
    return `${s.name} ${m?.network ?? ''} ${m?.cast?.join(' ') ?? ''}`.toLowerCase();
  };

  const movies = useMemo(() => {
    if (tab !== 'movies') return [];
    let out: MovieEntry[];
    if (query) out = idx.movies.filter((e) => movieText(e).includes(query));
    else if (railKind === 'continue') {
      const at = (e: MovieEntry) => Math.max(0, ...e.versions.map((v) => (inProgress(progress[v.id]) ? progress[v.id].at : 0)));
      return idx.movies.filter((e) => at(e) > 0).sort((a, b) => at(b) - at(a));
    } else if (railKind === 'recent') return [...idx.movies].sort((a, b) => a.order - b.order).slice(0, RECENT);
    else if (railKind === 'mylist') out = idx.movies.filter((e) => e.versions.some((v) => favSet.has(v.id)));
    else out = railKind === 'all' ? idx.movies : idx.movies.filter((e) => metaMatches(getMeta(e.key), e.year, e.group, e.title, 'm'));
    const score = (e: MovieEntry) => getMeta(e.key)?.score ?? -1;
    if (sort === 'popular') out = [...out].sort((a, b) => relevance(getMeta(b.key), b.title, b.year) - relevance(getMeta(a.key), a.title, a.year) || a.order - b.order);
    else if (sort === 'az') out = [...out].sort((a, b) => collator.compare(a.title, b.title));
    else if (sort === 'year') out = [...out].sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.order - b.order);
    else if (sort === 'rating') out = [...out].sort((a, b) => score(b) - score(a) || a.order - b.order);
    else out = [...out].sort((a, b) => a.order - b.order);
    return out;
  }, [tab, idx, query, railKind, railValue, sort, progress, favSet, metaVersion, imdbVersion, films]); // eslint-disable-line react-hooks/exhaustive-deps

  const showLastAt = useCallback((s: Show) => Math.max(0, ...s.episodes.map((e) => progress[e.id]?.at ?? 0)), [progress]);
  const shows = useMemo(() => {
    if (tab !== 'series') return [];
    let out: Show[];
    if (query) out = lib.shows.filter((s) => showText(s).includes(query));
    else if (railKind === 'continue') return lib.shows.filter((s) => s.episodes.some((e) => inProgress(progress[e.id]) || progress[e.id]?.watched) && showLastAt(s) > 0).sort((a, b) => showLastAt(b) - showLastAt(a));
    else if (railKind === 'recent') return [...lib.shows].sort((a, b) => a.order - b.order).slice(0, RECENT);
    else if (railKind === 'mylist') out = lib.shows.filter((s) => favSet.has(s.key));
    else out = railKind === 'all' ? lib.shows : lib.shows.filter((s) => { const m = showMeta(s); return metaMatches(m, showYear(s, m), s.group, s.name, 's'); });
    const score = (s: Show) => showMeta(s)?.score ?? -1;
    if (sort === 'popular') out = [...out].sort((a, b) => relevance(showMeta(b), b.name, undefined, 's') - relevance(showMeta(a), a.name, undefined, 's') || a.order - b.order);
    else if (sort === 'az') out = [...out].sort((a, b) => collator.compare(a.name, b.name));
    else if (sort === 'year') out = [...out].sort((a, b) => (showYear(b, showMeta(b)) ?? 0) - (showYear(a, showMeta(a)) ?? 0) || a.order - b.order);
    else if (sort === 'rating') out = [...out].sort((a, b) => score(b) - score(a) || a.order - b.order);
    else out = [...out].sort((a, b) => a.order - b.order);
    return out;
  }, [tab, lib, query, railKind, railValue, sort, progress, favSet, showMeta, showLastAt, metaVersion, imdbVersion, films]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- rail ----------
  const continueCount = useMemo(() => (tab === 'movies'
    ? idx.movies.filter((e) => e.versions.some((v) => inProgress(progress[v.id]))).length
    : lib.shows.filter((s) => s.episodes.some((e) => inProgress(progress[e.id]) || progress[e.id]?.watched)).length), [tab, idx, lib, progress]);
  const myListCount = tab === 'movies' ? idx.movies.filter((e) => e.versions.some((v) => favSet.has(v.id))).length : lib.shows.filter((s) => favSet.has(s.key)).length;

  const railItems = useMemo(() => {
    const total = tab === 'movies' ? idx.movies.length : lib.shows.length;
    const items: RailItem[] = [
      { key: 'home', label: 'Home', count: 0, icon: <House /> },
      { key: 'all', label: tab === 'movies' ? 'All movies' : 'All series', count: total, icon: <LayoutGrid /> },
      { key: 'continue', label: 'Continue watching', count: continueCount, icon: <History />, dim: !continueCount && rail !== 'continue' },
      { key: 'recent', label: 'Recently added', count: Math.min(RECENT, total), icon: <Sparkles /> },
      { key: 'mylist', label: 'My List', count: myListCount, icon: <Bookmark /> },
    ];
    const section = (sec: string, title: string, list: Facet, prefix: string, icon: ReactNode, building: boolean) => {
      const open = !folds.has(sec);
      // A name picked from a details panel that isn't in the top list still shows (selected) here.
      const picked = rail.startsWith(prefix + ':') && !list.some(([k]) => `${prefix}:${k}` === rail) ? rail.slice(prefix.length + 1) : null;
      const rows: Facet = picked ? [[picked, -1], ...list] : list;
      if (!rows.length) {
        items.push({ key: `${sec}:empty`, label: building ? 'Building…' : 'None yet', count: 0, dim: true, section: title, sectionKey: sec, sectionOpen: open, headerOnly: !open });
        return;
      }
      if (!open) { items.push({ key: `${sec}:h`, label: '', count: 0, section: title, sectionKey: sec, sectionOpen: false, headerOnly: true }); return; }
      rows.forEach(([k, c], i) => items.push({
        key: `${prefix}:${k}`, label: k, count: c < 0 ? 0 : c, icon,
        ...(i === 0 ? { section: title, sectionKey: sec, sectionOpen: true } : {}),
      }));
    };
    const st = tab === 'movies' ? status.movies : status.shows;
    const building = st.checked < st.total;
    section('sec:genres', 'GENRES', fx.genres, 'genre', <Drama />, building);
    section('sec:decades', 'DECADES', fx.decades, 'decade', <CalendarRange />, false);
    section('sec:people', tab === 'movies' ? 'DIRECTORS' : 'NETWORKS', fx.people, 'person', tab === 'movies' ? <Megaphone /> : <Tv />, building);
    section('sec:actors', 'ACTORS', fx.actors, 'actor', <User />, building);
    section('sec:langs', 'LANGUAGES', fx.languages, 'lang', <Languages />, building);
    // Provider categories: only useful when a category holds more than one title.
    section('sec:groups', 'PLAYLIST CATEGORIES', fx.groups.filter(([, c]) => c > 1).slice(0, 80), 'group', <FolderOpen />, false);
    return items;
  }, [tab, idx, lib, fx, folds, rail, continueCount, myListCount, status]);

  const pickRail = (key: string) => {
    if (key.endsWith(':empty') || key.endsWith(':h')) return;
    setRail(key);
    setQ('');
    window.scrollTo({ top: 0 });
  };
  const toggleFold = (sec: string) => setFolds((f) => { const n = new Set(f); if (n.has(sec)) n.delete(sec); else n.add(sec); return n; });
  const onFilter = (f: DetailFilter) => {
    setOpenMovie(null);
    setOpenShow(null);
    const sec = f.kind === 'genre' ? 'sec:genres' : f.kind === 'person' ? 'sec:people' : 'sec:actors';
    setFolds((x) => { const n = new Set(x); n.delete(sec); return n; });
    pickRail(`${f.kind}:${f.value}`);
  };
  const switchTab = (t: Tab) => { setTab(t); setRail('home'); setQ(''); };

  const onVisibleMovies = useCallback((items: MovieEntry[]) => prioritize(items.map((e) => e.key)), []);
  const onVisibleShows = useCallback((items: Show[]) => prioritize(items.map((s) => idx.showKeyOf(s))), [idx]);

  if ((!lib.movies.length && !lib.shows.length) || (loading && !lib.shows.length && !lib.movies.length)) {
    return (
      <div className="empty">
        <Clapperboard />
        <b>{loading ? 'Loading your playlists…' : 'No movies or series yet'}</b>
        <p>Movies and series episodes from your playlists show up here (Xtream /movie/ and /series/ links, .mp4/.mkv files, tvg-type, or VOD groups). Live channels stay in Live TV.</p>
      </div>
    );
  }

  const movieCard = (e: MovieEntry) => {
    const m = getMeta(e.key);
    const pv = e.versions.map((v) => progress[v.id]).find((p) => p && (p.watched || p.pos > 0));
    return (
      <button className="tvCard" onClick={() => setOpenMovie(e)} title={e.title}>
        <Poster src={e.logo ?? m?.poster} title={e.title} sub={e.year ? String(e.year) : undefined} progress={pv?.dur ? pv.pos / pv.dur : undefined} watched={pv?.watched} fav={e.versions.some((v) => favorites.includes(v.id))} />
        <b>{e.title}</b>
        <small>{[e.year, m?.genres?.[0], m?.directors?.[0]].filter(Boolean).join(' · ') || e.group}</small>
      </button>
    );
  };
  const showCard = (s: Show) => {
    const m = showMeta(s);
    return (
      <button className="tvCard" onClick={() => setOpenShow(s)} title={s.name}>
        <Poster src={s.logo ?? m?.poster} title={s.name} kind="series" sub={`${s.seasons.length} season${s.seasons.length === 1 ? '' : 's'}`} fav={favorites.includes(s.key)} />
        <b>{s.name}</b>
        <small>{[m?.network, m?.genres?.[0], `${s.seasons.length} season${s.seasons.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</small>
      </button>
    );
  };

  const curLabel = query ? `Search “${q.trim()}”` : railItems.find((i) => i.key === rail)?.label ?? (railValue || 'All');
  const count = tab === 'movies' ? movies.length : shows.length;
  const line = enrichLine(status, tab === 'movies' ? 'movie' : 'series');
  const sortable = !['continue', 'recent', 'home'].includes(railKind) || !!query;

  return (
    <div className="tvLibrary">
      <div className={`vodLayout ${collapsed ? 'railCollapsed' : ''}`}>
        <div className="vodRail">
          <div className="chips vodTabs" role="tablist" aria-label="Library">
            <button role="tab" aria-selected={tab === 'movies'} className={tab === 'movies' ? 'on' : ''} onClick={() => switchTab('movies')}><Clapperboard /> Movies</button>
            <button role="tab" aria-selected={tab === 'series'} className={tab === 'series' ? 'on' : ''} onClick={() => switchTab('series')}><Tv /> Series</button>
          </div>
          <GroupRail
            items={railItems}
            value={query ? '' : rail}
            onChange={pickRail}
            onToggle={toggleFold}
            collapsed={collapsed}
            onCollapse={setCollapsed}
            onChoose={() => setSettingsOpen(true)}
            heading={tab === 'movies' ? 'MOVIES' : 'SERIES'}
            chooseLabel="Movie & series details"
            chooseIcon={<Settings2 />}
            allLabel={tab === 'movies' ? 'All movies' : 'All series'}
          />
        </div>
        <div className="vodMain">
          <div className="vodLibBar">
            <div className="lineupTitle">
              <b>{railKind === 'person' && !query ? (tab === 'movies' ? `Directed by ${railValue}` : `On ${railValue}`) : railKind === 'actor' && !query ? `With ${railValue}` : curLabel}</b>
              <small>{count.toLocaleString()} {tab === 'movies' ? `movie${count === 1 ? '' : 's'}` : `show${count === 1 ? '' : 's'}`}{line ? ` · ${line}` : ''}</small>
            </div>
            <label className="lineupSearch">
              <Search />
              <input className="field small" placeholder={tab === 'movies' ? 'Title, director or actor' : 'Show, network or actor'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search library" />
              {q && <button className="icon" onClick={() => setQ('')} aria-label="Clear search"><X /></button>}
            </label>
            <select className="field small" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort" disabled={!sortable} title={sortable ? 'Sort' : 'This list has its own order'}>
              <option value="popular">Most popular</option>
              <option value="recent">Recently added</option>
              <option value="az">Title A–Z</option>
              <option value="year">Year</option>
              <option value="rating">Rating</option>
            </select>
          </div>

          {!query && rail === 'home' && (
            <LibraryHome
              tab={tab}
              lib={lib}
              progress={progress}
              movies={idx.movies}
              shows={lib.shows}
              genres={fx.genres}
              people={fx.people}
              showMeta={showMeta}
              movieCard={movieCard}
              showCard={showCard}
              onMore={pickRail}
              onOpenMovie={setOpenMovie}
              onOpenShow={setOpenShow}
            />
          )}

          {(query || rail !== 'home') && tab === 'movies' && (movies.length
            ? <VirtualGrid label="Movies" items={movies} getKey={(e) => e.key} render={movieCard} onVisible={onVisibleMovies} />
            : <EmptyList rail={railKind} building={status.movies.checked < status.movies.total} />)}
          {(query || rail !== 'home') && tab === 'series' && (shows.length
            ? <VirtualGrid label="Series" items={shows} getKey={(s) => s.key} render={showCard} onVisible={onVisibleShows} />
            : <EmptyList rail={railKind} building={status.shows.checked < status.shows.total} />)}
          {sort === 'rating' && sortable && tab === 'movies' && status.source === 'free' && (
            <p className="small muted vodNote"><Clock3 /> Movie ratings come from TMDB — add a free key in <button className="link" onClick={() => setSettingsOpen(true)}>details settings</button>. Unrated titles are listed last.</p>
          )}
        </div>
      </div>

      {openMovie && <MovieDetails entry={openMovie} onClose={() => setOpenMovie(null)} onFilter={onFilter} />}
      {openShow && <ShowDetails show={openShow} metaKey={idx.showKeyOf(openShow)} onClose={() => setOpenShow(null)} onFilter={onFilter} />}
      {settingsOpen && <Modal title="Movie & series details" onClose={() => setSettingsOpen(false)} wide><MetaSettings /></Modal>}
    </div>
  );
}

function EmptyList({ rail, building }: { rail: string; building: boolean }) {
  if (rail === 'continue') return <p className="muted">Nothing in progress. Movies and episodes you start show up here.</p>;
  if (rail === 'mylist') return <p className="muted">Add movies and shows with ♥ or Watchlist in their details.</p>;
  return <p className="muted">{building ? 'Nothing here yet — details are still being looked up.' : 'Nothing matches.'}</p>;
}

/** Resume row above "All": the latest in-progress movies and episodes. */
function ContinueRow({ tab, lib, progress }: { tab: Tab; lib: ReturnType<typeof buildLibrary>; progress: Record<string, VodProgress> }) {
  const row = useMemo(() => Object.entries(progress)
    .filter(([id, p]) => inProgress(p) && lib.byId.get(id)?.kind === (tab === 'movies' ? 'movie' : 'series'))
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 24)
    .map(([id, p]) => ({ item: lib.byId.get(id)!, p })), [progress, lib, tab]);
  if (!row.length) return null;
  return (
    <section className="tvRowSection" aria-label="Continue watching">
      <h3 className="tvRowTitle"><History /> Continue watching</h3>
      <div className="tvRow">
        {row.map(({ item, p }) => (
          <button key={item.id} className="tvCard wide" onClick={() => playVod(item.id)} title={`Resume ${titleOf(item)}`}>
            <Poster src={item.logo} title={item.series?.show ?? titleOf(item)} kind={item.kind === 'series' ? 'series' : 'movie'} progress={p.dur ? p.pos / p.dur : 0.02} />
            <b>{item.series ? item.series.show : titleOf(item)}</b>
            <small>{item.series ? epLabel(item) : cleanName(item).year ?? ''}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

const ROW = 30;

/**
 * Plex-style library home: a featured title up top, then rows you scroll sideways — Continue
 * watching, Recently added, and one row per top genre (series: networks too). "See all" opens the
 * full grid for that row in the side list.
 */
function LibraryHome({ tab, lib, progress, movies, shows, genres, people, showMeta, movieCard, showCard, onMore, onOpenMovie, onOpenShow }: {
  tab: Tab;
  lib: ReturnType<typeof buildLibrary>;
  progress: Record<string, VodProgress>;
  movies: MovieEntry[];
  shows: Show[];
  genres: Facet;
  people: Facet;
  showMeta: (s: Show) => VodMeta | undefined;
  movieCard: (e: MovieEntry) => ReactNode;
  showCard: (s: Show) => ReactNode;
  onMore: (rail: string) => void;
  onOpenMovie: (e: MovieEntry) => void;
  onOpenShow: (s: Show) => void;
}) {
  const imdbVersion = useImdb((s) => s.version);
  const relM = (e: MovieEntry) => relevance(getMeta(e.key), e.title, e.year);
  const relS = (s: Show) => relevance(showMeta(s), s.name, undefined, 's');
  const popM = (e: MovieEntry) => isPopular(getMeta(e.key), e.title, e.year);
  const popS = (s: Show) => isPopular(showMeta(s), s.name, undefined, 's');
  // Everything is here; lists lead with the most relevant (popular on IMDb) titles.
  const recentMovies = useMemo(() => [...movies].sort((a, b) => a.order - b.order), [movies]);
  const recentShows = useMemo(() => [...shows].sort((a, b) => a.order - b.order), [shows]);
  const popularMovies = useMemo(() => [...movies].sort((a, b) => relM(b) - relM(a) || a.order - b.order), [movies, imdbVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const popularShows = useMemo(() => [...shows].sort((a, b) => relS(b) - relS(a) || a.order - b.order), [shows, imdbVersion, showMeta]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Recently added", mixed: the newest few hundred, the relevant ones first.
  const freshMovies = useMemo(() => (() => { const n = recentMovies.slice(0, 1500); const p = n.filter(popM); return p.length >= 12 ? p : n.slice(0, 400); })().sort((a, b) => relM(b) - relM(a) || a.order - b.order), [recentMovies, imdbVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const freshShows = useMemo(() => (() => { const n = recentShows.slice(0, 1500); const p = n.filter(popS); return p.length >= 12 ? p : n.slice(0, 400); })().sort((a, b) => relS(b) - relS(a) || a.order - b.order), [recentShows, imdbVersion, showMeta]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recommended: titles like the ones you watched (same director, genres, actors), well-known first;
  // with no history yet, the most famous titles in the library.
  const recommended = useMemo(() => {
    const touched = Object.entries(progress).filter(([, p]) => p.pos > 60 || p.watched).map(([id]) => lib.byId.get(id)).filter(Boolean);
    const g = new Map<string, number>(), d = new Map<string, number>(), c = new Map<string, number>();
    const seen = new Set<string>();
    for (const it of touched) {
      const showKey = it!.series ? lib.showOf.get(it!.id) : undefined;
      const sh = showKey ? lib.showByKey.get(showKey) : undefined;
      const m = sh ? showMeta(sh) : getMeta(movies.find((e) => e.versions.some((v) => v.id === it!.id))?.key ?? '');
      seen.add(showKey ?? it!.id);
      for (const x of m?.genres ?? []) g.set(x, (g.get(x) ?? 0) + 1);
      for (const x of m?.directors ?? []) d.set(x, (d.get(x) ?? 0) + 1);
      for (const x of (m?.cast ?? []).slice(0, 6)) c.set(x, (c.get(x) ?? 0) + 1);
    }
    const score = (m: VodMeta | undefined, title: string, year: number | undefined, kind: 'm' | 's') => {
      let sc = relevance(m, title, year, kind) / 3;
      for (const x of genresOf(m, title, year, kind)) sc += (g.get(x) ?? 0) * 2;
      for (const x of m?.directors ?? []) sc += (d.get(x) ?? 0) * 5;
      for (const x of (m?.cast ?? []).slice(0, 8)) sc += c.get(x) ?? 0;
      return sc;
    };
    if (tab === 'movies') {
      return popularMovies.slice(0, 2000).filter((e) => !e.versions.some((v) => seen.has(v.id) || progress[v.id]?.watched)).map((e) => ({ e, sc: score(getMeta(e.key), e.title, e.year, 'm') }))
        .sort((a, b) => b.sc - a.sc).slice(0, ROW).map((x) => x.e);
    }
    return popularShows.slice(0, 1500).filter((s) => !seen.has(s.key)).map((s) => ({ s, sc: score(showMeta(s), s.name, undefined, 's') })).sort((a, b) => b.sc - a.sc).slice(0, ROW).map((x) => x.s);
  }, [tab, progress, lib, movies, popularMovies, popularShows, showMeta]);
  const hasHistory = Object.values(progress).some((p) => p.pos > 60 || p.watched);

  // Featured: the newest title that has artwork and a plot (falls back to the newest one).
  const featured = useMemo(() => {
    if (tab === 'movies') {
      const e = [...(recommended as MovieEntry[]), ...freshMovies.slice(0, 60)].find((x) => { const m = getMeta(x.key); return (m?.backdrop || m?.poster) && m?.plot; }) ?? freshMovies[0] ?? popularMovies[0];
      return e ? { kind: 'movie' as const, e, m: getMeta(e.key) } : undefined;
    }
    const s = [...(recommended as Show[]), ...freshShows.slice(0, 60)].find((x) => { const m = showMeta(x); return (m?.backdrop || m?.poster || x.logo) && m?.plot; }) ?? freshShows[0] ?? popularShows[0];
    return s ? { kind: 'show' as const, s, m: showMeta(s) } : undefined;
  }, [tab, freshMovies, freshShows, showMeta, recommended]);

  const rows: { title: string; more: string; items: ReactNode[] }[] = [];
  const recTitle = hasHistory ? 'Recommended for you' : tab === 'movies' ? 'Popular movies' : 'Popular shows';
  if (tab === 'movies') {
    if (recommended.length >= 3) rows.push({ title: recTitle, more: 'all', items: (recommended as MovieEntry[]).map((e) => <div key={e.key}>{movieCard(e)}</div>) });
    if (hasHistory) rows.push({ title: 'Popular movies', more: 'all', items: popularMovies.slice(0, ROW).map((e) => <div key={e.key}>{movieCard(e)}</div>) });
    rows.push({ title: 'Recently added', more: 'recent', items: freshMovies.slice(0, ROW).map((e) => <div key={e.key}>{movieCard(e)}</div>) });
    const top = popularMovies.filter((e) => { const m = getMeta(e.key); const r = m?.imdb ? useImdb.getState().ratings.get(m.imdb) : undefined; return !!r && r.r >= 7.3 && r.v >= 25000; }).sort((a, b) => (useImdb.getState().ratings.get(getMeta(b.key)!.imdb!)!.r) - (useImdb.getState().ratings.get(getMeta(a.key)!.imdb!)!.r)).slice(0, ROW);
    if (top.length >= 3) rows.push({ title: 'Top rated on IMDb', more: 'all', items: top.map((e) => <div key={e.key}>{movieCard(e)}</div>) });
    for (const [g] of genres.slice(0, 8)) {
      const items = popularMovies.filter((e) => popM(e) && genresOf(getMeta(e.key), e.title, e.year, 'm').includes(g)).slice(0, ROW);
      if (items.length >= 3) rows.push({ title: g, more: `genre:${g}`, items: items.map((e) => <div key={e.key}>{movieCard(e)}</div>) });
    }
  } else {
    if (recommended.length >= 3) rows.push({ title: recTitle, more: 'all', items: (recommended as Show[]).map((s) => <div key={s.key}>{showCard(s)}</div>) });
    if (hasHistory) rows.push({ title: 'Popular shows', more: 'all', items: popularShows.slice(0, ROW).map((s) => <div key={s.key}>{showCard(s)}</div>) });
    rows.push({ title: 'Recently added', more: 'recent', items: freshShows.slice(0, ROW).map((s) => <div key={s.key}>{showCard(s)}</div>) });
    for (const [n] of people.slice(0, 4)) {
      const items = popularShows.filter((s) => showMeta(s)?.network === n).slice(0, ROW);
      if (items.length >= 3) rows.push({ title: `On ${n}`, more: `person:${n}`, items: items.map((s) => <div key={s.key}>{showCard(s)}</div>) });
    }
    for (const [g] of genres.slice(0, 6)) {
      const items = popularShows.filter((s) => popS(s) && genresOf(showMeta(s), s.name, undefined, 's').includes(g)).slice(0, ROW);
      if (items.length >= 3) rows.push({ title: g, more: `genre:${g}`, items: items.map((s) => <div key={s.key}>{showCard(s)}</div>) });
    }
  }

  const fm = featured?.m;
  const art = fm?.backdrop ?? fm?.poster ?? (featured?.kind === 'show' ? featured.s.logo : featured?.e.logo);
  const title = featured ? (featured.kind === 'movie' ? featured.e.title : featured.s.name) : '';
  const year = featured?.kind === 'movie' ? featured.e.year ?? fm?.year : fm?.year;
  return (
    <div className="libHome">
      {featured && (
        <section className="libHero" style={art ? { ['--hero' as string]: `url("${art.replace(/"/g, '%22')}")` } : undefined}>
          <div className="libHeroText">
            <small>{tab === 'movies' ? 'NEW IN MOVIES' : 'NEW IN SERIES'}</small>
            <h2>{title}</h2>
            <p className="libHeroMeta">{[year, fm?.rated, fm?.runtime ? `${fm.runtime} min` : undefined, fm?.genres?.slice(0, 2).join(' · '), featured.kind === 'show' ? fm?.network : fm?.directors?.[0]].filter(Boolean).join('  ·  ')}</p>
            {fm?.plot && <p className="libHeroPlot">{fm.plot}</p>}
            <div className="row">
              {featured.kind === 'movie'
                ? <button className="primary" onClick={() => playVod(featured.e.versions[0].id)}><Play /> Play</button>
                : <button className="primary" onClick={() => featured.s.episodes[0] && playVod(featured.s.episodes[0].id)}><Play /> Play S1 E1</button>}
              <button onClick={() => (featured.kind === 'movie' ? onOpenMovie(featured.e) : onOpenShow(featured.s))}><Info /> More info</button>
            </div>
          </div>
        </section>
      )}
      <ContinueRow tab={tab} lib={lib} progress={progress} />
      {rows.map((r) => (
        <section key={r.title} className="tvRowSection" aria-label={r.title}>
          <h3 className="tvRowTitle">{r.title}<button className="link" onClick={() => onMore(r.more)}>See all ›</button></h3>
          <div className="tvRow libRow">{r.items}</div>
        </section>
      ))}
      {rows.length <= 1 && <p className="muted small">Genre rows appear as movie and show details are looked up.</p>}
    </div>
  );
}
