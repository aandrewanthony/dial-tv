/**
 * TV mode (Fire TV / Android TV shell, android/; or ?tv=1 in a browser for testing).
 * D-pad spatial navigation without a library: the arrow keys move focus to the nearest focusable
 * element in that direction, Enter activates it, and each page gets a sensible first focus.
 * The shell calls window.dialTvBack() for the remote's Back key and window.dialTvKey() for media keys.
 */
import { shell } from './net';

let tvOn: boolean | undefined;

/** True on the Android TV shell, or with ?tv=1 in the address (desktop testing). */
export function isTv(): boolean {
  if (tvOn === undefined) {
    let q = false;
    try { q = new URLSearchParams(location.search).get('tv') === '1'; } catch { /* no location */ }
    tvOn = shell()?.platform === 'android-tv' || q;
  }
  return tvOn;
}

const FOCUSABLE = [
  'button', 'a[href]', 'input:not([type=hidden])', 'select', 'textarea', 'summary',
  '[tabindex]:not([tabindex="-1"])', '[role=button]:not([tabindex="-1"])',
].join(',');
const NATIVE = 'button, a[href], input, select, textarea, summary';
const TEXT_INPUT = 'textarea, [contenteditable], input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email], input[type=password], input[type=number], input[type=tel]';
/** Open layers that own the keyboard, newest last in the DOM. */
const LAYERS = '[role=menu], .palette, [role=dialog], .drawer';
/** Open things the Back key closes with Escape. */
const CLOSABLE = '.scrim, [role=dialog], [role=menu], .tvGuide';
const WATCH_ROUTES = ['watch', 'sportswatch'];

const route = () => location.hash.replace(/^#\/?/, '').split('/')[0] || 'tv';

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none' && !(el as HTMLButtonElement).disabled;
}

function focusables(scope: ParentNode): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest('[inert], [aria-hidden=true]') && visible(el));
}

/** The open layer focus must stay in (menu, search, dialog, drawer), else the whole page. */
function scope(): ParentNode {
  const layers = document.querySelectorAll(LAYERS);
  for (let i = layers.length - 1; i >= 0; i--) if (visible(layers[i])) return layers[i];
  return document;
}

function focusEl(el: HTMLElement | undefined | null): boolean {
  if (!el) return false;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return document.activeElement === el;
}

type Dir = 'up' | 'down' | 'left' | 'right';
const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/** Which part of the screen an element is in (sidebar, top bar, page). */
const region = (el: Element | null) => el?.closest('.nav, header.top, main, [role=dialog], .drawer, [role=menu], .palette') ?? null;

/** Nearest candidate in a direction: distance along the axis plus a penalty for sideways offset. */
function nearest(from: DOMRect, dir: Dir, list: HTMLElement[], self: Element | null): HTMLElement | undefined {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const home = region(self);
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  for (const el of list) {
    if (el === self || (self && (el.contains(self) || self.contains(el)))) continue;
    const r = el.getBoundingClientRect();
    let main: number; // gap along the direction (edge to edge)
    let side: number; // offset across it (0 when they overlap)
    if (dir === 'up' || dir === 'down') {
      main = dir === 'down' ? r.top - from.bottom : from.top - r.bottom;
      if (main < -Math.min(from.height, r.height) / 2) continue;
      if ((dir === 'down' ? r.top + r.height / 2 : cy) <= (dir === 'down' ? cy : r.top + r.height / 2)) continue;
      side = r.right < from.left ? from.left - r.right : r.left > from.right ? r.left - from.right : 0;
      if (!side) side = Math.abs(r.left + r.width / 2 - cx) / 8;
    } else {
      main = dir === 'right' ? r.left - from.right : from.left - r.right;
      if (main < -Math.min(from.width, r.width) / 2) continue;
      if ((dir === 'right' ? r.left + r.width / 2 : cx) <= (dir === 'right' ? cx : r.left + r.width / 2)) continue;
      side = r.bottom < from.top ? from.top - r.bottom : r.top > from.bottom ? r.top - from.bottom : 0;
      if (!side) side = Math.abs(r.top + r.height / 2 - cy) / 8;
    }
    // Up/down stay in their column (sidebar vs page) unless nothing else is there.
    const cross = (dir === 'up' || dir === 'down') && region(el) !== home ? 5000 : 0;
    const score = Math.max(0, main) + side * 3 + cross;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

function scrollableAncestor(el: Element | null, dir: Dir): HTMLElement | null {
  const vertical = dir === 'up' || dir === 'down';
  for (let n = el?.parentElement; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    const ov = vertical ? cs.overflowY : cs.overflowX;
    const can = vertical ? n.scrollHeight > n.clientHeight + 1 : n.scrollWidth > n.clientWidth + 1;
    if (can && /(auto|scroll)/.test(ov)) {
      const pos = vertical ? n.scrollTop : n.scrollLeft;
      const max = vertical ? n.scrollHeight - n.clientHeight : n.scrollWidth - n.clientWidth;
      if ((dir === 'up' || dir === 'left') ? pos > 0 : pos < max - 1) return n;
    }
  }
  return null;
}

/** Move focus one step. Nothing in that direction: scroll the list (virtualized rows) and try again. */
function move(dir: Dir, retry = true): void {
  const sc = scope();
  const cur = document.activeElement as HTMLElement | null;
  const inScope = cur && cur !== document.body && (sc === document || (sc as Element).contains(cur)) && visible(cur);
  const list = focusables(sc);
  if (!inScope) { focusEl(firstFocus(sc)); return; }
  const target = nearest(cur!.getBoundingClientRect(), dir, list, cur);
  // Leaving the column (e.g. page → sidebar) only once the list can't scroll further that way.
  const crossing = !!target && (dir === 'up' || dir === 'down') && region(target) !== region(cur);
  if (target && !crossing) { focusEl(target); return; }
  if (retry && scrollOn(cur!, dir)) { requestAnimationFrame(() => requestAnimationFrame(() => move(dir, false))); return; }
  if (target) focusEl(target);
}

/** Scroll the list around `el` (or the page) a step that way; false when it's already at the end. */
function scrollOn(el: HTMLElement, dir: Dir): boolean {
  const box = scrollableAncestor(el, dir) ?? (dir === 'up' || dir === 'down' ? (document.scrollingElement as HTMLElement | null) : null);
  if (!box) return false;
  const pos = () => (box === document.scrollingElement ? window.scrollY : box.scrollTop + box.scrollLeft);
  const before = pos();
  const step = (dir === 'up' || dir === 'down' ? box.clientHeight || innerHeight : box.clientWidth) * 0.6;
  box.scrollBy({ top: dir === 'down' ? step : dir === 'up' ? -step : 0, left: dir === 'right' ? step : dir === 'left' ? -step : 0, behavior: 'instant' as ScrollBehavior });
  return pos() !== before;
}

/** Where focus starts on each page. */
const FIRST: Record<string, string[]> = {
  watch: ['.player'],
  sportswatch: ['.player'],
  guide: ['.gRow .gProg', '.gRow button', '.guideBar button'],
  movies: ['.tvCard', '.vodPlayer .player', 'main .player'],
  tv: ['.tvCard', 'main .card button'],
};

function firstFocus(sc: ParentNode = scope()): HTMLElement | undefined {
  if (sc !== document) {
    const items = focusables(sc);
    return items.find((el) => !/^close$/i.test(el.getAttribute('aria-label') ?? '')) ?? items[0];
  }
  const main = document.querySelector('main');
  for (const sel of FIRST[route()] ?? []) {
    const el = Array.from(document.querySelectorAll<HTMLElement>(sel)).find((x) => visible(x) && x.matches(FOCUSABLE));
    if (el) return el;
  }
  const inMain = main ? focusables(main).filter((el) => !el.closest('header.top')) : [];
  const onScreen = inMain.find((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  return onScreen ?? inMain[0] ?? document.querySelector<HTMLElement>('.nav > button.active') ?? focusables(document)[0];
}

/** After a page change, focus its content once it has rendered (up to ~2 s). */
function focusPageSoon() {
  let tries = 0;
  const tick = () => {
    const a = document.activeElement;
    const lost = !a || a === document.body || !a.isConnected || !!a.closest('.nav');
    if (!lost) return;
    const el = firstFocus(document);
    if (el && !el.closest('.nav')) { focusEl(el); return; }
    if (++tries < 20) setTimeout(tick, 100);
    else if (el) focusEl(el);
  };
  setTimeout(tick, 60);
}

function pressEscape() {
  const t = (document.activeElement as HTMLElement | null) ?? document.body;
  t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
}

/** Back key: close what's open, else go back a page, else (on Home) tell the shell to exit. */
function back(): 'handled' | 'exit' {
  if (document.fullscreenElement) { void document.exitFullscreen().catch(() => {}); return 'handled'; }
  if (Array.from(document.querySelectorAll(CLOSABLE)).some(visible)) { pressEscape(); return 'handled'; }
  const r = route();
  if (r === 'tv') return 'exit';
  const idx = (history.state as { dialIdx?: number } | null)?.dialIdx ?? 0;
  if (idx > 0) history.back();
  else location.hash = '#/tv';
  return 'handled';
}

/** Media / remote keys from the shell, sent as the app's own keyboard shortcuts. */
function key(k: string) {
  const ctrl = k.startsWith('ctrl+');
  if (ctrl) k = k.slice(5);
  const player = document.querySelector<HTMLElement>('main .player:not(.compact)');
  if (k === 'ArrowLeft' || k === 'ArrowRight') {
    // Rewind / fast-forward: seek a movie or paused live TV; on plain live TV, channel down / up.
    if (!player) return;
    if (!player.dataset.vod && !player.dataset.timeshift) {
      if (!WATCH_ROUTES.includes(route())) return;
      k = k === 'ArrowLeft' ? 'PageUp' : 'PageDown';
    }
  }
  const a = document.activeElement as HTMLElement | null;
  const seek = k === 'ArrowLeft' || k === 'ArrowRight';
  const target = seek && player ? player : a && a !== document.body ? a : document.body;
  fromShell = true;
  try { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: ctrl, bubbles: true, cancelable: true })); } finally { fromShell = false; }
}

/** True while a remote media key is being delivered (rewind / fast-forward seek, not move focus). */
let fromShell = false;

let counter = 0;
function markHistory() {
  const st = (history.state ?? {}) as Record<string, unknown>;
  if (typeof st.dialIdx === 'number') return;
  history.replaceState({ ...st, dialIdx: counter++ }, '');
}

/** Turn TV mode on (call once before the app renders). */
export function initTv() {
  if (!isTv()) return;
  const root = document.documentElement;
  root.classList.add('tv');

  // TVs report 960–1920 CSS px wide; scale the larger ones so text reads from the couch.
  const fit = () => { root.style.setProperty('zoom', innerWidth > 1200 ? String(+(innerWidth / 1100).toFixed(3)) : ''); };
  fit();
  addEventListener('resize', fit);

  // Hash history depth, so Back knows when it's at the first page of this run.
  markHistory();
  addEventListener('hashchange', () => { markHistory(); focusPageSoon(); });
  addEventListener('dial:route', () => markHistory());

  const w = window as unknown as { dialTvBack?: () => string; dialTvKey?: (k: string) => void };
  w.dialTvBack = back;
  w.dialTvKey = key;

  // Capture phase, registered before the app's own key handlers, so it decides first.
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const dir = DIRS[e.key];
    if (fromShell) return;
    if (!dir) return;
    const t = e.target as HTMLElement;
    // Widgets with their own arrow keys: the cable guide overlay, the search box, text cursors, sliders.
    if (document.querySelector('.tvGuide') && !document.querySelector('[role=dialog], .scrim')) return;
    if (t?.closest?.('.palette') && t.matches('input')) return;
    if (t?.matches?.(TEXT_INPUT) && (dir === 'left' || dir === 'right')) {
      // ←/→ move the text cursor; at the start / end of the text they leave the field.
      const f = t as HTMLInputElement;
      let pos: number | null = null;
      try { pos = f.selectionStart; } catch { /* type without a caret */ }
      const len = (f.value ?? t.textContent ?? '').length;
      const atEdge = pos == null || f.selectionEnd !== pos ? false : dir === 'left' ? pos === 0 : pos === len;
      if (!atEdge && !(pos == null && !len)) return;
    }
    if (t?.matches?.('input[type=range]') && (dir === 'left' || dir === 'right')) return;
    // The player owns ↑/↓ (channel zap) on Live TV, and ←/→ when seeking a movie or paused live TV.
    const player = t?.closest?.('.player') as HTMLElement | null;
    if (player && document.querySelector('.scrim, [role=dialog], [role=menu]') == null) {
      if ((dir === 'up' || dir === 'down') && WATCH_ROUTES.includes(route())) return;
      // On Live TV ←/→ leave the player (rewind / fast-forward still seek); in movies they seek.
      if ((dir === 'left' || dir === 'right') && !WATCH_ROUTES.includes(route()) && (player.dataset.vod || player.dataset.timeshift)) return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    move(dir);
  }, { capture: true });

  // Enter on a focused non-native control (role=button divs) clicks it, unless something handled it.
  addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    if (!t || t === document.body || t.matches(NATIVE) || t.closest('.player')) return;
    if (t.matches(FOCUSABLE)) { e.preventDefault(); t.click(); }
  });

  // Dialogs / menus: focus moves in when one opens and back out when it closes.
  let lastOutside: HTMLElement | null = null;
  let pending = false;
  addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLElement && !t.closest(LAYERS)) lastOutside = t;
  });
  const check = () => {
    pending = false;
    const sc = scope();
    const a = document.activeElement as HTMLElement | null;
    if (sc !== document) {
      if (!a || !(sc as Element).contains(a)) focusEl(firstFocus(sc));
    } else if (!a || a === document.body) {
      if (lastOutside?.isConnected && visible(lastOutside)) focusEl(lastOutside);
      else focusPageSoon();
    }
  };
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(check);
  }).observe(document.body, { childList: true, subtree: true });

  // First page.
  focusPageSoon();
}
