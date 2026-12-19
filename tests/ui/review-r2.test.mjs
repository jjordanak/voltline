// Review r2, ui area: regression tests for the findings that can be checked without a browser
// (R2-UI-01 / -09 one share path, -02 placement tile, -03 finish frame, -04 elimination rows, -07 challenge label,
// -08 toast stingers, -11 lone finish stamp, -12 ghost wording, -13 single versus race, -14 swap question,
// -15 parked showroom car). The layout items (-05, -06, -10) and the sheet sounds (-16) are checked in the browser
// (docs/status/review-ui.md).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import * as core from '../../src/core/index.js';
import * as G from '../../src/core/ghost/index.js';
import { driversForRace } from '../../src/core/ai/index.js';
import { prepareShare, lapIds, renamedPayload, ghostVerdict, describeLink } from '../../src/ui/screens/ghosts.js';
import { dailyLapOf } from '../../src/ui/screens/daily.js';
import { rankedTileSub } from '../../src/ui/screens/home.js';
import { rowTime, elimOutLap, challengeLabel, noCoinsLine, rewardStingers } from '../../src/ui/screens/results.js';
import { verdictText } from '../../src/ui/screens/versus.js';
import { swapQuestion } from '../../src/ui/screens/missions.js';
import { parkedShowroomRect } from '../../src/ui/screens/modeScreens.js';
import { createStingerQueue, TOAST_STINGER_GAP_MS } from '../../src/ui/screens/toast.js';
import { createBanners } from '../../src/ui/hud/banners.js';
import { createHud } from '../../src/ui/hud/hud.js';
import { fmtLap } from '../../src/ui/hud/format.js';
import { createFakeDom } from './fake-dom.mjs';

const TODAY = '2026-12-13';

function unlocked() {
  let s = M.defaultSave({ today: TODAY, now: `${TODAY}T12:00:00.000Z`, seed: 41 });
  s = M.completeTutorial(s).save;
  const g = M.debugGrant(s, { unlockAll: true }, TODAY);
  return M.rollDay(g.save || g, TODAY).save;
}

// One lap of the REF bot on the Lamp Loop, recorded and encoded like the session does, and the TA result it raced.
function refLap(name = 'Player', o = {}) {
  const track = o.daily ? M.dailyTrack(o.dayKey || TODAY) : core.getTrack('lamp_loop');
  const race = core.createRace({ mode: 'TA', track, laps: 2, seed: 7, cars: [{ id: 'p', driver: 'human:0', carId: 'nib', stats: M.effectiveStatsFor('nib', 0), gridSlot: 0 }] });
  const set = driversForRace(race, { human: () => ({ kind: 'ref' }) });
  const rec = G.createRecorder(track, { car: 0 });
  let lap = null;
  while (race.state !== 'DONE' && race.time < 200) {
    race.step(set.inputs(race.snapshot()));
    const l = rec.push(race.snapshot(), race.drainEvents());
    if (l && l.ok && !lap) lap = l;
  }
  const out = G.lapPayload(lap, { track, carId: 'nib', levels: 0, tune: { gear: 0, magnet: 0 }, dayKey: o.dayKey || TODAY, seed: 99, name, round: 0, daily: !!o.daily });
  return { payload: out.payload, result: race.result('p') };
}

function memStore(init = {}) {
  const pbs = new Map(Object.entries(init.pbs || {}));
  let daily = init.daily || null;
  return {
    pbs: () => [...pbs.entries()].map(([k, payload]) => { const [slotKey, classId] = k.split('.'); return { slotKey, classId, payload }; }),
    pb: (slotKey, classId) => pbs.get(`${slotKey}.${classId}`) || null,
    pbPut: (slotKey, classId, payload) => { pbs.set(`${slotKey}.${classId}`, payload); return true; },
    daily: () => daily,
    dailyPut: (p) => { daily = p; return true; },
  };
}

// ---- R2-UI-01 / -09: one way out for a shared lap -------------------------------------------------------------

test('R2-UI-01: a shared lap is recorded as made here first, so beating it here pays nothing', () => {
  const { payload, result } = refLap('Player', { daily: true });
  let save = unlocked();
  const store = memStore({ daily: payload });
  const out = prepareShare({ M, store, save, today: TODAY }, payload, 'Josh');
  assert.ok(out.ok);
  assert.equal(G.decode(out.payload).ghost.name, 'Josh', 'the profile name is in the link');
  assert.ok(out.save.ghostLinks.created.includes(out.id), 'the link id is recorded');
  assert.equal(out.save.stats.ghostLinksCreated, save.stats.ghostLinksCreated + 1, 'it counts towards links shared');
  save = out.save;
  // the player opens their own link and beats it by 0.05 s
  const v = G.validate(out.payload, { created: save.ghostLinks.created, dailyTrack: M.dailyTrack });
  assert.equal(v.playable, true);
  assert.equal(v.own, true, 'own link');
  const oc = G.ghostOutcome(v, v.lapTime - 0.05);
  const res = { ...result, resultId: 'r_test_r2ui01', context: oc.context, ghostBeaten: oc.ghostBeaten, ghostMargin: oc.ghostMargin, verified: oc.verified, own: oc.own };
  const c = M.commitResult(save, res, { today: TODAY });
  assert.equal(c.ok, true);
  assert.equal(c.breakdown.ghostCoins, 0, 'a win over a link made on this device pays 0');
  // sharing it again changes nothing
  const again = prepareShare({ M, store, save, today: TODAY }, store.daily(), 'Josh');
  assert.equal(again.id, out.id);
  assert.equal(again.save, save, 'already recorded: the same save');
});

test('R2-UI-09: the renamed payload replaces the stored copy, and laps shared before still match by either id', () => {
  const { payload } = refLap('Player');
  const store = memStore({ pbs: { 'T1.C': payload } });
  const old = G.decode(payload);
  const out = prepareShare({ M, store, save: unlocked(), today: TODAY }, payload, 'Josh');
  assert.equal(store.pb('T1', 'C'), out.payload, 'stored PB rewritten with the shared bytes');
  assert.equal(G.decode(store.pb('T1', 'C')).ghost.lapMs, old.ghost.lapMs, 'same lap');
  assert.deepEqual(lapIds(store.pb('T1', 'C'), 'Josh'), [out.id]);
  // a link shared before this fix: the store kept the old copy, the friend replies to the renamed id
  const ids = lapIds(payload, 'Josh');
  assert.deepEqual(ids, [old.id, out.id], 'the stored id and the renamed id');
  assert.equal(G.decode(renamedPayload(payload, 'Josh')).id, out.id);
  // the reply finds "your 18.960"
  const reply = { ok: true, id: 'ffffffff', ghost: { ...old.ghost, name: 'Ana', replyTo: out.id, round: 1, lapMs: old.ghost.lapMs - 300 } };
  const info = describeLink(M, reply, { created: [out.id], myLapMs: ids.includes(out.id) ? old.ghost.lapMs : null });
  assert.match(info.title, new RegExp(`Ana beat your ${(old.ghost.lapMs / 1000).toFixed(3)}`));
});

test('R2-UI-01: the Daily share sends only the lap of that day', () => {
  const { payload } = refLap('Player', { daily: true, dayKey: '2026-12-12' });
  const ui = { modes: { ghosts: memStore({ daily: payload }) } };
  assert.equal(dailyLapOf(ui, '2026-12-12'), payload);
  assert.equal(dailyLapOf(ui, TODAY), null, 'yesterday\'s lap is not today\'s');
  assert.equal(dailyLapOf({ modes: { ghosts: memStore({ daily: refLap('Player').payload }) } }, TODAY), null, 'not a Daily lap');
});

// ---- R2-UI-02 ------------------------------------------------------------------------------------------------

test('R2-UI-02: the hub tile shows no rating or tier during placement', () => {
  const s = unlocked();
  assert.equal(rankedTileSub(M, s, TODAY), 'Placement 1 / 5');
  const r2 = { ...s, ranked: { ...s.ranked, races: 1, rating: 1080 } };
  assert.equal(rankedTileSub(M, r2, TODAY), 'Placement 2 / 5');
  assert.doesNotMatch(rankedTileSub(M, r2, TODAY), /1,?080|Spark/);
  const placed = { ...s, ranked: { ...s.ranked, races: 5, rating: 1250, tier: 1 } };
  assert.match(rankedTileSub(M, placed, TODAY), /1,?250/);
});

// ---- R2-UI-03: the finish frame ------------------------------------------------------------------------------

test('R2-UI-03: at the flag the lap column shows the final lap and the best lap of the result', () => {
  const NIB = { accel: 24.0, vTop: 46.0, grip: 24.0, brake: 26.0, stabMax: 1.0, stabRec: 0.5, boostDur: 1.2 };
  const car = (id, driver, gridSlot) => ({ id, driver, gridSlot, stats: core.makeStats({ ...NIB }), ai: { skill: 0.7 } });
  const { root } = createFakeDom(390, 844);
  const track = core.getTrack('lamp_loop');
  const race = core.createRace({ track, seed: 9, mode: 'RACE', laps: 2, cars: [car('you', 'human:0', 0), car('jun', 'ai:jun', 1)] });
  const bots = driversForRace(race, { human: () => ({ kind: 'ai', driverId: 'mika', skill: 0.8 }) });
  const hud = createHud(root);
  hud.show({ race });
  let pending = [];
  let ticks = 0;
  let midDelta = null;
  while (race.state !== 'DONE' && race.time < 200) {
    race.step(bots.inputs(race.snapshot()));
    ticks++;
    pending.push(...race.drainEvents());
    if (ticks % 2 === 0 || race.state === 'DONE') {
      hud.update(race.snapshot(), pending);
      pending = [];
      const d = root.find('vh-delta');
      if (d && d.classList.contains('is-on')) midDelta = d.find('vh-cap').textContent;
    }
  }
  const me = race.snapshot().cars[0];
  assert.ok(me.finished && me.bestLap > 0);
  assert.equal(root.find('vh-best').textContent.replace(/^BEST/, ''), fmtLap(me.bestLap), 'BEST is the best lap of the race');
  assert.equal(root.find('vh-sub').textContent.replace(/^LAP/, ''), fmtLap(me.lastLap), 'LAP is the final lap');
  assert.notEqual(midDelta, 'BEST', 'the live delta is not a second BEST');
  hud.hide();
});

// ---- R2-UI-04 ------------------------------------------------------------------------------------------------

test('R2-UI-04: elimination rows read Out L n or Running, never "+—", and the header says when the player went out', () => {
  const winner = { position: 1, totalTime: 96.09, didFinish: true, eliminated: false };
  const field = [
    winner,
    { position: 2, totalTime: 96.09, gap: 0, didFinish: true, eliminated: false },
    { position: 3, totalTime: 94.59, didFinish: true, eliminated: true, outLap: 4 },
  ];
  assert.equal(rowTime(field[2], winner, { mode: 'ELIM', cutShort: true }), 'Out L4');
  assert.equal(rowTime(field[1], winner, { mode: 'ELIM', cutShort: true }), 'Running', 'still racing when the event ended');
  assert.equal(rowTime(winner, winner, { mode: 'ELIM', cutShort: true }), 'Running');
  // a full elimination: the winner has a time, the runner-up went out on the last lap
  assert.match(rowTime(winner, winner, { mode: 'ELIM', cutShort: false }), /1:36/);
  assert.equal(rowTime({ position: 2, totalTime: NaN, didFinish: true }, winner, { mode: 'RACE' }), '2nd', 'no time, no number: the place');
  assert.equal(rowTime({ position: 2, totalTime: NaN, didFinish: true, outLap: 5 }, winner, { mode: 'RACE' }), 'Out L5');
  assert.equal(elimOutLap({ eliminated: true, lapTimes: [26, 23, 23] }), 4);
  assert.equal(elimOutLap({ eliminated: false, lapTimes: [26, 23, 23] }), 0);
});

// ---- R2-UI-07 / -12 / -13 / -14 / -15 -------------------------------------------------------------------------

test('R2-UI-07: the shakedown challenge button fits a phone in portrait', () => {
  assert.equal(challengeLabel(''), 'Race the challenge');
  assert.equal(challengeLabel('Player'), 'Race the challenge');
  assert.equal(challengeLabel('Ana'), 'Race Ana\'s lap');
  assert.ok(challengeLabel('Abcdefghijkl').length <= 23, 'a 12-letter name stays short (the long-label size takes 31)');
});

test('R2-UI-12: a millisecond tie is a dead heat; no medal row words; the locked refusal uses the card\'s words', () => {
  const info = { name: 'Ana', lapMs: 22665, lapText: '22.665' };
  const tie = ghostVerdict({ ghostBeaten: false, bestLap: 22.6654 }, info);
  assert.equal(tie.tie, true);
  assert.match(tie.title, /^Dead heat — Ana keeps it$/);
  assert.doesNotMatch(tie.line, /slower by 0\.000/);
  const lost = ghostVerdict({ ghostBeaten: false, bestLap: 22.9 }, info);
  assert.equal(lost.title, 'Ana keeps it');
  assert.match(lost.line, /slower by 0\.235/);
  assert.match(ghostVerdict({ ghostBeaten: true, bestLap: 22.5 }, info).line, /faster by 0\.165/);
  const line = noCoinsLine(M, { kind: 'ghost', commit: { ok: false, reason: 'locked' } });
  assert.match(line, /ghost challenges are unlocked/);
  assert.doesNotMatch(line, /event is still locked/);
  assert.match(noCoinsLine(M, { kind: 'career', commit: { ok: false, reason: 'locked' } }), /event is still locked/);
});

test('R2-UI-13: a single versus race reads Won / Lost; a decided series reads Series won / lost', () => {
  const race = { winner: 1 };
  assert.equal(verdictText({ done: true, winner: 1, bestOf: 1 }, race, 1), 'Won');
  assert.equal(verdictText({ done: true, winner: 1, bestOf: 1 }, race, 0), 'Lost');
  assert.equal(verdictText({ done: true, winner: 1, bestOf: 3 }, race, 1), 'Series won');
  assert.equal(verdictText({ done: false, winner: -1, bestOf: 3 }, race, 0), 'Lost');
});

test('R2-UI-14: a swap that would throw progress away asks first', () => {
  assert.equal(swapQuestion({ shown: 0, target: 100, unit: 's', diffName: 'Hard' }), null);
  const q = swapQuestion({ shown: 42.3, target: 100, unit: 's', diffName: 'Hard' });
  assert.ok(q && q.danger);
  assert.match(q.text, /42\.3 s of 100 s\) is lost/);
  assert.match(q.text, /free swap is used/);
});

test('R2-UI-15: with no car slot on screen the showroom car is parked below the bottom edge', () => {
  const r = parkedShowroomRect({ innerWidth: 390, innerHeight: 844 });
  assert.ok(r.y > 844, 'out of view');
  assert.equal(r.width, 390);
  assert.ok(parkedShowroomRect({ innerWidth: 844, innerHeight: 390 }).y > 390);
});

// ---- R2-UI-08: toast stingers ----------------------------------------------------------------------------------

test('R2-UI-08: stingers of toasts shown together are spaced, one per kind, the purchase first', () => {
  let t = 1000;
  const timers = [];
  const played = [];
  const q = createStingerQueue({
    play: (name, opts) => played.push([t, name, opts.tier || 0]), now: () => t,
    later: (fn, ms) => { const id = { fn, at: t + ms }; timers.push(id); return id; }, cancel: (id) => { id.fn = null; },
  });
  const run = (until) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers.find((x) => x.fn && x.at <= until);
      if (!next) break;
      t = Math.max(t, next.at);
      const fn = next.fn;
      next.fn = null;
      fn();
    }
    t = until;
  };
  // applyMeta shows two achievement toasts, then the upgrade's own purchase stinger
  q.offer('achievementTier', { tier: 1 });
  q.offer('achievementTier', { tier: 2 });
  q.offer('purchase', {}, { first: true });
  assert.deepEqual(played, [[1000, 'purchase', 0]], 'the purchase answers the tap at once; the awards are gathered');
  assert.equal(q.sounding(), true);
  run(1000);
  assert.deepEqual(played, [[1000, 'purchase', 0]], 'nothing else in the same moment');
  run(5000);
  assert.deepEqual(played, [[1000, 'purchase', 0], [1000 + TOAST_STINGER_GAP_MS, 'achievementTier', 2]], 'one achievement stinger, the highest tier, 900 ms later');
  assert.equal(q.sounding(), false);
  // a later toast plays at once
  q.offer('missionComplete', {});
  run(5000);
  assert.deepEqual(played[2], [5000, 'missionComplete', 0]);
  // a busy main thread delays a turn: the next one still waits a whole gap after the late one
  t = 8000;
  q.offer('streakDay', { day: 3 });
  q.offer('starEarned', { n: 1 });
  run(8000);
  assert.deepEqual(played[3].slice(0, 2), [8000, 'streakDay']);
  t = 8000 + 1500;                     // the timer due at +900 runs 600 ms late
  run(t);
  assert.deepEqual(played[4].slice(0, 2), [9500, 'starEarned']);
  q.offer('medal', { tier: 3 });
  run(9500);
  run(12000);
  assert.equal(played[5][0] - played[4][0] >= TOAST_STINGER_GAP_MS, true, 'never closer than one gap');
  // results' own ordering is unchanged by the shared rank table
  const ui = { meta: M };
  const st = rewardStingers(ui, { commit: { notifications: [{ type: 'medal', tier: 2 }, { type: 'achievement', id: 'x', tier: 1, name: 'X' }] } });
  assert.deepEqual(st.map((s) => s.name), ['medal', 'achievementTier']);
});

// ---- R2-UI-11 --------------------------------------------------------------------------------------------------

test('R2-UI-11: a one-car race finishes with FINISH and the best lap, not 1ST', () => {
  const cur = { time: 60, state: 'DONE', cars: [{ id: 'c0', index: 0, pos: 1, mode: 'FINISHED', finished: true, lastLap: 18.4, bestLap: 18.21 }], order: [0] };
  const lone = createBanners({ me: 0, mode: 'RACE', name: () => 'You', indexOf: () => 0, lone: true });
  lone.feed(cur, [{ type: 'finish', ci: 0, pos: 1 }]);
  assert.deepEqual([lone.main.text, lone.main.sub], ['FINISH', 'BEST 18.21']);
  const field = createBanners({ me: 0, mode: 'RACE', name: () => 'You', indexOf: () => 0 });
  field.feed(cur, [{ type: 'finish', ci: 0, pos: 1 }]);
  assert.deepEqual([field.main.text, field.main.sub], ['1ST', 'FINISH'], 'a real race still stamps the place');
});
