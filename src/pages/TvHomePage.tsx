import { useEffect, useMemo } from 'react';
import { Heart, Play } from 'lucide-react';
import { useApp } from '../store/app';
import { setChannelPrefs } from '../store/channelPrefs';
import { useTv } from '../store/tv';
import { navigate } from '../app/router';
import { useOrganized, isFavorite, isOrg } from '../components/channels/useOrganized';
import { useProviderCategories } from '../components/channels/useCategories';
import { nowNext } from '../components/tv/personal';
import { ChannelMark, fmtTime, useNow } from '../components/ui';
import { AddPlaylist } from '../components/AddPlaylist';
import type { Channel } from '../types';
import { buildLibrary } from '../components/tv/library';
import { buildIndex } from '../components/tv/vodIndex';
import { Poster } from '../components/tv/Poster';
import { getMeta } from '../lib/vodMeta';
import { loadPopular, popOf, useImdb } from '../lib/imdb';
import { sessionPick } from '../lib/shuffle';

/** Big networks people tune to first — used to pick the "On now" row after your favorites. */
const BIG = /^(espn|abc|nbc|cbs|fox|cnn|msnbc|fox news|cnbc|hbo|amc|tnt|tbs|usa|fx|bravo|hgtv|food|discovery|history|comedy central|nickelodeon|disney|cartoon|showtime|starz|cinemax|a&e|tlc|syfy|paramount|ifc|bet|mtv|vh1|travel|nat ?geo|national geographic|freeform|lifetime|hallmark|pbs|tcm|e!)\b/i;

const nameOf = (c: Channel) => (isOrg(c) ? c.displayName : c.name);

/**
 * Dial TV home: regular TV. Continue watching, favorites, and the provider's own categories as
 * tiles (the same groups as the provider's panel: "US Sports", "USA Premium", "NFL"…).
 */
export default function TvHomePage() {
  const { live, org } = useOrganized();
  const categories = useProviderCategories(live, org);
  const favorites = useApp((s) => s.favorites);
  const lastId = useApp((s) => s.lastChannelId ?? s.currentId);
  const programs = useApp((s) => s.programs);
  const loading = useApp((s) => s.loadingSources);
  const playlistError = useApp((s) => s.playlists.find((p) => p.error)?.error);
  const personal = useTv((s) => s.personal);
  const durations = useTv((s) => s.durations);
  const now = useNow(30_000);
  const ctx = useMemo(() => ({ programs, personal, durations }), [programs, personal, durations]);

  const last = useMemo(() => (lastId ? live.find((c) => c.id === lastId || c.memberIds.includes(lastId)) : undefined), [live, lastId]);
  const favs = useMemo(() => live.filter((c) => isFavorite(favorites, c)).slice(0, 12), [live, favorites]);

  const watch = (id: string) => { useApp.getState().tune(id); navigate('watch'); };

  // On now: favorites first, then the big networks, each with what's on.
  const onNow = useMemo(() => {
    const seen = new Set<string>();
    const out: typeof live = [];
    for (const c of [...favs, ...live.filter((c) => BIG.test(nameOf(c).replace(/^(us|usa)[:|\s-]+/i, '')))]) {
      const k = nameOf(c).toLowerCase().replace(/\s*(hd|fhd|uhd|4k|east|west|\(.*\))\s*/g, '').trim();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
      if (out.length >= 14) break;
    }
    return out;
  }, [favs, live]);

  // Popular movies and shows in the library (IMDb's popular list).
  const channels = useApp((s) => s.channels);
  const imdbVersion = useImdb((s) => s.version);
  useEffect(() => loadPopular(), []);
  const lib = useMemo(() => buildLibrary(channels), [channels]);
  const idx = useMemo(() => buildIndex(lib), [lib]);
  const popMovies = useMemo(() => idx.movies.map((e) => ({ e, v: popOf(e.title, e.year, 'm', e.imdb)?.v ?? 0 })).filter((x) => x.v).sort((a, b) => b.v - a.v).map((x) => x.e), [idx, imdbVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const popShows = useMemo(() => lib.shows.map((s) => ({ s, v: popOf(s.name, undefined, 's')?.v ?? 0 })).filter((x) => x.v).sort((a, b) => b.v - a.v).map((x) => x.s), [lib, imdbVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const openCategory = (name: string) => { setChannelPrefs({ railGroup: `cat:${name}` }); navigate('watch'); };

  if (!live.length) {
    return (
      <div className="panel welcome">
        <h2>Welcome to Dial TV</h2>
        <p className="muted">Add your TV provider’s playlist link or Xtream login to see your channels, organized just like your provider’s categories.</p>
        {loading ? <p className="muted">Loading playlist…</p> : <AddPlaylist />}
        {playlistError && <p className="err">{playlistError}</p>}
      </div>
    );
  }

  const lastNow = last ? nowNext(last.id, now, ctx).now : undefined;
  return (
    <div className="tvHome">
      {last && (
        <button className="tvContinue" onClick={() => watch(last.id)}>
          <ChannelMark channel={last} size={56} />
          <span className="tvContinueText">
            <small>Continue watching</small>
            <b>{nameOf(last)}</b>
            {lastNow && <span>{lastNow.title} · until {fmtTime(lastNow.end)}</span>}
          </span>
          <span className="tvContinuePlay"><Play /></span>
        </button>
      )}

      {false && onNow.length > 0 && (
        <section className="homeRow">
          <div className="homeRowHead"><h3>On now</h3><button className="link" onClick={() => navigate('guide')}>Guide</button></div>
          <div className="rowScroll">
            {onNow.map((c) => {
              const np = nowNext(c.id, now, ctx).now;
              const pct = np ? Math.min(100, Math.max(0, ((now - np.start) / (np.end - np.start)) * 100)) : 0;
              return (
                <button key={c.id} className="liveCard" onClick={() => watch(c.id)}>
                  <span className="liveCardLogo"><ChannelMark channel={c} size={64} /></span>
                  <b>{np?.title ?? nameOf(c)}</b>
                  <small>{np ? `${nameOf(c)} · until ${fmtTime(np.end)}` : 'Live'}</small>
                  {np && <i className="liveCardBar"><i style={{ width: `${pct}%` }} /></i>}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {popMovies.length >= 4 && (
        <section className="homeRow">
          <div className="homeRowHead"><h3>Popular movies</h3><button className="link" onClick={() => navigate('movies')}>See all</button></div>
          <div className="rowScroll">
            {sessionPick(popMovies, (e) => e.key, 18, 80).map((e) => (
              <button key={e.key} className="tvCard" onClick={() => navigate('movies', `browse:open:${e.key}`)}>
                <Poster src={e.logo ?? getMeta(e.key)?.poster} title={e.title} />
                <b>{e.title}</b><small>{e.year ?? ''}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      {popShows.length >= 4 && (
        <section className="homeRow">
          <div className="homeRowHead"><h3>Popular shows</h3><button className="link" onClick={() => navigate('shows')}>See all</button></div>
          <div className="rowScroll">
            {sessionPick(popShows, (sh) => sh.key, 18, 60).map((sh) => (
              <button key={sh.key} className="tvCard" onClick={() => navigate('shows', `browse:open:${sh.key}`)}>
                <Poster src={sh.logo ?? getMeta(idx.showKeyOf(sh))?.poster} title={sh.name} kind="series" />
                <b>{sh.name}</b><small>{sh.seasons.length} season{sh.seasons.length === 1 ? '' : 's'}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      {favs.length > 0 && (
        <section className="homeRow">
          <div className="homeRowHead"><h3>Favorite channels</h3><button className="link" onClick={() => navigate('channels')}>Edit</button></div>
          <div className="rowScroll">
            {favs.map((c) => (
              <button key={c.id} className="chanTile" onClick={() => watch(c.id)} title={nameOf(c)}>
                <ChannelMark channel={c} size={56} />
                <small>{nameOf(c)}</small>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="homeRow">
        <div className="homeRowHead"><h3>Channel categories</h3></div>
        <div className="catChips">
          {categories.map((cat) => (
            <button key={cat.name} onClick={() => openCategory(cat.name)}>{cat.name}<small>{cat.ids.length.toLocaleString()}</small></button>
          ))}
        </div>
      </section>
    </div>
  );
}
