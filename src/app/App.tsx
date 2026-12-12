import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CircleDot, CalendarDays, CalendarClock, Clapperboard, Gamepad2, Grid2x2, Home, ListVideo, Lock, Radio, Search, Settings, Shield, Ticket, Trophy, Tv, X, Flame, Bell, Zap, LayoutGrid, MonitorPlay,
} from 'lucide-react';
import { navigate, sectionOf, SPORTS_ROUTES, useRoute, type Route, type Section } from './router';
import { lockedSet, orderedChannels, sha256, showScore, useApp } from '../store/app';
import { useEngine } from '../hooks/useEngine';
import { dvrBridge, initDvr, useDvr } from '../lib/dvr';
import { initRecRules } from '../lib/dvrRules';
import { startDeadChecker } from '../lib/deadChecker';
import { useStartRoute } from '../components/tv/StartUp';
import { setGuideAccess } from '../lib/gameChannels';
import { programsByChannel } from '../store/app';

// Game → channel matching reads the TV guide (lib/gameChannels.ts).
setGuideAccess(() => programsByChannel(useApp.getState().programs));
import { SearchPalette } from '../components/SearchPalette';
import { Modal } from '../components/ui';
import { clutchInfo } from '../lib/sports';
import { Onboarding, useOnboardingGate } from '../components/sports/Onboarding';
import HomePage from '../pages/HomePage';
import WatchPage from '../pages/WatchPage';
import { useRemoteCommands } from '../lib/remote';

const GuidePage = lazy(() => import('../pages/GuidePage'));
const SportsPage = lazy(() => import('../pages/SportsPage'));
const FantasyPage = lazy(() => import('../pages/FantasyPage'));
const BetsPage = lazy(() => import('../pages/BetsPage'));
const MoviesPage = lazy(() => import('../pages/MoviesPage'));
const LibraryPage = lazy(() => import('../pages/LibraryPage'));
const ChannelsPage = lazy(() => import('../pages/ChannelsPage'));
const TeamsPage = lazy(() => import('../pages/TeamsPage'));
const MultiviewPage = lazy(() => import('../pages/MultiviewPage'));
const SchedulePage = lazy(() => import('../pages/SchedulePage'));
const SettingsPage = lazy(() => import('../pages/SettingsPage'));
const RecordingsPage = lazy(() => import('../pages/RecordingsPage'));
const TvHomePage = lazy(() => import('../pages/TvHomePage'));

// Top bar: the everyday places, like a TV app. Everything else lives in the More menu.
const TABS: [Route, string][] = [
  ['tv', 'Home'],
  ['watch', 'Live TV'],
  ['guide', 'Guide'],
  ['movies', 'Movies'],
  ['shows', 'Shows'],
  ['library', 'Library'],
];
const SPORTS_TABS: [Route, string][] = [
  ['sportswatch', 'Watch'],
  ['home', 'Game Day'],
  ['sports', 'Scores'],
  ['sportsmulti', 'Multiview'],
  ['teams', 'My Teams'],
  ['fantasy', 'Fantasy'],
  ['bets', 'Bets'],
];
const MORE: [Route, typeof Tv, string][] = [
  ['recordings', CircleDot, 'Recordings'],
  ['channels', ListVideo, 'My Channels'],
  ['multiview', Grid2x2, 'Multiview'],
  ['schedule', CalendarClock, 'Smart Schedule'],
  ['settings', Settings, 'Settings'],
];

/** Remote commands open Live TV when they arrive on another page. */
const openWatch = () => navigate('watch');

export default function App() {
  useEngine();
  useEffect(() => { initDvr(); initRecRules(); }, []);
  useEffect(() => startDeadChecker(), []);
  useStartRoute(useApp((s) => s.channels.length > 0));
  const { route } = useRoute();
  useRemoteCommands(openWatch, route === 'watch' || route === 'sportswatch');
  const hydrated = useApp((s) => s.hydrated);
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  const searchOpen = useApp((s) => s.searchOpen);
  const density = useApp((s) => s.settings.density);
  const accent = useApp((s) => s.settings.accent);
  const theater = useApp((s) => s.theater);
  // Store may expose a storage failure (IndexedDB unreadable); typed loosely so this works either way.
  const storageError = useApp((s) => (s as { storageError?: string }).storageError);
  const recCount = useDvr((s) => s.recordings.filter((r) => r.status === 'recording').length);
  const liveCount = useApp((s) => Object.values(s.games).filter((g) => g.state === 'in').length);

  // First-run sports onboarding: shown on Game Day (the Sports landing page) until done or skipped.
  const onboarding = useOnboardingGate(route);
  useGlobalKeys(route);

  const theme = useApp((s) => s.settings.theme);
  const resolved = useResolvedTheme(theme);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    try { localStorage.setItem('dialtv.theme', resolved); } catch { /* pre-paint hint only */ }
    // A near-white accent disappears on the light theme; use near-black there instead.
    root.style.setProperty('--accent', resolved === 'light' && isPale(accent) ? '#15181e' : accent);
  }, [accent, resolved]);

  // Remember which section you were in when on a shared page (Schedule / Settings).
  const [section, setSection] = useState<Section>(() => sectionOf(route) ?? 'tv');
  useEffect(() => { const s = sectionOf(route); if (s) setSection(s); }, [route]);

  return (
    <div className={`app ${density} ${theater && (route === 'watch' || route === 'sportswatch') ? 'theater' : ''}`}>
      <header className="topbar">
        <button className="brand" onClick={() => navigate('tv')} aria-label="Dial TV home"><Radio />DIAL<span>TV</span></button>
        <nav className="tabs" aria-label="Main">
          {TABS.map(([id, label]) => (
            <button key={id} className={route === id ? 'on' : ''} aria-current={route === id ? 'page' : undefined} onClick={() => navigate(id)}>{label}</button>
          ))}
          <button className={`sportsTab ${section === 'sports' ? 'on' : ''}`} aria-current={section === 'sports' ? 'page' : undefined} onClick={() => navigate('sportswatch')}>
            Sports{liveCount > 0 && <em className="liveDot" title={`${liveCount} live`}>{liveCount}</em>}
          </button>
        </nav>
        <div className="topRight">
          {recCount > 0 && <button className="icon recNow" onClick={() => navigate('recordings')} title="Recording now"><CircleDot /> {recCount}</button>}
          <button className="icon" onClick={() => useApp.setState({ searchOpen: true })} aria-label="Search" title="Search (Ctrl K)"><Search /></button>
          <MoreMenu route={route} />
        </div>
      </header>
      {section === 'sports' && SPORTS_ROUTES.includes(route) && (
        <nav className="subtabs" aria-label="Sports">
          {SPORTS_TABS.map(([id, label]) => (
            <button key={id} className={route === id ? 'on' : ''} onClick={() => navigate(id)}>
              {label}{id === 'sports' && liveCount > 0 && <em className="badge">{liveCount}</em>}
            </button>
          ))}
        </nav>
      )}
      <main>
        {storageError && <div className="banner warn storageBanner" role="alert"><AlertTriangle /> {storageError}</div>}
        {!hydrated ? <div className="loadingPage">Loading…</div> : (
          <Suspense fallback={<div className="loadingPage">Loading…</div>}>
            {route === 'home' && <HomePage />}
            {route === 'tv' && <TvHomePage />}
            {route === 'watch' && <WatchPage key="tv" mode="tv" />}
            {route === 'sportswatch' && <WatchPage key="sports" mode="sports" />}
            {route === 'guide' && <GuidePage />}
            {route === 'sports' && <SportsPage />}
            {route === 'fantasy' && <FantasyPage />}
            {route === 'bets' && <BetsPage />}
            {route === 'movies' && <MoviesPage key="movies" kind="movies" />}
            {route === 'shows' && <MoviesPage key="shows" kind="series" />}
            {route === 'library' && <LibraryPage />}
            {route === 'recordings' && <RecordingsPage />}
            {route === 'channels' && <ChannelsPage />}
            {route === 'teams' && <TeamsPage />}
            {route === 'multiview' && <MultiviewPage key="tv" />}
            {route === 'sportsmulti' && <MultiviewPage key="sports" sports />}
            {route === 'schedule' && <SchedulePage />}
            {route === 'settings' && <SettingsPage />}
          </Suspense>
        )}
      </main>
      {onboarding && <Onboarding />}
      {searchOpen && <SearchPalette />}
      <LockGate />
      <ShortcutHelp />
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <div className="tIcon">{t.kind === 'clutch' ? <Flame /> : t.kind === 'reminder' ? <Bell /> : t.kind === 'redzone' ? <Zap /> : null}</div>
            <div className="tBody"><b>{t.title}</b>{t.body && <span>{t.body}</span>}</div>
            {t.action && <button onClick={() => { t.action!.run(); if (location.hash !== '#/watch' && location.hash !== '#/multiview') navigate('watch'); dismiss(t.id); }}>{t.action.label}</button>}
            <button className="icon" onClick={() => dismiss(t.id)} aria-label="Dismiss"><X /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Channel number entry, channel up/down, last channel, and page shortcuts. */
function useGlobalKeys(route: Route) {
  useEffect(() => {
    let digits = '';
    let digitTimer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useApp.setState({ searchOpen: true });
        return;
      }
      if (t?.closest?.('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (useApp.getState().searchOpen) return;
      const s = useApp.getState();
      const go = (id?: string) => {
        if (!id) return;
        // On Multiview the channel goes into a tile (first empty, else the focused one).
        if (route === 'multiview' || route === 'sportsmulti') { window.dispatchEvent(new CustomEvent('dial:mvtune', { detail: id })); return; }
        s.tune(id);
        if (route !== 'watch') navigate('watch');
      };
      const zap = (d: number) => {
        const list = orderedChannels(s);
        const idx = list.findIndex((c) => c.id === s.currentId);
        go(list[(idx + d + list.length) % list.length]?.id);
      };
      if (/^[0-9]$/.test(e.key)) {
        digits += e.key;
        clearTimeout(digitTimer);
        useApp.setState((st) => ({ toasts: [...st.toasts.filter((x) => x.id !== 'chnum'), { id: 'chnum', kind: 'info', title: `CH ${digits}` }] }));
        digitTimer = setTimeout(() => {
          const typed = digits;
          const app = useApp.getState();
          const ch = orderedChannels(app).find((c) => String(c.number) === typed);
          app.dismissToast('chnum');
          digits = '';
          if (ch) go(ch.id);
          else app.toast({ kind: 'error', title: `CH ${typed} not found`, ttl: 3000 });
        }, 1200);
        return;
      }
      switch (e.key) {
        case 'ArrowUp':
        case 'PageUp':
          if (route === 'watch' || route === 'sportswatch') { e.preventDefault(); zap(-1); }
          break;
        case 'ArrowDown':
        case 'PageDown':
          if (route === 'watch' || route === 'sportswatch') { e.preventDefault(); zap(1); }
          break;
        case 'l': go(s.prevChannelId); break;
        case 'g': navigate('guide'); break;
        case 's': navigate('sports'); break;
        case 'h': navigate('home'); break;
        case 'v': navigate('multiview'); break;
        case '?': window.dispatchEvent(new Event('dial:help')); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [route]);
}

function ShortcutHelp() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen((o) => !o);
    window.addEventListener('dial:help', on);
    return () => window.removeEventListener('dial:help', on);
  }, []);
  if (!open) return null;
  const rows: [string, string][] = [
    ['0–9', 'Type a channel number'], ['↑ / ↓', 'Channel up / down (Watch)'], ['L', 'Last channel'],
    ['Space / K', 'Play / pause'], ['M', 'Mute'], ['F', 'Fullscreen'], ['T', 'Theater mode'], ['P', 'Picture-in-picture'],
    ['I', 'Stream health'], ['[ / ]', 'Volume down / up'], ['G', 'Guide (over live TV on Live TV)'], ['B / Enter', 'Channel info banner (Live TV)'], ['← / →', 'Skip 10 s in movies (Shift: 30 s)'], ['S', 'Scores'], ['H', 'Game Day'], ['V', 'Multiview'], ['Ctrl K', 'Search'],
  ];
  return (
    <Modal title="Keyboard shortcuts" onClose={() => setOpen(false)}>
      <div className="keys">{rows.map(([k, d]) => <div key={k}><kbd>{k}</kbd><span>{d}</span></div>)}</div>
    </Modal>
  );
}

/** Parental lock: tuning to a locked channel requires the PIN once per session. */
function LockGate() {
  const currentId = useApp((s) => s.currentId);
  const locked = useApp((s) => s.settings.locked);
  const pinHash = useApp((s) => s.settings.lockPin);
  const unlocked = useApp((s) => s.unlocked);
  const [pin, setPin] = useState('');
  const [bad, setBad] = useState(false);
  const lockedIds = useApp((s) => lockedSet(s));
  const blocked = !!pinHash && !unlocked && !!currentId && lockedIds.has(currentId);
  if (!blocked) return null;
  const leave = () => {
    const s = useApp.getState();
    const safe = orderedChannels(s).find((c) => !lockedIds.has(c.id));
    const id = s.prevChannelId && !lockedIds.has(s.prevChannelId) ? s.prevChannelId : safe?.id;
    // lastChannelId too, so the next launch doesn't reopen the locked channel.
    useApp.setState({ currentId: id, lastChannelId: id });
  };
  return (
    <Modal title="Channel locked" onClose={leave}>
      <form className="pinForm" onSubmit={async (e) => {
        e.preventDefault();
        if ((await sha256(pin)) === pinHash) useApp.setState({ unlocked: true });
        else { setBad(true); setPin(''); }
      }}>
        <Lock />
        <p>Enter the parental PIN to watch this channel.</p>
        <input autoFocus type="password" inputMode="numeric" value={pin} onChange={(e) => { setPin(e.target.value); setBad(false); }} aria-label="PIN" />
        {bad && <small className="err">Wrong PIN</small>}
        <div className="row"><button type="button" className="ghost" onClick={leave}>Cancel</button><button className="primary">Unlock</button></div>
      </form>
    </Modal>
  );
}

/** The theme to show: the setting, or the operating system's preference for "system". */
function useResolvedTheme(theme: 'dark' | 'light' | 'system'): 'dark' | 'light' {
  const query = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : undefined;
  const [osLight, setOsLight] = useState(() => !!query?.matches);
  useEffect(() => {
    if (!query) return;
    const on = () => setOsLight(query.matches);
    query.addEventListener?.('change', on);
    return () => query.removeEventListener?.('change', on);
  }, [query?.media]); // eslint-disable-line react-hooks/exhaustive-deps
  if (theme === 'system') return osLight ? 'light' : 'dark';
  return theme ?? 'dark';
}

/** Very light colour (e.g. the white accent swatch). */
function isPale(hex: string) {
  const m = /^#([0-9a-f]{6})/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 200;
}

/** The More menu: Recordings, My Channels, Multiview, Smart Schedule, Settings. */
function MoreMenu({ route }: { route: Route }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!(e.target as HTMLElement).closest?.('.moreMenu')) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', esc); };
  }, [open]);
  const items = MORE.filter(([id]) => id !== 'recordings' || dvrBridge());
  const inMore = items.some(([id]) => id === route);
  return (
    <div className="moreMenu">
      <button className={`icon ${inMore ? 'on' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} aria-label="More" title="More"><LayoutGrid /></button>
      {open && (
        <div className="morePanel" role="menu">
          {items.map(([id, Icon, label]) => (
            <button key={id} role="menuitem" className={route === id ? 'on' : ''} onClick={() => { setOpen(false); navigate(id); }}><Icon />{label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
