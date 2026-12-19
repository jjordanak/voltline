// Fakes for the app tests: a renderer, HUD, UI, input and audio that record what the session does to them.
// No DOM. The meta, the sim, the AI and the ghost code are the real ones.

import * as M from '../../src/meta/index.js';
import { createPersist } from '../../src/app/persist.js';
import { createSession } from '../../src/app/session.js';

export const TODAY = '2026-12-12';

/**
 * A ghost payload store with the surface of src/ui/screens/modeKit.js `ghostStore`, on any storage adapter.
 * @param {object} storage
 * @returns {object}
 */
export function fakeGhostStore(storage) {
  const P = 'voltline.ghost.';
  return {
    pb: (slotKey, classId) => storage.getItem(`${P}${slotKey}.${classId}`),
    pbPut: (slotKey, classId, payload) => { storage.setItem(`${P}${slotKey}.${classId}`, payload); return true; },
    daily: () => storage.getItem(`${P}daily`),
    dailyPut: (payload) => { storage.setItem(`${P}daily`, payload); return true; },
    rxGet: (id) => storage.getItem(`${P}rx.${id}`),
    rxPut: (id, payload) => { storage.setItem(`${P}rx.${id}`, payload); return true; },
    rxTouch: () => {},
  };
}

/**
 * Build a session wired to fakes.
 * @param {{ save?: (save: object) => object, settings?: object }} [o] save: transform applied to the fresh save
 * @returns {object} { M, persist, session, log, ui, hud, renderer, input, audio, results, storage }
 */
export function makeHarness(o = {}) {
  const storage = M.memoryStorage();
  const persist = createPersist({ meta: M, storage, today: () => TODAY });
  persist.load();
  persist.rollDay();
  if (o.save) persist.write(o.save(persist.save));
  const log = [];
  const results = [];
  const renderer = {
    loads: [], frames: 0, lastFrame: null,
    async loadRace(cfg) { this.loads.push(cfg); },
    frame(f) { this.frames++; this.lastFrame = { time: f.cur.time, cars: f.cur.cars.length, events: f.events.length, views: f.views.length, realDt: f.realDt, idle: !!f.idle }; },
    setCamera() {}, setBrakeMarker() {}, resize() {},
  };
  const hud = {
    shown: null, updates: 0, events: 0, banners: [],
    show(cfg) { this.shown = cfg; },
    update(cur, ev) { this.updates++; this.events += ev.length; },
    hide() { this.shown = null; },
    banner(b) { this.banners.push(b); },
    layout() { return { split: null, views: [{ x: 0, y: 0, w: 390, h: 844, rotate180: false, car: 0 }] }; },
    brakePoint() { return -1; },
  };
  const input = {
    enabled: false, held: { throttle: false, lane: 0, boost: false },
    sample() { return this.held; },
    setEnabled(on) { this.enabled = on; }, setOptions() {}, setRaceState() {},
  };
  const audio = { frames: 0, music: [], frame() { this.frames++; }, setMusic(m) { this.music.push(m); }, setRace() {}, stopRace() {}, tick() {}, ui() {}, stinger() {} };
  const ui = {
    mode: 'menu', tips: [], prompts: [], veil: null,
    showHud() { this.mode = 'race'; log.push(['showHud']); },
    showResults(p) { this.mode = 'results'; results.push(p); log.push(['showResults', p.kind || (p.result && p.result.context)]); },
    showMenus() { this.mode = 'menu'; log.push(['showMenus']); },
    pause() { log.push(['pause']); },
    showVeil(t) { this.veil = t; }, hideVeil() { this.veil = null; },
    toasts: { push: (t) => log.push(['toast', t.title, t.sub]) },
    tutorial: {
      prompt: (id, opts) => ui.prompts.push([id, opts && opts.step]), hide: () => {},
      tip: (id) => { if (ui.tips.includes(id)) return false; ui.tips.push(id); return true; },
    },
    modes: {
      ghosts: fakeGhostStore(storage),
      versusReady: async () => true,
      versusResult: async (info) => { log.push(['versusResult', info.series.score.join(':'), info.series.done]); return info.series.done ? 'exit' : 'next'; },
    },
  };
  const settings = { touchButtons: true, ...(o.settings || {}) };
  const live = [];
  const session = createSession({
    meta: M, persist, renderer, audio, ui, hud, input, settings: () => settings, today: () => TODAY, onLive: (on) => live.push(on),
  });
  return { M, persist, session, log, ui, hud, renderer, input, audio, results, storage, live };
}

/**
 * Fast-forward the session until `done()` or the limit.
 * @param {object} h harness
 * @param {() => boolean} done
 * @param {number} [maxS] sim seconds
 * @returns {number} sim seconds stepped
 */
export function runUntil(h, done, maxS = 600) {
  let t = 0;
  while (!done() && t < maxS) { h.session.fastForward(1); t += 1; }
  return t;
}
