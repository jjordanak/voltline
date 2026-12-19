// Voltline app — boot and wiring. Creates the save store, settings, renderer (+ optional venues / effects),
// audio, HUD, input, the DOM UI and the session, starts the fixed-step loop, and looks after everything that
// belongs to the page rather than to a race: visibility (pause, storage-stale check, day roll), resize and
// orientation, the screen wake lock, the service worker and the debug / screenshot switches (SPEC §5, §6).

import * as meta from '../meta/index.js';
import { DT } from '../core/index.js';
import { createUI, DEFAULT_SETTINGS } from '../ui/ui.js';
import { createHud } from '../ui/hud/hud.js';
import { createInput } from '../ui/input.js';
import { createAudio } from '../audio/index.js';
import { createRenderer } from '../render/renderer.js';
import { createLoop } from './loop.js';
import { createPersist, sandboxStorage } from './persist.js';
import { createSession } from './session.js';
import { attachRenderPlugins } from './plugins.js';
import { parseFlags, installDebug, runShot } from './debug.js';
import { createSwUpdater } from './swupdate.js';
import { createMenuQueue } from './menuQueue.js';

// The boot guard (src/app/boot.js, a classic script) stops watching: from here on this file reports its own failures.
if (window.__vlBoot) window.__vlBoot.started();
const flags = parseFlags(location.search);
const errors = [];
window.addEventListener('error', (e) => { errors.push(String(e.message || e.error || e)); });
window.addEventListener('unhandledrejection', (e) => { errors.push(String(e.reason && e.reason.message ? e.reason.message : e.reason)); });

const NOTICE_TEXT = {
  stale: { title: 'Progress updated', sub: 'A newer save from another tab was loaded' },
  quota: { title: 'Storage is full', sub: 'Progress is kept only until this page closes' },
  save_lost: { title: 'Save could not be read', sub: 'A new save was started' },
  slot_recovered: { title: 'Save repaired', sub: 'One damaged copy was replaced' },
  restored_backup: { title: 'Backup restored', sub: 'The last good save was loaded' },
  newer_schema: { title: 'Save is from a newer version', sub: 'Update Voltline: nothing here will be saved' },
  memory_only: { title: 'Storage is blocked', sub: 'Progress lasts until this page closes' },
  test_date: { title: `Test date ${flags.today || ''}`, sub: 'Nothing is saved while ?today= is in the address' },
};

/** localStorage: the quality step the governor settled on, per screen bucket (R2-APP-10). */
const QSTEP_KEY = 'voltline.qstep';
/** A live race must have run this many sim seconds before its governor step is remembered. */
const QSTEP_MIN_RACE_S = 15;
/** localStorage: when persistent storage was last asked for and whether it was granted (R2-APP-08). */
const PERSIST_ASK_KEY = 'voltline.persistask';
/** A refused persistent-storage request is asked again after this long (Chrome decides by engagement, no prompt). */
const PERSIST_ASK_EVERY_MS = 7 * 86400000;

/**
 * The screen bucket the remembered quality step belongs to: the long and short screen sides (to 40 px, either
 * orientation) and the device pixel ratio (to 0.25). A phone and an external monitor do not share a step.
 * @returns {string}
 */
function screenBucket() {
  const s = window.screen || {};
  const w = s.width || window.innerWidth || 0;
  const h = s.height || window.innerHeight || 0;
  const r40 = (x) => Math.round(x / 40) * 40;
  const dpr = Math.round((window.devicePixelRatio || 1) * 4) / 4;
  return `${r40(Math.max(w, h))}x${r40(Math.min(w, h))}@${dpr}`;
}

/**
 * True in an iOS / iPadOS browser tab (not the Home Screen app): WebKit deletes the script-written storage of a
 * site after 7 days without a visit there; Home Screen web apps are exempt (R2-APP-08).
 * @returns {boolean}
 */
function iosBrowserTab() {
  const nav = window.navigator || {};
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  if (!ios) return false;
  const mm = (q) => { try { return !!(window.matchMedia && window.matchMedia(q).matches); } catch (e) { return false; } };
  return !(nav.standalone === true || mm('(display-mode: standalone)') || mm('(display-mode: fullscreen)'));
}

function fatal(title, text) {
  if (window.__vlBoot && window.__vlBoot.fatal) { window.__vlBoot.fatal(title, text, false); return; }
  const box = document.getElementById('fatal');
  if (!box) return;
  box.querySelector('h1').textContent = title;
  box.querySelector('p').textContent = text;
  box.hidden = false;
  const splash = document.getElementById('splash');
  if (splash) splash.remove();
}

async function boot() {
  const canvas = document.getElementById('scene');
  const hudRoot = document.getElementById('hud');
  const uiRoot = document.getElementById('ui');
  const fpsBox = document.getElementById('fps');
  const today = () => flags.today || meta.dayKeyOf(new Date());

  // ---- save and settings ----
  const pendingNotices = [];
  let ui = null;
  let session = null;
  const showNotice = (what) => {
    const n = NOTICE_TEXT[what];
    if (!n) return;
    if (ui && ui.toasts) ui.toasts.push({ icon: 'info', accent: what === 'stale' || what === 'slot_recovered' ? 'var(--vl-arc)' : 'var(--vl-amber)', title: n.title, sub: n.sub, coins: 0 });
    else pendingNotices.push(what);
    if (what === 'stale' && ui) ui.refresh();
  };
  // ?debug=1&today=…: a test date runs on an in-memory copy of the stored save, so it can never reach the real one
  const persist = flags.today
    ? createPersist({ meta, today, onNotice: showNotice, storage: sandboxStorage(meta), persistent: false, memoryNotice: 'test_date' })
    : createPersist({ meta, today, onNotice: showNotice });
  persist.load();
  persist.rollDay();
  let settings = { ...DEFAULT_SETTINGS, ...(persist.getSettings() || {}) };

  // ---- renderer (+ optional modules), audio, HUD, input ----
  // R2-APP-10: in `auto` the governor starts from the step it settled on in earlier sessions on this screen, not from
  // the user-agent guess (never in ?shot=1: the same URL must give the same picture).
  const quality = flags.q || settings.quality || 'auto';
  const learnt = quality === 'auto' && !flags.shot ? (persist.getJson(QSTEP_KEY) || {})[screenBucket()] : undefined;
  let renderer;
  try {
    renderer = createRenderer(canvas, { quality, startStep: Number.isInteger(learnt) && learnt >= 0 ? learnt : undefined });
  } catch (e) {
    console.error(e);
    fatal('Voltline needs WebGL 2', 'This browser or device cannot draw the game. Try a current version of Chrome, Safari, Firefox or Edge.');
    return;
  }
  const plugins = await attachRenderPlugins(renderer);
  for (const f of plugins.failed) console.warn(`[voltline] optional module "${f.id}" was not attached: ${f.error}`);
  let audio = null;
  try { audio = createAudio(); } catch (e) { console.warn('[voltline] audio is off:', e && e.message ? e.message : e); }
  const applyVolumes = () => { if (audio) audio.setVolumes({ master: settings.master, music: settings.music, sfx: settings.sfx }); };
  applyVolumes();
  const hud = createHud(hudRoot);
  const input = createInput({
    surface: hudRoot, haptics: settings.haptics !== false, buttons: settings.touchButtons !== false, leftHanded: !!settings.leftHanded,
    sensitivity: settings.sensitivity > 0 ? settings.sensitivity : 1, // FIX(review-ui) R1-UI-05: a stored sensitivity applies from boot
    onPause: () => {
      if (!session || !session.live) return;
      if (session.finished) { session.pause(); return; }   // R2-APP-01: scored already: the results come now
      if (session.versus && ui.modes && ui.modes.versusPause) ui.modes.versusPause(0);
      else ui.pause();
    },
    onRestart: () => { if (session && session.live && !session.paused) session.restart(); },
  });
  input.setEnabled(false);

  // ---- wake lock (if the browser has one): held while a race is on screen and running ----
  let wakeLock = null;
  let wantWake = false;
  async function syncWake() {
    if (!navigator.wakeLock) return;
    try {
      if (wantWake && !wakeLock && !document.hidden) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!wantWake && wakeLock) {
        const w = wakeLock;
        wakeLock = null;
        await w.release();
      }
    } catch (e) { wakeLock = null; }
  }

  function rollDay() {
    if (session && session.live) return;
    const out = persist.rollDay();
    if (out.rolled && ui) {
      ui.refresh();
      const top = ui.current();
      if (top && top.name === 'home') ui.flushSavedToasts();
    }
  }

  // R2-APP-10: after a live race that ran long enough for the governor to settle, remember its step for this screen
  // (not after split-screen versus: two views cost more than the one of every other race)
  function rememberQualityStep() {
    const i = renderer.info;
    const run = session && session.run;
    const race = run ? run.race : null;
    if (flags.q || flags.shot || i.quality !== 'auto' || !race || !(race.time >= QSTEP_MIN_RACE_S)) return;
    if (run.views && run.views.length > 1) return;
    if (!Number.isInteger(i.step)) return;
    const all = persist.getJson(QSTEP_KEY);
    const next = all && typeof all === 'object' && !Array.isArray(all) ? all : {};
    const key = screenBucket();
    if (next[key] === i.step) return;
    next[key] = i.step;
    persist.setJson(QSTEP_KEY, next);
  }

  function applySettings(all) {
    const before = settings;
    settings = { ...DEFAULT_SETTINGS, ...all };
    applyVolumes();
    if (before.quality !== settings.quality && !flags.q) {
      renderer.setQuality(settings.quality || 'auto');
      if (settings.quality && settings.quality !== 'auto') persist.removeItem(QSTEP_KEY);   // R2-APP-10: relearn after
    }
    if (session) session.applySettings(settings, before);
    if (fpsBox) fpsBox.hidden = !settings.showFps;
  }

  // ---- the app interface of the UI (docs/status/ui-shell.md, ui-garage.md) ----
  const app = {
    getSave: () => persist.save,
    setSave: (next) => persist.write(next),
    today,
    startEvent: (spec) => session.start(spec),
    pauseRace: () => session.pause(),
    resumeRace: () => session.resume(),
    restartRace: () => session.restart(),
    quitRace: () => session.quit(),
    forfeitRace: () => session.forfeit(),
    setBackdrop: (name, params) => session.setBackdrop(name, params),
    getSettings: () => persist.getSettings(),
    setSettings: (all) => { persist.setSettings(all); applySettings(all); },
    qualityTier: () => renderer.info.tier,
    inputMode: () => input.mode(),
    dailyRef: (dayKey) => session.dailyRef(dayKey),
    siteUrl: () => `${location.origin}${location.pathname}`,
    importPreview: (text) => persist.importPreview(text),
    importSave: (text) => persist.importSave(text),
    resetProgress: () => persist.resetProgress(),
    renderer,
    audio,
    store: persist.store,
    // R2-APP-08: the profile's save section warns an iOS browser tab (WebKit's 7-day storage cap)
    storageNote: () => (iosBrowserTab() ? 'Safari deletes the data of a website you have not opened for 7 days. Add Voltline to your Home Screen (Share, then Add to Home Screen) to keep your progress, or export it now and then.' : null),
  };
  if (!persist.persistent) app.storage = persist.storage;

  // R2-APP-08: the first committed race makes the progress worth keeping: ask for persistent storage, so the browser
  // does not evict it under storage pressure (Chrome grants by engagement without a prompt; Firefox asks once).
  let persistAsked = false;
  function askPersistentStorage() {
    if (persistAsked || !persist.persistent) return;
    persistAsked = true;
    const st = navigator.storage;
    if (!st || typeof st.persist !== 'function') return;
    const last = persist.getJson(PERSIST_ASK_KEY);
    if (last && last.granted === false && Date.now() - Number(last.at || 0) < PERSIST_ASK_EVERY_MS) return;
    Promise.resolve()
      .then(() => (typeof st.persisted === 'function' ? st.persisted() : false))
      .then((already) => (already ? true : st.persist()))
      .then((granted) => { persist.setJson(PERSIST_ASK_KEY, { at: Date.now(), granted: !!granted }); })
      .catch(() => { /* not allowed here (private mode, an embedded frame): the save stays best-effort */ });
  }

  ui = createUI({ meta, app, root: uiRoot });
  session = createSession({
    meta, persist, renderer, audio, ui, hud, input, today,
    settings: () => settings,
    onLive: (on) => {
      wantWake = on;
      syncWake();
      if (!on && !session.live) rememberQualityStep();     // the race is over (not a pause)
      // R2-APP-02: a race that goes live while the WebGL context is lost waits paused, as after a loss mid-race
      if (on && renderer.info.contextLost) setTimeout(pauseLiveRace, 0);
    },
    beforeStart: () => { if (persist.refreshIfStale()) ui.refresh(); rollDay(); },
  });
  session.on('end', (r) => {
    const commit = r && r.payload ? r.payload.commit : null;
    if (r && r.payload && !(commit && commit.ok === false)) askPersistentStorage();
  });
  session.applySettings(settings, null);
  if (fpsBox) fpsBox.hidden = !settings.showFps;

  // ---- things that wait for the menus (src/app/menuQueue.js) ----
  // A challenge link that arrives as a fragment change during a race opens once the menus are back, not over the
  // results (R2-APP-04); the "Update downloaded" toast and its sound wait until no race is live (R2-APP-11). A race
  // that is still loading counts as live: a toast shown under the loading veil would stay over the start of the race,
  // and a sheet opened there would be closed by the HUD a moment later (R3-SE-05).
  const afterRace = createMenuQueue({
    live: () => session.live || session.starting,
    screen: () => { const t = ui.current(); return t ? t.name : null; },
  });
  function showUpdateToast() {
    ui.toasts.push({ icon: 'info', accent: 'var(--vl-arc)', title: 'Update downloaded', sub: 'It switches on the next time you open Voltline', coins: 0 });
  }
  function receiveLink(href) {
    if (!ui.modes || !ui.modes.receiveLink) return;
    try { ui.modes.receiveLink(href, { fromLocation: true }); } catch (e) { console.error(e); }
  }

  // ---- the loop ----
  const LOOP_FRAME = Object.freeze({ loop: true });
  let fpsTick = 0;
  let pausedClass = false;
  let liveClass = false;
  const loop = createLoop({
    dt: DT,
    canStep: () => !document.hidden && session.canStep(),
    step: () => session.tick(),
    frame: (alpha, realDt) => {
      session.frame(alpha, realDt, LOOP_FRAME);           // from the display loop: menus may skip frames
      if (afterRace.size) afterRace.flush();
      // `html.vl-paused` hides the coach's prompt while the pause sheet is up (index.html)
      if (session.paused !== pausedClass) {
        pausedClass = session.paused;
        document.documentElement.classList.toggle('vl-paused', pausedClass);
      }
      // `html.vl-live`: a race with the player in it is on screen (the frame-rate readout shows only then, R2-APP-13)
      if (session.live !== liveClass) {
        liveClass = session.live;
        document.documentElement.classList.toggle('vl-live', liveClass);
      }
      if (settings.showFps && fpsBox && ++fpsTick % 20 === 0) {
        const i = renderer.info;
        fpsBox.textContent = `${Math.round(i.fps)} fps · ${i.tier}${i.scale < 1 ? ` ×${i.scale}` : ''} · ${i.calls} calls`;
      }
    },
  });

  // ---- page events ----
  let updater = null;                         // the service-worker update controller (normal start only)
  function onResize() {
    renderer.resize();
    if (hud.resize) hud.resize();
    session.resize();
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 60));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  // The race must not run on while the player cannot see it: a hidden tab, or a lost WebGL context (the scene is
  // black until the context is restored). Paused through the UI, so the pause sheet is up; never resumed by itself.
  // A race in its finish hold is scored already: no pause sheet (R2-APP-01); a hidden tab stops its sim anyway
  // (the loop does not step while hidden) and the audio suspends itself. A hold that loses the WebGL context brings
  // its results at the next display frame (session.frame, R3-SE-13).
  function pauseLiveRace() {
    if (!session.live || session.paused || session.finished) return;
    if (session.versus && ui.modes && ui.modes.versusPause) ui.modes.versusPause(0);
    else ui.pause();
  }
  canvas.addEventListener('webglcontextlost', pauseLiveRace);
  // R2-APP-02: the sim never steps while the context is lost (session.canStep). A race that went live during the
  // loss and is somehow not paused is paused now, so it does not start under the player the moment the picture is back.
  // (Read at the event: a race waiting to resume is paused here and goes on by itself after its first new frame.)
  canvas.addEventListener('webglcontextrestored', pauseLiveRace);
  // R2-APP-04: a #g= / #d= link opened while the game is already open in this tab arrives as a fragment change
  // (no reload). nav.js leaves such popstates alone, and receiveLink strips the fragment, so it is handled once.
  window.addEventListener('hashchange', () => {
    const href = location.href;
    if (/[#?&][gd]=/.test(href)) afterRace.whenMenus('link', () => receiveLink(href));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseLiveRace();
      persist.flush();
      syncWake();
    } else {
      loop.resetClock();
      if (!session.live) {
        if (persist.refreshIfStale()) ui.refresh();
        rollDay();
      }
      syncWake();
      if (updater) updater.check();             // a phone app comes back after hours: look for a new version
    }
  });
  window.addEventListener('pagehide', () => persist.flush());
  window.addEventListener('storage', (e) => {
    // another tab wrote the save (02 §11.4): take it over unless an event is running here
    if (!e.key || e.key.indexOf('voltline.save') !== 0 || session.live) return;
    if (persist.refreshIfStale()) ui.refresh();
  });
  setInterval(rollDay, 60000);

  // ---- debug, screenshot mode ----
  const ctx = { app, meta, session, ui, hud, persist, loop, renderer, audio, plugins, today, errors };
  let vl = null;
  if (flags.debug || flags.shot) vl = installDebug(ctx);
  const splash = document.getElementById('splash');
  if (flags.shot) {
    try {
      const out = await runShot(ctx, flags);
      vl.shot = out;
    } catch (e) {
      console.error(e);
      errors.push(String(e && e.message ? e.message : e));
    }
    if (splash) splash.remove();
    vl.ready = true;
    return;
  }

  // ---- normal start ----
  updater = registerServiceWorker(ui, session, () => afterRace.whenMenus('update', showUpdateToast, { overResults: true }));
  if (vl) vl.sw = updater;
  loop.start();
  ui.showTitle();
  if (splash) splash.remove();
  for (const n of pendingNotices) showNotice(n);
  const resumed = session.resumeRanked();
  if (resumed && resumed.action !== 'none' && resumed.action !== 'discard' && ui.modes && ui.modes.rankedNotice) {
    ui.modes.rankedNotice({ action: resumed.action, summary: resumed.summary });
  }
  // a ghost challenge (#g= / ?g=) or a Daily link (#d=) in the URL
  if (ui.modes && ui.modes.receiveLink) {
    try { ui.modes.receiveLink(location.href, { fromLocation: true }); } catch (e) { console.error(e); }
  }
  if (vl) vl.ready = true;
}

/**
 * Register the service worker (offline play from the second load on) and look after updates (src/app/swupdate.js):
 * checked at boot and when the page becomes visible again, switched on at an idle moment on the title screen soon
 * after a start (one reload), otherwise announced and switched on at the next start.
 * @param {object} ui
 * @param {object} session
 * @param {() => void} announce show the "Update downloaded" toast (main.js holds it while a race is live)
 * @returns {object|null} the update controller
 */
function registerServiceWorker(ui, session, announce) {
  if (!('serviceWorker' in navigator)) return null;
  if (flags.nosw) {
    navigator.serviceWorker.getRegistrations().then((list) => list.forEach((r) => r.unregister())).catch(() => {});
    if (window.caches) caches.keys().then((keys) => keys.filter((k) => k.indexOf('voltline-') === 0).forEach((k) => caches.delete(k))).catch(() => {});
    return null;
  }
  if (!window.isSecureContext) return null;
  let store = null;
  try { store = window.sessionStorage; } catch (e) { store = null; }
  const updater = createSwUpdater({
    sw: navigator.serviceWorker,
    store,
    now: () => performance.now(),
    idle: () => {
      const top = ui.current();
      return !document.hidden && !session.live && !!top && top.name === 'title';
    },
    announce,
    reload: () => location.reload(),
  });
  updater.start().catch((e) => console.warn('[voltline] service worker not registered:', e && e.message ? e.message : e));
  return updater;
}

boot().catch((e) => {
  console.error(e);
  errors.push(String(e && e.message ? e.message : e));
  fatal('Voltline could not start', String(e && e.message ? e.message : e));
});
