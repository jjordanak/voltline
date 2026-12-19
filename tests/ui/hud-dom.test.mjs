// The HUD views and the input binding against a small fake DOM (tests/ui/fake-dom.mjs): every mode builds and
// runs behind a real race, the DOM is only touched where a value changed (no per-frame innerHTML, no nodes
// created or removed while racing), both split layouts are laid out as 01 §8.4 / 03 §7.4 say, and pointer and
// key events reach the sim as CarInput.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../../src/core/index.js';
import { driversForRace } from '../../src/core/ai/index.js';
import { createHud } from '../../src/ui/hud/hud.js';
import { createInput } from '../../src/ui/input.js';
import { domStats } from '../../src/ui/hud/dom.js';
import { fmtClock, ordinal } from '../../src/ui/hud/format.js';
import { createFakeDom, mutations } from './fake-dom.mjs';

const NIB = { accel: 24.0, vTop: 46.0, grip: 24.0, brake: 26.0, stabMax: 1.0, stabRec: 0.5, boostDur: 1.2 };
const note = (s) => console.log(`# hud-dom: ${s}`);
const car = (id, driver, gridSlot, skill = 0.7) => ({ id, driver, gridSlot, stats: core.makeStats({ ...NIB }), ai: { skill } });
const AI = ['jun', 'mika', 'roxy', 'tomas', 'ines'];

function configOf(mode, track) {
  const base = { track, seed: 9 };
  switch (mode) {
    case 'TA': return { ...base, mode, laps: 2, cars: [car('you', 'human:0', 0)], medals: { bronze: 21, silver: 20, gold: 19.2, volt: 18.6 } };
    case 'EDGE': return { ...base, mode, duration: 40, cars: [car('you', 'human:0', 0)] };
    case 'RUSH': return { ...base, mode, duration: 45, cars: [car('you', 'human:0', 0)], traffic: { stats: core.makeStats({ ...NIB }), count: 5 } };
    case 'DUEL': return { ...base, mode, laps: 2, cars: [car('you', 'human:0', 0), car('jun', 'ai:jun', 1, 0.75)] };
    case 'ELIM': return { ...base, mode, cars: [0, 1, 2, 3, 4, 5].map((s) => (s === 5 ? car('you', 'human:0', 5) : car(AI[s], `ai:${AI[s]}`, s, 0.6 + 0.04 * s))) };
    case 'VERSUS': return { ...base, mode, laps: 2, cars: [car('p1', 'human:0', 0), car('p2', 'human:1', 1), car('jun', 'ai:jun', 2), car('mika', 'ai:mika', 3)] };
    default: return { ...base, mode: 'RACE', laps: 2, cars: [0, 1, 2, 3, 4, 5].map((s) => (s === 3 ? car('you', 'human:0', 3) : car(AI[s > 3 ? s - 1 : s], `ai:${AI[s > 3 ? s - 1 : s]}`, s, 0.6 + 0.04 * s))) };
  }
}

// Race to DONE behind a HUD, one hud.update per two sim ticks (a 60 fps frame). Returns the counters.
function drive(mode, size, opts = {}) {
  const { root } = createFakeDom(size[0], size[1]);
  const track = core.getTrack(opts.track || 'lamp_loop');
  const config = configOf(mode, track);
  const race = core.createRace(config);
  const bots = driversForRace(race, { human: (i) => ({ kind: 'ai', driverId: 'mika', skill: 0.8 - 0.05 * i }) });
  const hud = createHud(root);
  hud.show({ race, medals: config.medals, settings: opts.settings, series: [1, 0], versusHud: opts.versusHud, cars: opts.cars });
  const afterBuild = { count: mutations.count, childList: mutations.childList, writes: domStats.writes };
  let frames = 0;
  let worst = 0;
  let ticks = 0;
  const hist = [];
  let pending = [];
  const seen = {};
  while (race.state !== 'DONE' && race.time < 300) {
    race.step(bots.inputs(race.snapshot()));
    ticks++;
    for (const e of race.drainEvents()) { pending.push(e); seen[e.type] = (seen[e.type] || 0) + 1; }
    if (ticks % 2 === 0 || race.state === 'DONE') {
      const m0 = mutations.count;
      hud.update(race.snapshot(), pending, opts.extra ? opts.extra(race.snapshot()) : undefined);
      const m = mutations.count - m0;
      if (frames > 0 && m > worst) worst = m;     // the first frame writes every value once
      hist.push(m);
      pending = [];
      frames++;
      if (opts.onFrame) opts.onFrame(race.snapshot(), root, hud, frames);
    }
  }
  hist.sort((a, b) => a - b);
  return {
    race, root, hud, frames, seen, worst, first: hist.length ? hist[hist.length - 1] : 0,
    p50: hist[Math.floor(hist.length * 0.5)], p95: hist[Math.floor(hist.length * 0.95)],
    mutations: mutations.count - afterBuild.count,
    childList: mutations.childList - afterBuild.childList,
    writes: domStats.writes - afterBuild.writes,
  };
}

const textOf = (root, cls) => { const n = root.find(cls); return n ? n.textContent : null; };

test('every mode runs to the flag behind the HUD; only changed values are written, no nodes are created per frame', () => {
  for (const mode of ['RACE', 'TA', 'ELIM', 'DUEL', 'EDGE', 'RUSH', 'VERSUS']) {
    const r = drive(mode, [390, 844]);
    const per = r.mutations / r.frames;
    note(`${mode.padEnd(6)} ${r.frames} frames to ${r.race.state} at ${r.race.time.toFixed(1)} s: ${per.toFixed(2)} DOM mutations per frame ` +
      `(median ${r.p50}, 95th percentile ${r.p95}, worst after the first frame ${r.worst}), child-list changes ${r.childList}`);
    assert.equal(r.race.state, 'DONE', mode);
    assert.equal(r.childList, 0, `${mode}: no element or text node is added or removed while racing`);
    assert.equal(r.writes, r.mutations, `${mode}: the HUD's write counter is the real number of DOM mutations`);
    assert.ok(per < 6, `${mode}: ${per.toFixed(2)} mutations per frame`);
    assert.ok(r.p95 <= 8, `${mode}: 95th percentile ${r.p95}`);
    assert.ok(r.worst <= 60, `${mode}: worst frame ${r.worst} (a lap line or the finish rewrites several read-outs at once)`);
    assert.equal(r.hud.stats.frames, r.frames);
    r.hud.hide();
    assert.equal(r.root.findAll('vh').length, 0, 'hide() removes the views');
    assert.equal(r.root.hidden, true);
  }
});

test('all eleven layouts (2, 3 and 4 lanes, bridges, helix): the HUD builds and runs the first 15 s of a race on each', () => {
  const seen = new Set();
  const hazards = new Set();
  for (const id of Object.keys(core.LAYOUTS)) {
    const { root } = createFakeDom(390, 844);
    const track = core.getTrack(id);
    for (const h of track.hazards) hazards.add(h.type);
    const config = configOf('RACE', track);
    const race = core.createRace(config);
    const bots = driversForRace(race, { human: () => ({ kind: 'ai', driverId: 'mika', skill: 0.8 }) });
    const hud = createHud(root);
    hud.show({ race });
    let pending = [];
    for (let i = 0; i < 120 * 18; i++) {
      race.step(bots.inputs(race.snapshot()));
      for (const e of race.drainEvents()) pending.push(e);
      if (i % 2 === 1) {
        hud.update(race.snapshot(), pending);
        pending = [];
      }
    }
    assert.equal(root.find('vh-lanepips').childNodes.length, track.lanes, `${id}: one lane pip per lane`);
    const sev = root.find('vh-sign').getAttribute('data-sev');
    assert.ok(Number(sev) >= 1 && Number(sev) <= 5, `${id}: the sign shows a corner (severity ${sev})`);
    assert.ok(hud.brakePoint(race.snapshot().cars[3]) >= -1);
    seen.add(track.lanes);
    hud.hide();
  }
  note(`layouts ${Object.keys(core.LAYOUTS).length}, lane counts ${[...seen].sort().join(' / ')}, hazard types ${[...hazards].sort().join(' / ')}`);
  assert.ok(seen.size >= 2, 'more than one lane count was covered');
});

test('race view content: position, field, lap counter, clock, boost cells and the finish stamp follow the snapshot', () => {
  let checked = 0;
  const r = drive('RACE', [390, 844], {
    onFrame(cur, root, hud, frames) {
      if (frames % 30 !== 0) return;
      const me = cur.cars[3];
      const hero = root.find('vh-hero');
      assert.equal(hero.find('vh-num').textContent, String(me.pos), 'position numeral');
      assert.equal(hero.find('vh-hero__suf').textContent, `${ordinal(me.pos)}/6`);
      if (!me.finished) {
        assert.equal(textOf(root, 'vh-lapline'), `LAP${Math.min(2, me.lapsDone + 1)}/2`);
        assert.equal(textOf(root, 'vh-clock'), fmtClock(Math.max(0, cur.time)));
      }
      const full = root.findAll('vh-cell').filter((c) => c.classList.contains('is-full')).length;
      assert.equal(full, Math.floor(me.cu / 25 + 1e-9), 'full boost cells');
      const lanePips = root.find('vh-lanepips').childNodes;
      assert.equal(lanePips.length, cur.lanes);
      assert.ok(lanePips[me.lane].classList.contains('is-cur'), 'current lane pip');
      checked++;
    },
  });
  assert.ok(checked > 20);
  const res = r.race.result(3);
  const banner = r.root.find('vh-banner');
  assert.ok(banner.classList.contains('is-on'));
  assert.equal(banner.getAttribute('data-kind'), 'finish');
  assert.equal(textOf(r.root, 'vh-banner__text'), `${res.position}${ordinal(res.position)}`);
  assert.equal(r.root.findAll('vh-pip').length, 6, 'one order pip per car');
  assert.equal(r.root.findAll('vh-map').length, 1);
  assert.equal(r.root.findAll('vh-pause').length, 1);
});

test('mode panels: medals in Time Attack, chain in Edge Run, level in Overtake Rush, knockout in Elimination, duel bar', () => {
  const ta = drive('TA', [390, 844], { extra: () => ({ ghost: { delta: -0.25, label: 'Jun Okabe', cars: [{ s: 40, d: 0 }] } }) });
  assert.equal(ta.root.findAll('vh-medal').length, 4);
  const best = ta.race.result(0).bestLap;
  assert.ok(best > 0);
  const got = ta.root.findAll('vh-medal').filter((m) => m.classList.contains('is-got')).length;
  const expect = best <= 18.6 ? 4 : best <= 19.2 ? 3 : best <= 20 ? 2 : best <= 21 ? 1 : 0;
  assert.equal(got, expect, `best lap ${best.toFixed(2)} lights ${expect} medal(s)`);
  assert.equal(ta.root.find('vh-hero__cap').textContent, 'BEST');
  assert.equal(ta.root.findAll('vh-order').length, 0, 'no order strip in a solo mode');
  assert.equal(textOf(ta.root, 'vh-delta'), 'JUN−0.25', 'the session\'s ghost delta is shown with the ghost\'s name');

  const edge = drive('EDGE', [844, 390]);
  assert.ok(/^×[1-5]\.[05]$/.test(textOf(edge.root, 'vh-chain')), textOf(edge.root, 'vh-chain'));
  assert.equal(edge.root.find('vh').getAttribute('data-o'), 'l', 'landscape layout');
  assert.equal(textOf(edge.root, 'vh-banner__text'), 'TIME');
  assert.ok(edge.seen.edgeCorner > 0);

  const rush = drive('RUSH', [390, 844]);
  const count = rush.race.snapshot().rush.count;
  assert.equal(rush.root.find('vh-hero').find('vh-num').textContent, String(count), 'the big number is the pass count');
  assert.equal(textOf(rush.root, 'vh-rush__lv'), String(Math.floor(count / 4) + 1));
  assert.equal(rush.root.findAll('vh-gaps').length, 0, 'no gap chips against recycled traffic');

  let lastSeen = false;
  const elim = drive('ELIM', [390, 844], {
    onFrame(cur, root) {
      const me = cur.cars[5];
      const isLast = cur.state === 'RUNNING' && me.mode !== 'ELIMINATED' && me.pos === cur.elim.alive && cur.elim.alive > 1;
      const view = root.find('vh');
      // The class follows at the next 5 Hz gap update.
      if (isLast && view.classList.contains('is-last')) {
        lastSeen = true;
        assert.equal(root.find('vh-gap--behind').find('vh-gap__name').textContent, 'TO SAFETY');
        assert.equal(root.find('vh-gap--ahead').find('vh-gap__name').textContent, 'LAST');
        assert.ok(root.find('vh-order__ko').classList.contains('is-on'), 'knockout line on the order strip');
      }
    },
  });
  assert.ok(lastSeen, 'starting last of six, the player is last at some point');
  assert.ok(elim.seen.eliminated >= 1);
  assert.equal(elim.root.findAll('vh-panel--elim').length, 1);

  const duel = drive('DUEL', [390, 844]);
  assert.equal(duel.root.findAll('vh-duel').length, 1);
  assert.ok(/^[+−]\d/.test(textOf(duel.root, 'vh-duel__val')), textOf(duel.root, 'vh-duel__val'));
  assert.equal(textOf(duel.root, 'vh-duel__rival'), 'JUN');
});

test('versus: two compact views, top half rotated 180° in portrait, side by side upright in landscape; divider with score and pause', () => {
  const p = drive('VERSUS', [390, 844]);
  const lay = p.hud.layout();
  assert.equal(lay.split, 'portrait');
  assert.deepEqual(lay.views.map((v) => [v.x, v.y, v.w, v.h, v.rotate180, v.car]), [[0, 422, 390, 422, false, 0], [0, 0, 390, 422, true, 1]]);
  const views = p.root.findAll('vh');
  assert.equal(views.length, 2);
  assert.ok(views.every((v) => v.classList.contains('vh--compact')));
  assert.equal(views[0].style.transform, '');
  assert.equal(views[1].style.transform, 'rotate(180deg)');
  assert.equal(views[1].style.getPropertyValue('--sb'), 'var(--safe-t, env(safe-area-inset-top, 0px))', 'the rotated half has the notch at its own bottom');
  assert.equal(views[1].style.getPropertyValue('--st'), '20px', 'both halves keep clear of the divider bar');
  assert.equal(p.root.findAll('vh-map').length, 0, 'no minimap in Versus (03 §7.4)');
  assert.equal(p.root.findAll('vh-pause').length, 0, 'pause is on the divider');
  assert.equal(p.root.findAll('vl-hud__barpause').length, 1);
  assert.equal(textOf(p.root, 'vl-hud__score--p1'), '1 : 0');
  assert.equal(textOf(p.root, 'vl-hud__score--p2'), '0 : 1');
  // Each half shows its own car and the gap to the other human.
  const res = [p.race.result(0), p.race.result(1)];
  for (const k of [0, 1]) {
    assert.equal(views[k].find('vh-hero').find('vh-num').textContent, String(res[k].position));
    assert.equal(views[k].find('vh-gap__name').textContent, k === 0 ? 'P2' : 'P1');
  }

  const l = drive('VERSUS', [844, 390]);
  const lay2 = l.hud.layout();
  assert.equal(lay2.split, 'landscape');
  assert.ok(lay2.views.every((v) => !v.rotate180));
  assert.deepEqual(lay2.views.map((v) => v.x), [0, 422]);
  assert.ok(l.root.findAll('vh').every((v) => v.style.transform === ''));
});

test('pause: a tap on the single-player button; a 0.3 s hold on the versus divider', () => {
  const single = createFakeDom(390, 844);
  const track = core.getTrack('lamp_loop');
  let pauses = 0;
  const hud = createHud(single.root);
  hud.show({ race: core.createRace(configOf('RACE', track)), onPause: () => pauses++ });
  single.root.find('vh-pause').dispatch('click');
  assert.equal(pauses, 1);
  assert.equal(single.root.find('vh-pause').getAttribute('data-vl-skip'), '', 'the button is not a throttle surface');

  const vs = createFakeDom(390, 844);
  const hud2 = createHud(vs.root);
  hud2.show({ race: core.createRace(configOf('VERSUS', track)), onPause: () => pauses++ });
  const btn = vs.root.find('vl-hud__barpause');
  btn.dispatch('pointerdown');
  vs.window.advance(200);
  btn.dispatch('pointerup');
  vs.window.advance(400);
  assert.equal(pauses, 1, 'released after 0.2 s: nothing');
  btn.dispatch('pointerdown');
  vs.window.advance(310);
  assert.equal(pauses, 2, 'held 0.3 s: pause');
});

test('input binding: pointers on the surface, HUD buttons skipped, on-screen buttons, keys, release on blur', () => {
  const { root, window } = createFakeDom(390, 844);
  let pauses = 0;
  const input = createInput({ surface: root, players: 1, onPause: () => pauses++ });
  const ptr = (type, id, x, y, extra = {}) => root.dispatch(type, { pointerId: id, clientX: x, clientY: y, timeStamp: window.performance.now(), pointerType: 'touch', button: 0, ...extra });

  assert.deepEqual({ ...input.sample(0) }, { throttle: false, lane: 0, boost: false });
  ptr('pointerdown', 1, 200, 600);
  assert.equal(input.sample(0).throttle, true, 'the whole surface is the throttle');
  window.advance(300);
  ptr('pointermove', 1, 200, 600);
  window.advance(40);
  ptr('pointermove', 1, 240, 600);
  assert.deepEqual({ ...input.sample(0) }, { throttle: true, lane: 1, boost: false });
  assert.equal(input.sample(0).lane, 0);
  ptr('pointerup', 1, 240, 600);
  assert.equal(input.sample(0).throttle, false);
  assert.equal(input.mode(), 'touch');

  // A pointer that goes down on a HUD button (inside [data-vl-skip]) is not a throttle.
  ptr('pointerdown', 2, 360, 30, { target: { closest: (sel) => (sel === '[data-vl-skip]' ? {} : null) } });
  assert.equal(input.sample(0).throttle, false);

  // On-screen buttons generate the same edge events and are not a throttle either.
  const host = root.ownerDocument.createElement('div');
  const group = input.mountButtons(0, host);
  input.setOptions({ buttons: true });
  assert.equal(group.hidden, false);
  assert.equal(group.getAttribute('data-vl-skip'), '');
  const [left, right, boost] = group.childNodes;
  input.setRaceState('RUNNING');
  right.dispatch('pointerdown');
  boost.dispatch('pointerdown');
  left.dispatch('pointerdown');
  assert.deepEqual({ ...input.sample(0) }, { throttle: false, lane: 1, boost: true });
  assert.deepEqual({ ...input.sample(0) }, { throttle: false, lane: -1, boost: false });
  input.setRaceState('COUNTDOWN');
  boost.dispatch('pointerdown');
  assert.equal(input.sample(0).boost, false, 'boost is ignored until GO');
  input.setOptions({ buttons: false });
  assert.equal(group.hidden, true);
  input.setOptions({ leftHanded: true, buttons: true });
  assert.ok(group.classList.contains('vl-ibtns--lefty'));

  // Keys.
  const key = (type, code, repeat = false) => window.dispatch(type, { code, repeat, target: {} });
  key('keydown', 'Space');
  assert.equal(input.sample(0).throttle, true);
  assert.equal(input.mode(), 'keys');
  key('keydown', 'ArrowLeft');
  key('keydown', 'ArrowLeft', true);
  assert.equal(input.sample(0).lane, -1);
  assert.equal(input.sample(0).lane, 0);
  key('keydown', 'Escape');
  assert.equal(pauses, 1);
  window.dispatch('blur');
  assert.equal(input.sample(0).throttle, false, 'a held key is released when the window loses focus');
  key('keydown', 'Space');
  input.setEnabled(false);
  assert.deepEqual({ ...input.sample(0) }, { throttle: false, lane: 0, boost: false }, 'disabled (menus, pause): neutral');
  input.setEnabled(true);
  assert.equal(input.sample(0).throttle, false, 'nothing is held after re-enabling');

  // Two players: the HUD hands the layout over; each half is its own throttle.
  input.setOptions({ players: 2 });
  ptr('pointerdown', 5, 200, 700);
  ptr('pointerdown', 6, 200, 100);
  assert.deepEqual([input.sample(0).throttle, input.sample(1).throttle], [true, true]);
  ptr('pointerup', 5, 200, 700);
  assert.deepEqual([input.sample(0).throttle, input.sample(1).throttle], [false, true]);
  ptr('pointerup', 6, 200, 100);
  ptr('pointerdown', 7, 200, 424);
  assert.deepEqual([input.sample(0).throttle, input.sample(1).throttle], [false, false], 'within 8 px of the divider: ignored');
  key('keydown', 'KeyW');
  key('keydown', 'ArrowUp');
  assert.deepEqual([input.sample(0).throttle, input.sample(1).throttle], [true, true]);
  input.destroy();
  assert.equal(window.listenerCount('keydown'), 0, 'destroy() removes the listeners');
  assert.equal((root.listeners.pointerdown || []).length, 0);
});

test('hud + input: the HUD mounts the buttons in each view and gives the input its layout', () => {
  const { root } = createFakeDom(390, 844);
  const track = core.getTrack('lamp_loop');
  const input = createInput({ surface: root, players: 1 });
  const hud = createHud(root);
  hud.show({ race: core.createRace(configOf('VERSUS', track)), input, settings: { touchButtons: true } });
  assert.equal(input.layout().split, 'portrait');
  const groups = root.findAll('vl-ibtns');
  assert.equal(groups.length, 2);
  assert.ok(groups.every((g) => g.classList.contains('vl-ibtns--spread') && g.hidden === false), 'versus: lane buttons in the corners, boost between (03 §7.4)');
  assert.equal(groups[1].parentNode.parentNode, root.findAll('vh')[1], 'player 2\'s buttons live in the rotated view');
  groups[1].childNodes[1].dispatch('pointerdown');
  assert.equal(input.sample(1).lane, 1);
  assert.equal(input.sample(0).lane, 0);
  hud.show({ race: core.createRace(configOf('RACE', track)), input, settings: { touchButtons: false } });
  assert.equal(input.layout().split, null, 'a single-player race after a versus race');
  assert.equal(root.findAll('vl-ibtns').length, 1);
  assert.equal(root.find('vl-ibtns').hidden, true);
  hud.hide();
  assert.equal(root.findAll('vl-ibtns').length, 0);
});
