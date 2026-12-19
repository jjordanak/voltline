// Review r2, app area: regression tests for R2-APP-01, -02, -03, -05, -06 and -12 (session, plans, ghosts) against
// the real meta / sim / AI / ghost code with the fake renderer / HUD / UI of tests/app/fakes.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, runUntil, TODAY } from './fakes.mjs';
import * as MM from '../../src/meta/index.js';
import { hash32 } from '../../src/core/index.js';
import { refRun } from '../../src/core/ai/index.js';
import { createGhostSet } from '../../src/app/ghosts.js';
import { dailyRefFor, dailyRefStep, ghostPlan, DAILY_EDGE_RUNS } from '../../src/app/plansModes.js';
import { createEdgeRefJob, edgeRefScore, medianScore, EDGE_REF_RULES } from '../../src/app/edgeRef.js';

const tutorialDone = (s) => { const t = MM.completeTutorial(s); return t.ok ? t.save : s; };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Step the live race tick by tick until the sim says DONE (the result is committed on that tick). */
function untilDone(h, maxS = 200) {
  for (let t = 0; h.session.race.state !== 'DONE' && t < maxS * 120; t++) h.session.tick();
  assert.equal(h.session.race.state, 'DONE');
}

test('R2-APP-01: a race in its finish hold cannot be paused: Back / pause / quit / restart bring its results', async () => {
  for (const action of ['pause', 'quit', 'restart']) {
    const h = makeHarness({ save: tutorialDone });
    const { session, persist } = h;
    await session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' });
    session.setBot(true);
    const coins0 = persist.save.wallet.coins;
    untilDone(h);
    const paid = persist.save.wallet.coins - coins0;
    assert.ok(paid > 0, 'the result is committed on the DONE tick');
    assert.equal(session.live, true, 'the finish hold: still the live run');
    assert.equal(session.finished, true);
    assert.equal(h.results.length, 0, 'results not on screen yet');
    let out;
    if (action === 'pause') out = session.pause();
    else if (action === 'quit') out = session.quit();
    else out = await session.restart();
    assert.equal(out === true, false, `${action} does not report a paused / restarted race`);
    assert.equal(h.results.length, 1, `${action} in the hold shows the results at once (before: never)`);
    assert.equal(h.ui.mode, 'results');
    assert.equal(h.results[0].commit.ok, true);
    assert.equal(session.live, false);
    assert.equal(session.paused, false);
    assert.equal(persist.save.wallet.coins - coins0, paid, 'nothing paid twice, nothing taken back');
    for (let i = 0; i < 600; i++) session.tick();
    assert.equal(h.results.length, 1, 'the results are shown once');
    assert.ok(!h.log.some((l) => l[0] === 'showMenus'), 'never back to the menus without results');
  }
});

test('R2-APP-01: a pause before the finish still pauses; a decided versus race reaches its result screen', async () => {
  const h = makeHarness({ save: tutorialDone });
  await h.session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' });
  assert.equal(h.session.pause(), true);
  assert.equal(h.session.paused, true);
  assert.equal(h.session.pause(), true, 'already paused: still "paused" (the sheet may open)');
  assert.equal(h.session.resume(), true);

  const v = makeHarness({ save: (s) => MM.debugGrant(tutorialDone(s), { unlockAll: true }, TODAY) });
  v.hud.layout = () => ({ split: 'portrait', views: [{ x: 0, y: 422, w: 390, h: 422, rotate180: false, car: 0 }, { x: 0, y: 0, w: 390, h: 422, rotate180: true, car: 1 }] });
  await v.session.start({ kind: 'versus', setup: { ...MM.versusDefaults(), series: 1, laps: 1 } });
  await new Promise((r) => setTimeout(r, 20));
  v.session.setBot(true);
  untilDone(v);
  assert.equal(v.session.pause(), false);
  await tick();
  assert.ok(v.log.some((l) => l[0] === 'versusResult'), 'afterVersusRace ran (before: the series was left hanging)');
});

test('R2-APP-02: no sim step while the WebGL context is lost; Resume waits for the picture', async () => {
  const h = makeHarness({ save: tutorialDone });
  h.renderer.info = { contextLost: false, frames: 0 };
  const draw = h.renderer.frame;
  h.renderer.frame = function frame(f) { if (this.info.contextLost) return; this.info.frames++; draw.call(this, f); };
  const { session } = h;
  await session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' });
  assert.equal(session.canStep(), true);
  h.renderer.info.contextLost = true;
  assert.equal(session.canStep(), false, 'case A: lost before (or while) the race runs: the loop may not step it');
  session.pause();
  assert.equal(session.resume(), false, 'case B: Resume while lost does not run the race blind');
  assert.equal(session.paused, true);
  assert.ok(h.log.some((l) => l[0] === 'toast' && l[1] === 'Restoring graphics'));
  for (let i = 0; i < 8; i++) session.frame(0.5, 1 / 60);
  assert.equal(session.paused, true, 'no frame can be drawn: still paused');
  const frames = h.renderer.info.frames;
  h.renderer.info.contextLost = false;                       // webglcontextrestored
  for (let i = 0; i < 8 && session.paused; i++) session.frame(0.5, 1 / 60);
  assert.equal(session.paused, false, 'goes on once a frame has been drawn after the restore');
  assert.ok(h.renderer.info.frames > frames);
  assert.equal(session.canStep(), true);
  // pausing again while waiting cancels the wait
  session.pause();
  h.renderer.info.contextLost = true;
  session.resume();
  assert.equal(session.pause(), true, 'the pause sheet may open again');
  h.renderer.info.contextLost = false;
  for (let i = 0; i < 8; i++) session.frame(0.5, 1 / 60);
  assert.equal(session.paused, true, 'a cancelled wait does not resume by itself');
});

test('R2-APP-12: a race whose load fails leaves no HUD and puts a demo race behind the menus', async () => {
  const h = makeHarness({ save: tutorialDone });
  const load = h.renderer.loadRace;
  let fail = true;
  h.renderer.loadRace = async function loadRace(cfg) {
    if (fail) { fail = false; throw new Error('venue build failed'); }
    return load.call(this, cfg);
  };
  await assert.rejects(h.session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' }), /venue build failed/);
  assert.equal(h.hud.shown, null, 'the HUD shown before the load is hidden again (before: 4 cars on screen)');
  assert.equal(h.session.live, false);
  assert.equal(h.input.enabled, false);
  for (let i = 0; i < 5 && !(h.session.run && h.session.run.role === 'demo'); i++) await tick();
  assert.ok(h.session.run && h.session.run.role === 'demo', 'a demo race is on stage again');
  assert.equal(h.hud.shown, null);
  // and the event starts normally afterwards
  assert.equal(await h.session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' }), true);
  assert.equal(h.hud.shown.cars.length, 4);
});

test('R2-APP-06: "Ghost beaten" counts whole milliseconds, as the official result (a tie is not a win)', async () => {
  const { compileSlot } = await import('../../src/core/index.js');
  const fakePlayer = (lapMs) => ({ lapTime: lapMs / 1000, ghost: { lapMs } });
  const set = createGhostSet(compileSlot('T1'), [{ slot: 'a', kind: 'fixed', label: 'Ana', player: fakePlayer(18377) }]);
  assert.deepEqual(set.beatenBy(18.376895), [], 'rounds to 18.377: a dead heat (before: "Ghost beaten −0.000")');
  assert.deepEqual(set.beatenBy(18.3774), []);
  const won = set.beatenBy(18.3764);
  assert.equal(won.length, 1);
  assert.equal(won[0].margin, 0.001);
  assert.equal(set.beatenBy(18.5).length, 0);
});

test('R2-APP-05: the ghost challenge HUD has no "pb" (BEST is the player\'s own lap; the friend\'s is the Beat chip)', async () => {
  const h = makeHarness({ save: (s) => MM.debugGrant(tutorialDone(s), { unlockAll: true }, TODAY) });
  // a real lap to challenge: a Time Attack session on T1 with the bot
  await h.session.start({ kind: 'timeAttack', slotKey: 'T1', classId: 'C', carId: 'nib', ghosts: { a: 'none', b: 'none' } });
  h.session.setBot(true);
  runUntil(h, () => h.results.length === 1, 400);
  const payload = h.results[0].ghost.lapPayload;
  const env = { meta: MM, persist: h.persist, today: () => TODAY, settings: () => ({}), ghosts: null };
  const plan = ghostPlan(env, { kind: 'ghost', payload });
  assert.equal(plan.hud.pb, undefined, 'no pb: the hero BEST shows --.-- until the player sets a lap (before: the friend\'s lap)');
  assert.equal(plan.hud.chip.label, 'Beat');
  assert.match(plan.hud.chip.value, /^\d+\.\d{3}$/);
});

test('R2-APP-03: the Daily Edge Run edgeScore is the median of mistake-on REF runs, deterministic per date', () => {
  const day = '2026-12-16';                                  // an Edge Run day
  const ds = MM.dailySpec(day);
  assert.equal(ds.mode, 'EDGE');
  const info = MM.dailyTrackInfo(day);
  const shape = MM.dailyEventShape(ds, { lanes: info.lanes, parLap: 0 });
  // the same work done independently with the shared implementation (src/app/edgeRef.js)
  const want = edgeRefScore({
    track: info.track, duration: shape.seconds, stats: ds.loaner.stats, runs: DAILY_EDGE_RUNS,
    seedOf: (k) => hash32(`edgeref:daily:${day}:${k}`), rules: { ...EDGE_REF_RULES, ...MM.dailyRaceRules(day) },
  });
  assert.equal(want.scores.length, DAILY_EDGE_RUNS);
  assert.equal(want.score, medianScore(want.scores));
  const free = refRun({ mode: 'EDGE', track: info.track, duration: shape.seconds, stats: ds.loaner.stats, seed: ds.raceSeed }).edgeScore;
  // in slices (the Daily card), stored with the method version
  const stored = [];
  const persist = { getJson: () => null, setJson: (k, v) => { stored.push([k, v]); return true; } };
  const env = { meta: MM, persist };
  let slices = 0;
  let out;
  do { out = dailyRefStep(env, day); slices++; } while (!out.done && slices < 100);
  assert.equal(slices, 1 + DAILY_EDGE_RUNS, 'one slice for the lap + mistake-free run, then one per REF run');
  assert.equal(out.ref.edgeScore, Math.round(want.score / 10) * 10);
  assert.ok(out.ref.edgeScore < free, `below the mistake-free REF (${out.ref.edgeScore} vs ${free})`);
  assert.equal(stored.length, 1);
  assert.equal(stored[0][0], 'voltline.dailyref');
  assert.equal(stored[0][1].v, 2);
  assert.equal(stored[0][1].day, day);
  // the same block again from memory; a stored block of this version is used as it is
  assert.equal(dailyRefFor(env, day), out.ref);
  const day2 = '2026-12-12';                                 // a race day: one cheap run
  const fake = { day: day2, sim: 1, key: MM.dailyTrackInfo(day2).key, ref: { parLap: 99, parTime: 0, edgeScore: null, rushCount: null } };
  const env2 = { meta: MM, persist: { getJson: () => fake, setJson: () => true } };
  assert.notEqual(dailyRefFor(env2, day2).parLap, 99, 'a block written before the method change (no v) is recomputed');
  const day3 = '2026-12-19';
  const fake3 = { day: day3, sim: 1, key: MM.dailyTrackInfo(day3).key, v: 2, ref: { parLap: 77, parTime: 0, edgeScore: null, rushCount: null } };
  assert.equal(dailyRefFor({ meta: MM, persist: { getJson: () => fake3, setJson: () => true } }, day3).parLap, 77, 'a current block is reused');
});

test('R2-APP-03: the career Edge refs use the same implementation (L1E5 stays at the shipped 34600)', async () => {
  const { edgeRefScore: careerEdge } = await import('../../tools/ref-laps.mjs');
  const { EVENTS } = await import('../../src/meta/data/career.js');
  const ev = EVENTS.find((e) => e.id === 'L1E5');
  const stats = MM.effectiveStatsFor(MM.CLASSES[ev.classId].refCar, ev.ai.level);
  const { statsFromEffective } = await import('../../src/core/index.js');
  const r = careerEdge(ev, statsFromEffective(stats));
  assert.equal(r.scores.length, 41);
  assert.equal(Math.round(r.score / 10) * 10, 34600);
  // stepping the job one run at a time gives the same median as the one-shot call
  const { compileSlot } = await import('../../src/core/index.js');
  const o = { track: compileSlot('T1'), duration: 20, stats: statsFromEffective(stats), runs: 3, seedOf: (k) => hash32(`t:${k}`) };
  const job = createEdgeRefJob(o);
  let n = 0;
  while (!job.step()) n++;
  assert.equal(n, 2);
  assert.deepEqual(job.result(), edgeRefScore(o));
});

test('R2-APP-04 / R2-APP-11: links and the update toast wait for the menus, never land over a live race', async () => {
  const { createMenuQueue } = await import('../../src/app/menuQueue.js');
  const page = { live: false, screen: 'home' };
  const q = createMenuQueue({ live: () => page.live, screen: () => page.screen });
  const ran = [];
  // on the menus: at once
  assert.equal(q.whenMenus('link', () => ran.push('link1')), true);
  assert.deepEqual(ran, ['link1']);
  // during a race (paused or not): held; the newest link replaces an older one; the toast too
  page.live = true;
  assert.equal(q.whenMenus('link', () => ran.push('link2')), false);
  assert.equal(q.whenMenus('link', () => ran.push('link3')), false);
  assert.equal(q.whenMenus('update', () => ran.push('toast'), { overResults: true }), false);
  q.flush();
  assert.deepEqual(ran, ['link1'], 'nothing over the race');
  assert.equal(q.size, 2);
  // the results screen: the toast may show, the link (a sheet) waits for the next screen
  page.live = false;
  page.screen = 'results';
  q.flush();
  assert.deepEqual(ran, ['link1', 'toast']);
  page.screen = 'career';
  q.flush();
  assert.deepEqual(ran, ['link1', 'toast', 'link3'], 'one link, the last one');
  assert.equal(q.size, 0);
  // a job that throws does not stop the others
  page.live = true;
  q.whenMenus('a', () => { throw new Error('x'); });
  q.whenMenus('b', () => ran.push('b'));
  page.live = false;
  const err = console.error;
  console.error = () => {};
  try { q.flush(); } finally { console.error = err; }
  assert.equal(ran[ran.length - 1], 'b');
});
