import { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, CalendarDays, Star, Trophy, ChevronDown, ChevronUp, Clock, Heart, History, Info, LayoutList, ListVideo, Pin, PinOff, Search, SlidersHorizontal, Tv } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { desktop } from '../lib/net';
import Player, { type PlayerHandle } from '../player/Player';
import { showScore, useApp } from '../store/app';
import { isPersonalId, useTv } from '../store/tv';
import { pushRecent, setChannelPrefs, useChannelPrefs } from '../store/channelPrefs';
import { LockedScreen, fmtTime, useLockedOut, useNow } from '../components/ui';
import { AddPlaylist } from '../components/AddPlaylist';
import { ScoreBug } from '../components/GameCard';
import { matchBroadcasts } from '../lib/channelMatch';
import { findPersonal, nowNext, TvMark, usePersonalChannels } from '../components/tv/personal';
import { PersonalPlayer } from '../components/tv/PersonalPlayer';
import { GuideOverlay } from '../components/tv/GuideOverlay';
import { InfoBanner } from '../components/tv/InfoBanner';
import { navigate, useRoute } from '../app/router';
import { isFavorite, isOrg, toggleFavorite, useOrganized } from '../components/channels/useOrganized';
import { ChannelList } from '../components/channels/ChannelList';
import { GroupRail, type RailItem } from '../components/channels/GroupRail';
import { GroupPicker, GroupPickerAuto } from '../components/channels/GroupPicker';
import { useSportRail, type SportBucket } from '../components/channels/useSportRail';
import { StartUpAsk, setDefaultChannel, useStartUp } from '../components/tv/StartUp';
import { remoteGame, useGameFeed } from '../lib/penalty';
import { RedZoneButton, useRedZoneSwitch } from '../components/tv/RedZone';
import { SPORTS, SPORTS_TABS, sportInfo, sportsForTab, type SportKey, type SportsTab } from '../lib/sportsOf';
import { useProviderCategories } from '../components/channels/useCategories';
import { QualityButton } from '../components/channels/ChannelMenu';
import { RecordButton } from '../components/tv/RecordButton';
import { DeadBar } from '../components/channels/DeadChannels';
import { applyRemoteCommand, remoteBridge, setRemoteHandler, useRemotePhoneConnected, type RemoteState, type RemoteTarget } from '../lib/remote';
import type { Channel } from '../types';

/** Keys on these targets belong to the element (Space activates buttons/switches). */
const OWN_SPACE = 'button, [role=switch], a, input, select, textarea, [contenteditable]';
const OWN_KEYS = 'input, select, textarea, [contenteditable]';
const BANNER_MS = 4000;

/**
 * Live TV. Keys (on this page): G guide overlay · B or Enter channel banner · ↑/↓ channel
 * up/down (includes My Channels) · digits tune by number · plus the player keys.
 * The lineup is organized (lib/channelOrg.ts): duplicates merged, clean names, a group rail.
 */
export default function WatchPage({ mode = 'tv' }: { mode?: 'tv' | 'sports' }) {
  const { live, full, groups, org, dead } = useOrganized();
  const channels = useApp((s) => s.channels);
  const currentId = useApp((s) => s.currentId);
  const lastChannelId = useApp((s) => s.lastChannelId);
  const prevChannelId = useApp((s) => s.prevChannelId);
  const programs = useApp((s) => s.programs);
  const games = useApp((s) => s.games);
  const overrides = useApp((s) => s.networkOverrides);
  const favorites = useApp((s) => s.favorites);
  const locked = useApp((s) => s.settings.locked);
  const startup = useApp((s) => s.settings.startup);
  const startChannel = useApp((s) => s.settings.startChannel);
  const theater = useApp((s) => s.theater);
  const loadingSources = useApp((s) => s.loadingSources);
  const playlistError = useApp((s) => s.playlists.find((p) => p.error)?.error);
  const tune = useApp((s) => s.tune);
  const { recent, railCollapsed, tvRail, sportsRail, railFolds, variantChoice } = useChannelPrefs(useShallow((s) => ({ recent: s.recent, railCollapsed: s.railCollapsed, tvRail: s.railGroup, sportsRail: s.sportsRail, railFolds: s.railFolds, variantChoice: s.variantChoice })));
  // Regular TV and Dial TV Sports each remember their own rail selection.
  const railGroup = mode === 'sports' ? sportsRail : tvRail;
  const setRail = (k: string) => setChannelPrefs(mode === 'sports' ? { sportsRail: k } : { railGroup: k });
  const personalDefs = useTv((s) => s.personal);
  const durations = useTv((s) => s.durations);
  const tvHydrated = useTv((s) => s.hydrated);
  const personalChannels = usePersonalChannels();
  const player = useRef<PlayerHandle>(null);
  const [filter, setFilter] = useState('');
  const [pinned, setPinned] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [bannerAt, setBannerAt] = useState(0);
  const pinnedRef = useRef(false);
  pinnedRef.current = pinned;
  const now = useNow(30_000);
  const minute = Math.floor(now / 60_000) * 60_000;
  const allSports = useSportRail(live, org, minute);
  useStartUp(live, allSports);
  // Dial TV Sports tabs (All / Pro / College / Racing / More Sports): which sports show, split by level.
  const sportsTab = useChannelPrefs((s) => s.sportsTab);
  const { param } = useRoute();
  useEffect(() => {
    if (mode === 'sports' && param && SPORTS_TABS.some((t) => t.key === param)) setChannelPrefs({ sportsTab: param as SportsTab });
  }, [mode, param]);
  const sports = useMemo(() => {
    if (mode !== 'sports' || sportsTab === 'all') return allSports;
    const keep = new Set(sportsForTab(sportsTab));
    const out = new Map<SportKey, SportBucket>();
    for (const [k, b] of allSports) {
      if (!keep.has(k)) { out.set(k, { ids: [], live: new Set(), idle: 0, college: new Set() }); continue; }
      const pass = (id: string) => (sportsTab === 'college' ? k === 'college' || b.college.has(id) : sportsTab === 'pro' ? !b.college.has(id) : true);
      const ids = b.ids.filter(pass);
      out.set(k, { ids, live: new Set([...b.live].filter(pass)), idle: Math.min(b.idle, ids.length), college: new Set([...b.college].filter(pass)) });
    }
    return out;
  }, [mode, sportsTab, allSports]);
  // Re-render while the banner shows so its clock/progress is current and it hides on time.
  const [, setBannerTick] = useState(0);
  /** Desktop mini player: shrink to a small always-on-top window in theater mode. */
  const togglePin = async () => {
    const next = !pinned;
    await desktop()?.setMiniPlayer(next);
    useApp.setState({ theater: next });
    setPinned(next);
  };
  // Leaving Watch while pinned: restore the normal window and layout.
  useEffect(() => () => {
    if (!pinnedRef.current) return;
    void desktop()?.setMiniPlayer(false);
    useApp.setState({ theater: false });
  }, []);

  /** Live channels (organized, visible), then My Channels (personal scheduled channels). */
  const list = useMemo<Channel[]>(() => [...live, ...personalChannels], [live, personalChannels]);
  const listRef = useRef(list);
  listRef.current = list;

  // Reloading playlists resets the tuned channel to a playlist channel; restore a tuned personal channel.
  useEffect(() => {
    if (!tvHydrated || !isPersonalId(lastChannelId) || currentId === lastChannelId) return;
    if (findPersonal(personalDefs, lastChannelId)) useApp.setState({ currentId: lastChannelId });
  }, [tvHydrated, currentId, lastChannelId, personalDefs]);

  // Tuned by a raw playlist id (score card, reminder, old saved channel) that is now merged: use the logical channel.
  useEffect(() => {
    if (!currentId || isPersonalId(currentId)) return;
    const logical = org.alias.get(currentId);
    if (logical && logical !== currentId) useApp.setState({ currentId: logical, lastChannelId: logical });
  }, [currentId, org]);

  const current = useMemo(
    () => list.find((c) => c.id === currentId) ?? full.find((c) => c.id === currentId),
    [list, full, currentId],
  ) ?? list[0];
  const personal = findPersonal(personalDefs, current?.id);
  const lockedOut = useLockedOut(current?.id);
  const ctx = useMemo(() => ({ programs, personal: personalDefs, durations }), [programs, personalDefs, durations]);

  // Banner on every channel change; remember recently watched.
  useEffect(() => {
    if (!current) return;
    setBannerAt(Date.now());
    pushRecent(current.id);
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const bannerOn = bannerAt > 0 && Date.now() - bannerAt < BANNER_MS && !guideOpen;
  useEffect(() => {
    if (!bannerAt) return;
    const t = setTimeout(() => setBannerTick((x) => x + 1), BANNER_MS + 50);
    return () => clearTimeout(t);
  }, [bannerAt]);

  // Player keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest?.(OWN_KEYS) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' && t?.closest?.(OWN_SPACE)) return;
      // Dialogs, drawers and the search palette own the keyboard while open.
      if (document.querySelector('.scrim, [role=dialog]')) return;
      const p = player.current;
      if (!p) return;
      switch (e.key) {
        case ' ':
        case 'k': e.preventDefault(); p.togglePlay(); break;
        case 'm': p.toggleMute(); break;
        case 'f': p.fullscreen(); break;
        case 'p': void p.pip(); break;
        case 'i': p.toggleStats(); break;
        case 't': useApp.setState((st) => ({ theater: !st.theater })); break;
        case '[': p.volume(-0.1); break;
        case ']': p.volume(0.1); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Cable keys. Capture phase so they run before the app-wide keys (where G opens the Guide page,
  // ↑/↓ and digits only know playlist channels).
  const guideOpenRef = useRef(guideOpen);
  guideOpenRef.current = guideOpen;
  useEffect(() => {
    let digits = '';
    let digitTimer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest?.(OWN_KEYS) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (useApp.getState().searchOpen || document.querySelector('.scrim, [role=dialog], [role=menu]')) return;
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      const all = listRef.current;
      if (e.key === 'g' || e.key === 'G') { stop(); setGuideOpen((o) => !o); return; }
      if (guideOpenRef.current) return; // the overlay handles its own keys
      const st = useApp.getState();
      const zap = (d: number) => {
        if (!all.length) return;
        const idx = all.findIndex((c) => c.id === st.currentId);
        st.tune(all[(idx + d + all.length) % all.length].id);
      };
      if (/^[0-9]$/.test(e.key)) {
        stop();
        digits += e.key;
        clearTimeout(digitTimer);
        useApp.setState((s) => ({ toasts: [...s.toasts.filter((x) => x.id !== 'chnum'), { id: 'chnum', kind: 'info', title: `CH ${digits}` }] }));
        digitTimer = setTimeout(() => {
          const typed = digits;
          digits = '';
          const app = useApp.getState();
          app.dismissToast('chnum');
          const ch = listRef.current.find((c) => String(c.number) === typed);
          if (ch) app.tune(ch.id);
          else app.toast({ kind: 'error', title: `CH ${typed} not found`, ttl: 3000 });
        }, 1200);
        return;
      }
      switch (e.key) {
        case 'ArrowUp': case 'PageUp': stop(); zap(-1); break;
        case 'ArrowDown': case 'PageDown': stop(); zap(1); break;
        case 'b': case 'B': stop(); setBannerAt((a) => (Date.now() - a < BANNER_MS ? 0 : Date.now())); break;
        case 'Enter':
          if (t?.closest?.(OWN_SPACE)) return; // Enter on a focused button activates it
          stop(); setBannerAt(Date.now()); break;
      }
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => { window.removeEventListener('keydown', onKey, { capture: true }); clearTimeout(digitTimer); };
  }, []);

  // Remote Control (phone on the LAN, desktop only): the same actions as the keys above.
  const remoteRef = useRef<Omit<RemoteTarget, 'player'>>();
  remoteRef.current = {
    list,
    currentId: current?.id,
    prevId: prevChannelId,
    tune,
    toggleGuide: () => setGuideOpen((o) => !o),
    notFound: (n) => useApp.getState().toast({ kind: 'error', title: `CH ${n} not found`, ttl: 3000 }),
  };
  // Take commands once the lineup is ready (it organizes after mount); until then they wait.
  const remoteReady = list.length > 0;
  useEffect(() => {
    if (!remoteReady) return;
    return setRemoteHandler((cmd) => {
      if (remoteRef.current) applyRemoteCommand(cmd, { ...remoteRef.current, player: player.current });
    });
  }, [remoteReady]);
  const favList = useMemo(() => list.filter((c) => isFavorite(favorites, c)), [list, favorites]);

  // Live game on the tuned channel → score bug (broadcast matching uses the raw playlist entries).
  const liveGame = useMemo(() => {
    if (!current || personal) return undefined;
    const ids = isOrg(current) ? current.memberIds : [current.id];
    return Object.values(games).find((g) => {
      if (g.state !== 'in') return false;
      const m = matchBroadcasts(g.broadcasts, channels, overrides)?.channel.id;
      return !!m && ids.includes(m);
    });
  }, [games, channels, overrides, current, personal]);
  // One ESPN summary poller for both the penalty toasts and the phone's Game tab.
  const phoneConnected = useRemotePhoneConnected();
  const gameFeed = useGameFeed(liveGame, phoneConnected, mode === 'sports');
  const revealGame = useApp((s) => (liveGame ? showScore(s, liveGame.id) : true));
  const phoneGame = useMemo(() => (liveGame ? remoteGame(liveGame, gameFeed, revealGame) : undefined), [liveGame, gameFeed, revealGame]);

  // Now playing → paired phones.
  useEffect(() => {
    const b = remoteBridge();
    if (!b) return;
    const name = (c: Channel) => (isOrg(c) ? c.displayName : c.name);
    const state: RemoteState = { channel: null, favorites: favList.slice(0, 200).map((c) => ({ id: c.id, number: String(c.number), name: name(c) })) };
    if (current) {
      const { now: p, next: n } = nowNext(current.id, now, ctx);
      state.channel = { number: String(current.number), name: name(current) };
      state.currentId = current.id;
      state.title = p?.title;
      state.time = p ? `${fmtTime(p.start)} – ${fmtTime(p.end)}` : undefined;
      state.next = n ? `${fmtTime(n.start)} · ${n.title}` : undefined;
      state.guideOpen = guideOpen;
      state.game = phoneGame;
    }
    b.publish(state);
  }, [current, now, ctx, guideOpen, favList, phoneGame]);
  useRedZoneSwitch(current?.id, org);

  const categories = useProviderCategories(live, org);
  const liveSportIds = useMemo(() => {
    const seen = new Set<string>();
    for (const sp of SPORTS) for (const id of sports.get(sp.key)?.live ?? []) seen.add(id);
    return [...seen];
  }, [sports]);
  const allSportIds = useMemo(() => {
    const seen = new Set<string>(liveSportIds);
    for (const sp of SPORTS) for (const id of sports.get(sp.key)?.ids ?? []) seen.add(id);
    return [...seen];
  }, [sports, liveSportIds]);

  // Rail. Regular TV: All, Favorites, Recently watched, My Channels, then the provider's own categories.
  // Dial TV Sports: On now, All sports, Favorites, Recently watched, then one row per sport.
  const railItems = useMemo<RailItem[]>(() => {
    const items: RailItem[] = [];
    if (mode === 'sports') {
      items.push({ key: 'sport:live', label: 'On now', count: liveSportIds.length, icon: '🔴', big: true, dim: !liveSportIds.length });
      items.push({ key: 'sport:any', label: 'All sports', count: allSportIds.length, icon: '🏆', big: true });
    } else {
      items.push({ key: 'all', label: 'All channels', count: list.length, icon: <LayoutList /> });
    }
    items.push(
      { key: 'fav', label: 'Favorites', count: list.filter((c) => isFavorite(favorites, c)).length, icon: <Heart /> },
      { key: 'recent', label: 'Recently watched', count: recent.filter((id) => list.some((c) => c.id === id)).length, icon: <Clock /> },
    );
    if (mode === 'tv' && personalChannels.length) items.push({ key: 'mine', label: 'My Channels', count: personalChannels.length, icon: <Tv /> });
    // Regular TV: sports are one quiet link to Dial TV Sports.
    if (mode === 'tv' && allSportIds.length) items.push({ key: 'goto:sports', label: 'Sports', count: allSportIds.length, icon: <Trophy /> });
    if (dead.length) items.push({ key: 'dead', label: 'Dead channels', count: dead.length, icon: <Ban /> });

    if (mode === 'sports') {
      // Every sport is listed: ones with channels first, the rest greyed out.
      const has = (k: SportKey) => sports.get(k)!.ids.length > 0;
      const inTab = new Set(sportsForTab(sportsTab));
      const tabSports = SPORTS.filter((x) => inTab.has(x.key));
      let first = true;
      for (const sp of [...tabSports.filter((x) => has(x.key)), ...tabSports.filter((x) => !has(x.key))]) {
        const b = sports.get(sp.key)!;
        items.push({ key: `sport:${sp.key}`, label: sp.label, count: b.ids.length - b.idle || b.ids.length, icon: sp.icon, live: b.live.size, dim: !b.ids.length, big: true, ...(first ? { section: 'SPORTS' } : {}) });
        first = false;
      }
    } else {
      categories.forEach((cat, i) => items.push({ key: `cat:${cat.name}`, label: cat.name, count: cat.ids.length, ...(i === 0 ? { section: 'CATEGORIES' } : {}) }));
    }
    return items;
  }, [mode, list, favorites, recent, personalChannels, sports, dead, categories, liveSportIds, allSportIds, sportsTab]);
  const defaultRail = mode === 'sports' ? (liveSportIds.length ? 'sport:live' : 'sport:any') : 'all';
  const rail = railItems.some((i) => i.key === railGroup && !i.fold && !i.dim) ? railGroup : defaultRail;
  const pickRail = (k: string) => {
    if (k === 'goto:sports') return navigate('sportswatch');
    setFilter('');
    setRail(k);
  };
  const toggleFold = (key: string) => {
    const code = key.startsWith('fold:') ? key.slice(5) : key;
    const cur = key.startsWith('fold:') ? !!railItems.find((i) => i.key === key)?.open : (railFolds[code] ?? true);
    setChannelPrefs((p) => ({ railFolds: { ...p.railFolds, [code]: !cur } }));
  };

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    if (f) {
      // Search covers every visible channel, whatever group is selected.
      return list.filter((c) => {
        const o = isOrg(c) ? c : undefined;
        return String(c.number).startsWith(f) || c.name.toLowerCase().includes(f) || (o && (o.rawName.toLowerCase().includes(f) || o.group.toLowerCase().includes(f)));
      });
    }
    if (rail === 'all') return list;
    if (rail === 'fav') return list.filter((c) => isFavorite(favorites, c));
    if (rail === 'recent') return recent.map((id) => list.find((c) => c.id === id)).filter((c): c is Channel => !!c);
    if (rail === 'mine') return personalChannels;
    if (rail === 'dead') return dead;
    if (rail.startsWith('cat:')) {
      const ids = categories.find((c) => `cat:${c.name}` === rail)?.ids ?? [];
      const byId = new Map(live.map((c) => [c.id, c]));
      return ids.map((id) => byId.get(id)).filter((c): c is (typeof live)[number] => !!c);
    }
    if (rail === 'sport:any') {
      const byId = new Map(live.map((c) => [c.id, c]));
      return allSportIds.map((id) => byId.get(id)).filter((c): c is (typeof live)[number] => !!c);
    }
    if (rail === 'sport:live') {
      const byId = new Map(live.map((c) => [c.id, c]));
      return liveSportIds.map((id) => byId.get(id)).filter((c): c is (typeof live)[number] => !!c);
    }
    if (rail.startsWith('sport:')) {
      const byId = new Map(live.map((c) => [c.id, c]));
      return (sports.get(rail.slice(6) as SportKey)?.ids ?? []).map((id) => byId.get(id)).filter((c): c is (typeof live)[number] => !!c);
    }
    return live.filter((c) => c.groupKey === rail);
  }, [filter, list, live, rail, favorites, recent, personalChannels, sports, liveSportIds, allSportIds, categories, dead]);

  if (!current) {
    return (
      <div className="panel welcome">
        <h2>Add your channels</h2>
        <p className="muted">Paste your M3U playlist link or choose an .m3u file. Dial TV doesn't come with channels. It plays yours and adds the sports layer on top.</p>
        {loadingSources ? <p className="muted">Loading playlist…</p> : <AddPlaylist />}
        {playlistError && <p className="err">{playlistError}</p>}
      </div>
    );
  }

  const { now: np, next } = nowNext(current.id, now, ctx);
  const fav = isFavorite(favorites, current);
  const isDefault = startup === 'channel' && !!startChannel && (startChannel === current.id || (isOrg(current) && current.memberIds.includes(startChannel)));
  const idx = list.findIndex((c) => c.id === current.id);
  const step = (d: number) => tune(list[(idx + d + list.length) % list.length].id);
  const prev = prevChannelId ? list.find((c) => c.id === prevChannelId) ?? full.find((c) => c.id === prevChannelId) : undefined;
  const progress = np ? Math.min(100, ((now - np.start) / (np.end - np.start)) * 100) : 0;
  const bannerNow = Date.now();
  const bn = bannerOn ? nowNext(current.id, bannerNow, ctx) : undefined;
  const org1 = isOrg(current) ? current : undefined;
  const overlay = (
    <>
      {liveGame && <ScoreBug g={liveGame} />}
      {bn && <InfoBanner channel={current} now={bn.now} next={bn.next} at={bannerNow} />}
    </>
  );
  const toggleTheater = () => useApp.setState((st) => ({ theater: !st.theater }));
  const railLabel = rail === 'sport:live' ? '🔴 Sports on now' : rail === 'sport:any' ? '🏆 All sports' : rail.startsWith('cat:') ? rail.slice(4) : rail.startsWith('sport:') ? `${sportInfo(rail.slice(6) as SportKey).icon} ${sportInfo(rail.slice(6) as SportKey).label}` : railItems.find((i) => i.key === rail)?.label ?? groups.find((g) => g.key === rail)?.label ?? 'All channels';
  const liveInRail = rail === 'sport:live' ? liveSportIds.length : rail.startsWith('sport:') ? sports.get(rail.slice(6) as SportKey)?.live.size ?? 0 : 0;

  return (
    <div className={`watch ${guideOpen ? 'tvGuideOpen' : ''}`}>
      {pinned && <button className="miniExit" onClick={() => void togglePin()} title="Exit mini player"><PinOff /> Exit mini player</button>}
      <section className="hero">
        <div className="screen">
          {lockedOut ? <LockedScreen /> : personal ? (
            <PersonalPlayer ref={player} def={personal} theater={theater} onTheater={toggleTheater} overlay={overlay} />
          ) : (
            <Player key={`q:${variantChoice[current.id] ?? ''}`} ref={player} channel={current} theater={theater} onTheater={toggleTheater} overlay={overlay} timeshift />
          )}
        </div>
        <div className="now">
          <div className="nowTop">
            <span className="live">{personal ? '● MY CHANNEL' : '● LIVE'}</span>
            <div className="zap">
              <button className="icon" onClick={() => step(-1)} title="Channel up (↑)"><ChevronUp /></button>
              <button className="icon" onClick={() => step(1)} title="Channel down (↓)"><ChevronDown /></button>
            </div>
          </div>
          <small>CH {current.number} · {current.group}</small>
          <div className="nowTitle"><TvMark channel={current} size={48} /><h2>{org1?.displayName ?? current.name}</h2></div>
          {np ? (
            <div className="np">
              <b>{np.title}</b>{np.subtitle && <span>{np.subtitle}</span>}
              <div className="bar"><i style={{ width: `${progress}%` }} /></div>
              <small>{fmtTime(np.start)} – {fmtTime(np.end)}</small>
              {np.description && <p>{np.description}</p>}
            </div>
          ) : <p className="muted">No guide data for this channel.</p>}
          {next && <p className="nextLine"><small>NEXT</small> {fmtTime(next.start)} · {next.title}</p>}
          <div className="row">
            <button className="tvGuideBtn" onClick={() => setGuideOpen(true)} title="Guide over live TV (G)"><CalendarDays /> Guide</button>
            <button onClick={() => setBannerAt(Date.now())} title="Channel info (B or Enter)"><Info /> Info</button>
            <button onClick={() => toggleFavorite(current)}>
              <Heart fill={fav ? 'currentColor' : 'none'} /> {fav ? 'Favorited' : 'Favorite'}
            </button>
            {!personal && (
              <button className={isDefault ? 'on' : ''} onClick={() => setDefaultChannel(isDefault ? undefined : current.id)} title={isDefault ? 'Dial TV opens on this channel. Click to go back to the last channel.' : 'Open Dial TV on this channel'}>
                <Star fill={isDefault ? 'currentColor' : 'none'} /> {isDefault ? 'Default channel' : 'Set as default'}
              </button>
            )}
            {!personal && <RecordButton channel={current} now={np} />}
            {mode === 'sports' && <RedZoneButton />}
            {org1 && <QualityButton c={org1} />}
            {prev && <button onClick={() => tune(prev.id)} title="Last channel (L)"><History /> {isOrg(prev) ? prev.displayName : prev.name}</button>}
            {personal && <button onClick={() => navigate('channels')}><ListVideo /> Edit channel</button>}
            {desktop() && <button onClick={() => void togglePin()} title="Mini player: small, always on top">{pinned ? <PinOff /> : <Pin />} {pinned ? 'Unpin' : 'Mini player'}</button>}
          </div>
        </div>
      </section>

      <StartUpAsk current={current} sportsWithChannels={mode === 'sports' ? SPORTS.filter((x) => allSports.get(x.key)!.ids.length).map((x) => x.key) : []} />
      {mode === 'sports' && (
        <nav className="sportsTabs" aria-label="Sports tabs">
          {SPORTS_TABS.map((t) => (
            <button key={t.key} className={sportsTab === t.key ? 'on' : ''} aria-pressed={sportsTab === t.key} onClick={() => { setChannelPrefs({ sportsTab: t.key, sportsRail: 'sport:live' }); setFilter(''); }}>
              <span aria-hidden>{t.icon}</span> {t.label}
            </button>
          ))}
        </nav>
      )}
      {mode === 'sports' && [...sports.values()].some((b) => b.ids.length) && (
        <nav className="sportBar" aria-label="Sports">
          <button className={`sportTab live ${rail === 'sport:live' ? 'on' : ''}`} aria-pressed={rail === 'sport:live'} onClick={() => pickRail('sport:live')}>
            <span className="sportIcon" aria-hidden>🔴</span><span><b>On now</b><small>{liveSportIds.length} live</small></span>
          </button>
          {SPORTS.filter((sp) => sports.get(sp.key)!.ids.length).map((sp) => {
            const b = sports.get(sp.key)!;
            const key = `sport:${sp.key}`;
            return (
              <button key={sp.key} className={`sportTab ${rail === key ? 'on' : ''}`} aria-pressed={rail === key} onClick={() => pickRail(key)}>
                <span className="sportIcon" aria-hidden>{sp.icon}</span>
                <span><b>{sp.label}</b><small>{b.live.size ? <em>{b.live.size} live</em> : null}{b.live.size ? ' · ' : ''}{b.ids.length - b.idle || b.ids.length}</small></span>
              </button>
            );
          })}
          <button className={`sportTab all ${rail === 'sport:any' ? 'on' : ''}`} aria-pressed={rail === 'sport:any'} onClick={() => pickRail('sport:any')}>
            <span className="sportIcon" aria-hidden>🏆</span><span><b>All sports</b><small>{allSportIds.length.toLocaleString()}</small></span>
          </button>
        </nav>
      )}

      <div className={`lineup ${railCollapsed ? 'railCollapsed' : ''}`}>
        <GroupRail
          items={railItems}
          value={rail}
          onChange={pickRail}
          collapsed={railCollapsed}
          onCollapse={(v) => setChannelPrefs({ railCollapsed: v })}
          onToggle={toggleFold}
          onChoose={() => setPickerOpen(true)}
        />
        <div className="lineupMain">
          <div className="chanBar">
            <div className="lineupTitle">
              <b>{filter.trim() ? 'Search' : railLabel}</b>
              <small>{shown.length.toLocaleString()} channel{shown.length === 1 ? '' : 's'}{liveInRail && !filter.trim() ? ` · ${liveInRail} on now` : ''}{org.rawCount > org.all.length && !filter.trim() && rail === 'all' ? ` · ${(org.rawCount - org.all.length).toLocaleString()} duplicates merged` : ''}</small>
            </div>
            <label className="lineupSearch">
              <Search />
              <input className="field small" placeholder="Filter or channel #" aria-label="Search channels" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </label>
            <button className="ghost" onClick={() => setPickerOpen(true)} title="Choose countries and categories"><SlidersHorizontal /> Choose channels</button>
          </div>
          {rail === 'dead' && !filter.trim() && <DeadBar dead={dead} />}
          <ChannelList
            rows={shown}
            currentId={current.id}
            onTune={(id) => tune(id)}
            now={now}
            ctx={ctx}
            favorites={favorites}
            locked={locked}
            empty={rail === 'fav' && !filter ? 'No favorites yet. Use the star on a channel.' : rail === 'recent' && !filter ? 'Channels you watch show up here.' : 'No channels match.'}
          />
        </div>
      </div>
      {guideOpen && <GuideOverlay rows={list} currentId={current.id} onTune={(id) => tune(id)} onClose={() => setGuideOpen(false)} />}
      {pickerOpen ? <GroupPicker onClose={() => setPickerOpen(false)} /> : <GroupPickerAuto />}
    </div>
  );
}
