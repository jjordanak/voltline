// Voltline UI — two small guards for the router (src/ui/ui.js):
//   createBackGuard  the system Back button (Android, a browser's Back) comes to the game instead of leaving it
//   createTapGuard   a burst of taps cannot fall through onto a screen or sheet that has only just appeared
// Both are DOM-light (window / element listeners only) so tests/ui can drive them with plain fakes.

/** Activations younger than this after a screen or sheet appears are ignored (R1-UI-19). */
export const FRESH_MS = 250;

/** Marker in history.state of the entry the guard keeps above the page. */
export const BACK_KEY = 'vlBack';

/**
 * Keep one history entry ("the guard") above the page. Pressing Back pops it: the guard calls `onBack()` (close a
 * sheet, go back a screen, pause a race; at the hub or title nothing) and pushes it again, so Back never leaves the
 * app. One entry is enough because the router keeps its own stack; mirroring every screen in history would let the
 * two drift apart whenever a screen's own Back button is used.
 *
 * Chrome skips history entries that were added without a user activation when the user presses Back (its
 * history-manipulation intervention). So the guard is first pushed from a tap or key press (capture listeners on the
 * window), never at boot, and is re-pushed right after each Back.
 *
 * A popstate whose URL differs from the page's (a typed or followed #fragment) is not a Back and is left alone.
 * @param {{win:Window, onBack:()=>void}} o win: the window (needs history, location, add/removeEventListener)
 * @returns {{arm:()=>void, destroy:()=>void, readonly armed:boolean}}
 */
export function createBackGuard(o) {
  const win = o && o.win;
  const hist = win && win.history;
  if (!hist || typeof hist.pushState !== 'function' || typeof win.addEventListener !== 'function') {
    return { arm() {}, destroy() {}, get armed() { return false; } };
  }
  const href = () => (win.location ? String(win.location.href) : '');
  const ours = (st) => !!(st && typeof st === 'object' && st[BACK_KEY]);
  // after a reload on the guard entry, the browser restores it: it is already in place
  let armed = ours(hist.state);
  let page = href();

  function arm() {
    if (armed) return;
    try {
      hist.pushState({ [BACK_KEY]: 1 }, '');
      armed = true;
      page = href();
    } catch (e) { /* sandboxed frame or a browser rate limit: Back then behaves as the browser's own */ }
  }

  function onPop(e) {
    if (ours(e && e.state)) { armed = true; return; }   // came forward onto the guard (or back from a #fragment)
    if (!armed) return;                                  // never armed: this history is not ours to interpret
    if (href() !== page) return;                         // a #fragment navigation sits above the guard
    armed = false;
    try { o.onBack(); } catch (err) { console.error(err); }
    arm();
  }

  const onActivate = () => { if (!armed) arm(); };
  const ACTIVATIONS = ['pointerup', 'keydown', 'click'];
  win.addEventListener('popstate', onPop);
  for (const t of ACTIVATIONS) win.addEventListener(t, onActivate, true);
  return {
    arm,
    destroy() {
      win.removeEventListener('popstate', onPop);
      for (const t of ACTIVATIONS) win.removeEventListener(t, onActivate, true);
    },
    get armed() { return armed; },
  };
}

/**
 * Swallow real (trusted) clicks inside `root` for `ms` after `mark()` — call it whenever a screen or sheet is
 * mounted or a sheet closes. A click counts from its `timeStamp` (when the finger came up), so taps queued behind a
 * slow frame are judged by when they were made. Each swallowed click extends the window, so a burst of any length
 * lands nowhere and the next deliberate tap works. Programmatic `el.click()` (isTrusted false) is never blocked.
 * @param {EventTarget} root
 * @param {{ms?:number, now?:()=>number}} [o]
 * @returns {{mark:()=>void, fresh:()=>boolean, destroy:()=>void}}
 */
export function createTapGuard(root, o = {}) {
  const ms = o.ms ?? FRESH_MS;
  const now = o.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  let at = -Infinity;
  // when the tap happened, not when it was dispatched: a long frame can hold queued taps back past the window
  // (Event.timeStamp is on the performance.now() timeline; anything else falls back to the clock)
  const whenOf = (e) => {
    const t = now();
    const ts = e && Number(e.timeStamp);
    return Number.isFinite(ts) && ts > 0 && ts <= t + 1 ? ts : t;
  };
  const fresh = (t = now()) => t - at < ms;
  const onClick = (e) => {
    if (!e || !e.isTrusted) return;
    const t = whenOf(e);
    if (!fresh(t)) return;
    // the burst goes on while taps keep coming within the window of the last swallowed one, counted from when it
    // was made or handled, whichever is later (a stalled page hands queued taps over one at a time)
    at = Math.max(at, t, now());
    e.stopPropagation();
    if (e.cancelable !== false && e.preventDefault) e.preventDefault();
  };
  if (root && root.addEventListener) root.addEventListener('click', onClick, true);
  return {
    mark() { at = now(); },
    fresh,
    destroy() { if (root && root.removeEventListener) root.removeEventListener('click', onClick, true); },
  };
}
