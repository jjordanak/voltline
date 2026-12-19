// Settings and page-level fixes of review r1 (R1-APP-02, -03, -07, -09, -10), against the real session with fakes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import { createPersist, sandboxStorage } from '../../src/app/persist.js';
import { dailyCaption } from '../../src/app/plansModes.js';
import { MENU_FRAME_S } from '../../src/app/session.js';
import { REDUCED_MOTION } from '../../src/app/raceView.js';
import { makeHarness, runUntil, TODAY } from './fakes.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const fakeFx = () => {
  const fx = { calls: [], options: { topSpeedLines: 0.35, flash: 1 }, setOptions(o) { this.calls.push({ ...o }); Object.assign(this.options, o); } };
  return fx;
};

test('Reduce motion: the race camera has no shake and a smaller FOV kick, applied live (R1-APP-03)', async () => {
  const h = makeHarness({ settings: { reduceMotion: true } });
  h.renderer.fx = fakeFx();
  await h.session.start({ kind: 'tutorial' });
  const v = h.session.run.views[0];
  assert.equal(v.shake, 0, 'no camera shake (cameras.js treats undefined as full shake)');
  assert.equal(v.fovKick, REDUCED_MOTION.fovKick);
  assert.ok(Math.abs(h.renderer.fx.options.topSpeedLines - 0.35 * REDUCED_MOTION.topSpeedLines) < 1e-9, 'fewer top-speed lines');
  // switched off from the pause sheet: back to full at once, same views
  h.session.pause();
  const before = { touchButtons: true, reduceMotion: true };
  h.session.applySettings({ touchButtons: true, reduceMotion: false }, before);
  assert.equal(h.session.run.views[0], v);
  assert.equal(v.shake, 1);
  assert.equal(v.fovKick, 1);
  assert.equal(h.renderer.fx.options.topSpeedLines, 0.35);
  // and on again, live
  h.session.resume();
  h.session.applySettings({ touchButtons: true, reduceMotion: true }, { touchButtons: true, reduceMotion: false });
  assert.equal(v.shake, 0);
  // the default is the full camera
  const d = makeHarness();
  await d.session.start({ kind: 'tutorial' });
  assert.equal(d.session.run.views[0].shake, 1);
  assert.equal(d.session.run.views[0].fovKick, 1);
});

test('Reduce flashing changed in the pause sheet reaches the effects and the renderer at once (R1-APP-07)', async () => {
  const h = makeHarness();
  h.renderer.fx = fakeFx();
  await h.session.start({ kind: 'tutorial' });
  assert.equal(h.renderer.fx.options.flash, 1);
  h.session.pause();
  const before = { touchButtons: true, reduceFlash: false };
  h.session.applySettings({ ...before, reduceFlash: true }, before);
  assert.equal(h.renderer.fx.calls.at(-1).flash, 0.3, 'fx (and through it renderer.setFlashScale) gets the setting');
  assert.equal(h.hud.shown.settings.reduceFlash, true, 'the HUD too');
  // in a menu (no live race) as well, and without an effects module the renderer's own flash scale is set
  const g = makeHarness();
  const scales = [];
  g.renderer.setFlashScale = (k) => scales.push(k);
  g.session.applySettings({ reduceFlash: true }, { reduceFlash: false });
  g.session.applySettings({ reduceFlash: false }, { reduceFlash: true });
  assert.deepEqual(scales, [0.3, 1]);
});

test('menus are drawn at most 30 times a second; races at display rate; direct draws always (R1-APP-10)', async () => {
  const h = makeHarness();
  h.session.setBackdrop('attract');
  await tick(); await tick();
  assert.equal(h.session.run.role, 'demo');
  const loop = { loop: true };
  const draws = (n, dt) => {
    const f0 = h.renderer.frames;
    for (let i = 0; i < n; i++) { h.session.tick(); h.session.frame(0.5, dt, loop); }
    return h.renderer.frames - f0;
  };
  assert.equal(draws(60, 1 / 60), 30, '60 Hz display: every second frame');
  assert.ok(Math.abs(h.renderer.lastFrame.realDt - 2 / 60) < 1e-9, 'the renderer gets the real time since its last draw');
  assert.equal(h.renderer.lastFrame.idle, true, 'throttled frames do not feed the quality governor');
  assert.equal(draws(120, 1 / 120), 30, '120 Hz display: every fourth frame');
  assert.equal(draws(10, 0.25), 10, 'a slow device draws every frame');
  assert.ok(MENU_FRAME_S <= 1 / 30 + 1e-9);
  // fast-forward and ?shot=1 call frame() directly: always drawn
  const f0 = h.renderer.frames;
  h.session.frame(1, 1 / 60);
  h.session.frame(1, 1 / 60);
  assert.equal(h.renderer.frames - f0, 2);
  // a live race: every frame, and the governor is fed
  h.persist.write(M.completeTutorial(h.persist.save).save);
  await h.session.start({ kind: 'quick', track: 'T3', laps: 1 });
  h.session.fastForward(4);
  assert.equal(draws(60, 1 / 60), 60);
  assert.equal(h.renderer.lastFrame.idle, false);
});

test('the garage showroom: 30 fps while nobody drags it, display rate while dragged and as the spin settles (R1-APP-10)', () => {
  const h = makeHarness();
  const shown = [];
  h.renderer.showroom = () => {};
  h.renderer.showroomFrame = (dt, drag) => shown.push([dt, drag]);
  let drag = null;
  h.ui.modes.showroomDrag = () => drag;
  h.session.setBackdrop('showroom');
  const loop = { loop: true };
  const draws = (n, dt) => { const n0 = shown.length; for (let i = 0; i < n; i++) h.session.frame(0, dt, loop); return shown.length - n0; };
  assert.equal(draws(60, 1 / 60), 30, 'idle turntable: every second frame');
  drag = { dx: 4, dy: 0, active: true };
  assert.equal(draws(30, 1 / 60), 30, 'a finger on the car: every frame, no drag is dropped');
  drag = { dx: 0, dy: 0, active: false };
  assert.equal(draws(54, 1 / 60), 54, 'the spin settles at full rate for about a second');
  assert.ok(draws(60, 1 / 60) <= 32, 'then back to 30 fps');
  const n0 = shown.length;
  h.session.frame(0, 1 / 60);
  assert.equal(shown.length, n0 + 1, 'direct calls always draw');
});

test('?today= runs on an in-memory copy: the test date never reaches the stored save (R1-APP-02)', () => {
  const real = M.memoryStorage();
  const p0 = createPersist({ meta: M, storage: real, today: () => '2026-12-13' });
  p0.load();
  p0.rollDay();
  p0.write(M.debugGrant(p0.save, { unlockAll: true, coins: 100 }, '2026-12-13'));
  real.setItem('voltline.settings', JSON.stringify({ master: 0.4 }));
  const stored = () => JSON.parse(real.getItem('voltline.save.a') || real.getItem('voltline.save.b'));
  const clockOf = (raw) => (raw.save || raw).clock.day;
  const before = clockOf(stored());
  const writes = real.writes;
  // a debug session with ?today=2099-01-01
  const notices = [];
  const p = createPersist({ meta: M, storage: sandboxStorage(M, real), persistent: false, memoryNotice: 'test_date', today: () => '2099-01-01', onNotice: (w) => notices.push(w) });
  p.load();
  assert.deepEqual(notices, ['test_date']);
  assert.equal(p.persistent, false, 'the app then hands this storage to the UI as well (ghosts, settings)');
  assert.equal(p.save.wallet.coins, p0.save.wallet.coins, 'the player\'s progress is there to test with');
  assert.deepEqual(p.getSettings(), { master: 0.4 });
  p.rollDay();
  assert.equal(p.save.clock.day, '2099-01-01');
  p.setSettings({ master: 1 });
  p.setItem('voltline.ranked.pending', '{}');
  assert.equal(real.writes, writes, 'nothing was written to the real storage');
  assert.equal(clockOf(stored()), before);
  // the next real day is a normal day: missions roll, the Daily can start
  const p1 = createPersist({ meta: M, storage: real, today: () => '2026-12-14' });
  p1.load();
  const out = M.rollDay(p1.save, '2026-12-14');
  assert.equal(out.ok, true);
  assert.ok(!out.clockBack, 'no clock_back');
  assert.equal(M.dailyAttemptStart(out.save, '2026-12-14').ok, true);
});

test('the Daily results caption reads like the Daily screen (R1-APP-09)', async () => {
  assert.equal(dailyCaption('2026-12-13', 'TA'), 'Daily · Sun 13 Dec · Time Attack');
  assert.equal(dailyCaption('2027-02-01', 'RUSH'), 'Daily · Mon 1 Feb · Overtake Rush');
  const h = makeHarness();
  h.persist.write(M.debugGrant(h.persist.save, { unlockAll: true, coins: 5000 }, TODAY));
  h.session.setBot(true);
  await h.session.start({ kind: 'daily', dayKey: TODAY });
  runUntil(h, () => h.results.length === 1, 500);
  assert.equal(h.results[0].caption, dailyCaption(TODAY, h.session.race.mode));
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(h.results[0].caption), 'no raw day key');
});
