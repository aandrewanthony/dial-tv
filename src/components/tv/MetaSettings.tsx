import { useEffect, useState } from 'react';
import { Database, KeyRound, Lock, RefreshCw, Trash2 } from 'lucide-react';
import { getSecret, secretsAreEncrypted, setSecret } from '../../lib/secrets';
import { clearMeta, loadMeta, reloadTmdbKey, TMDB_SECRET, useVodMeta, type EnrichStatus } from '../../lib/vodMeta';

/** "Building… 4,210 of 13,674 checked · 1,950 matched" (empty once everything was checked). */
export function enrichLine(st: EnrichStatus, kind: 'movie' | 'series'): string {
  const s = kind === 'movie' ? st.movies : st.shows;
  if (!s.total) return '';
  const what = kind === 'movie' ? 'movies' : 'shows';
  const head = s.checked < s.total ? `Building details… ${s.checked.toLocaleString()} of ${s.total.toLocaleString()} ${what} checked` : `Details for ${s.matched.toLocaleString()} of ${s.total.toLocaleString()} ${what}`;
  const tail = s.checked < s.total ? ` · ${s.matched.toLocaleString()} matched` : '';
  return head + tail + (st.paused ? ` · ${st.paused} paused (offline?)` : '');
}

/** Settings → Sources: where movie & series details come from, the optional TMDB key, and a reset. */
export function MetaSettings() {
  const status = useVodMeta((s) => s.status);
  const [hasKey, setHasKey] = useState(false);
  const [val, setVal] = useState('');
  const [msg, setMsg] = useState<string>();
  useEffect(() => { void loadMeta(); void getSecret(TMDB_SECRET).then((k) => setHasKey(!!k)); }, []);
  const save = async (v: string | null) => {
    const ok = await setSecret(TMDB_SECRET, v);
    setMsg(ok ? (v ? 'Saved. Movies are looked up on TMDB from now on.' : 'Removed. Back to the free sources.') : 'Could not save the key.');
    setVal('');
    if (ok) setHasKey(!!v);
    await reloadTmdbKey();
  };
  const movie = enrichLine(status, 'movie');
  const series = enrichLine(status, 'series');
  return (
    <section className="panel">
      <h2><Database /> Movie &amp; series details</h2>
      <p className="muted">
        Playlists don’t say who directed or starred in a title, so Dial TV looks each one up once and keeps it on this device:
        series on <b>TVmaze</b>; movies on <b>Wikidata</b> and <b>Wikipedia</b> (director, cast, genres, summary, poster) and the <b>iTunes</b> catalog —
        no account needed. Only the cleaned title and year are sent. Lookups run slowly in the background, titles on screen first.
      </p>
      {(movie || series) && <p className="small">{[movie, series].filter(Boolean).join(' · ')}</p>}
      <h3 className="sectionTitle"><KeyRound /> TMDB (OPTIONAL — BEST FOR MOVIES)</h3>
      <p className="muted small">
        With a free TMDB API key, movies get full cast and crew, genres, plot, ratings and artwork. Create one at themoviedb.org → Settings → API, then paste the API key (or the read access token).
      </p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (val.trim()) void save(val.trim()); }}>
        <input className="field" type="password" autoComplete="off" aria-label="TMDB API key" placeholder={hasKey ? 'Key saved — paste a new one to replace it' : 'Paste your TMDB API key'} value={val} onChange={(e) => setVal(e.target.value)} />
        <button className="primary" disabled={!val.trim()}>Save key</button>
        {hasKey && <button type="button" className="ghost danger" onClick={() => void save(null)}><Trash2 /> Remove</button>}
      </form>
      <p className="small muted"><Lock /> {secretsAreEncrypted() ? 'Stored encrypted with your operating system’s keychain.' : 'Web version: stored in this browser’s local storage. The desktop app encrypts it with the OS keychain.'}</p>
      <div className="row">
        <button className="ghost" onClick={() => { if (confirm('Forget every looked-up title and start over? Details fill in again over time.')) void clearMeta().then(() => setMsg('Cleared. Looking titles up again.')); }}><RefreshCw /> Look everything up again</button>
      </div>
      {msg && <p className="small">{msg}</p>}
      <p className="small muted">Series data from TVmaze (CC BY-SA). Film data from Wikidata (CC0) and Wikipedia (CC BY-SA). {status.source === 'tmdb' ? 'This product uses the TMDB API but is not endorsed or certified by TMDB.' : ''}</p>
    </section>
  );
}
