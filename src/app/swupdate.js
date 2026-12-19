// Voltline app — the page side of the service worker: registration, update checks, and switching a new version on.
//
// sw.js serves every shipped file cache-first from the cache of the version it installed, so a deployed version
// reaches the player only as a new worker:
//   1. found by `reg.update()` at boot and whenever the page becomes visible again (at most every 15 minutes);
//   2. installed in the background (sw.js caches and checks the complete set) and then WAITING;
//   3. switched on at an idle moment on the title screen soon after a start: the page posts `skip-waiting`, waits
//      for the new worker to take control (`controllerchange`) and then reloads once (sessionStorage guard);
//   4. found any later, it shows the "Update downloaded" toast and is switched on at the next start (or by the
//      browser itself once every page of the app is closed). A running game is never switched under the player.
// Every browser object is injected, so the flow runs under `node --test` with fakes (tests/app/sw.test.mjs).

/** Update checks while the page stays open: at most this often (visibility changes). */
export const UPDATE_EVERY_MS = 15 * 60 * 1000;
/** A waiting version may reload the page only this soon after the start (the title screen is the first screen). */
export const APPLY_WINDOW_MS = 30000;
/** … and not before this: the title and its attract race are up, nothing is loading. */
export const IDLE_DELAY_MS = 2500;
/** After `skip-waiting`, how long to wait for the new worker to take control before leaving it for the next start. */
export const ACTIVATE_WAIT_MS = 15000;
/** sessionStorage key of the one-reload guard. */
export const RELOAD_KEY = 'voltline.swreload';

/**
 * Create the update controller.
 * @param {object} o
 * @param {object} o.sw `navigator.serviceWorker`
 * @param {() => boolean} o.idle true while nothing is at stake: the title screen is up, no race, the page visible
 * @param {() => void} o.announce show the "Update downloaded" toast (called at most once)
 * @param {() => void} o.reload reload the page (`location.reload()`)
 * @param {{ getItem: Function, setItem: Function, removeItem: Function }} [o.store] sessionStorage
 * @param {() => number} [o.now] ms clock (performance.now)
 * @param {(fn: Function, ms: number) => any} [o.later] setTimeout
 * @param {string} [o.script] worker script URL
 * @returns {{ start: () => Promise<object|null>, check: (force?: boolean) => void, tryApply: () => boolean,
 *   readonly state: object }}
 */
export function createSwUpdater(o) {
  const sw = o.sw;
  const now = o.now || (() => Date.now());
  const later = o.later || ((fn, ms) => setTimeout(fn, ms));
  const store = o.store || null;
  const get = (k) => { try { return store ? store.getItem(k) : null; } catch (e) { return null; } };
  const set = (k, v) => { try { if (store) store.setItem(k, v); } catch (e) { /* no guard: at most one reload either way */ } };
  const del = (k) => { try { if (store) store.removeItem(k); } catch (e) { /* nothing to clear */ } };
  const hadController = !!sw.controller;              // no controller: the first install, never an "update"
  const reloadedOnce = get(RELOAD_KEY) === '1';       // this tab has already reloaded for an update
  let reg = null;
  let started = now();
  let lastCheck = -Infinity;
  let applying = false;
  let reloading = false;
  let announced = false;
  let checks = 0;

  const inWindow = () => now() - started <= APPLY_WINDOW_MS;
  const announce = () => {
    if (announced) return;
    announced = true;
    try { o.announce(); } catch (e) { console.error(e); }
  };
  const doReload = () => {
    reloading = true;
    set(RELOAD_KEY, '1');
    o.reload();
  };

  /**
   * Switch a waiting version on now if nothing is at stake (see the file header).
   * @returns {boolean} true if `skip-waiting` was posted
   */
  function tryApply() {
    if (!reg || !reg.waiting || !hadController || applying || reloading || reloadedOnce) return false;
    if (!inWindow() || !o.idle()) return false;
    applying = true;
    reg.waiting.postMessage({ type: 'skip-waiting' });
    later(() => {
      if (reloading) return;
      applying = false;                               // the old worker is busy: the browser switches at the next start
      announce();
    }, ACTIVATE_WAIT_MS);
    return true;
  }

  // An installed update: switch it on at the next idle moment of the start-up window, else announce it.
  function settle() {
    if (!reg || !reg.waiting || !hadController || applying || reloading) return;
    const wait = IDLE_DELAY_MS - (now() - started);
    if (wait > 0 && inWindow()) { later(settle, wait); return; }
    if (!tryApply()) announce();
  }

  function watch(w) {
    if (!w) return;
    w.addEventListener('statechange', () => { if (w.state === 'installed') settle(); });
  }

  /**
   * Ask the server for a new version (skipped when the last check was less than UPDATE_EVERY_MS ago).
   * @param {boolean} [force]
   * @returns {void}
   */
  function check(force) {
    if (!reg || typeof reg.update !== 'function') return;
    if (!force && now() - lastCheck < UPDATE_EVERY_MS) return;
    lastCheck = now();
    checks++;
    Promise.resolve().then(() => reg.update()).catch(() => { /* offline: the cached version keeps running */ });
  }

  return {
    /**
     * Register the worker, check for an update and handle a version that is already waiting.
     * @returns {Promise<object|null>} the registration
     */
    async start() {
      started = now();
      sw.addEventListener('controllerchange', () => {
        if (!hadController || reloading || !sw.controller) return;
        // Ours (skip-waiting posted above), or another tab switched the version while this one is still idle.
        if (applying || (!reloadedOnce && inWindow() && o.idle())) doReload();
      });
      reg = await sw.register(o.script || 'sw.js', { updateViaCache: 'none' });
      if (!reg.waiting) del(RELOAD_KEY);
      reg.addEventListener('updatefound', () => watch(reg.installing));
      watch(reg.installing);
      if (reg.waiting) settle();
      check(true);
      return reg;
    },
    check,
    tryApply,
    /** @returns {object} for scripted checks (`window.__vl.sw.state`) */
    get state() {
      return {
        registered: !!reg, waiting: !!(reg && reg.waiting), installing: !!(reg && reg.installing), hadController,
        reloadedOnce, applying, reloading, announced, checks,
      };
    },
  };
}
