// The session's other ways to start a race: Time Attack free play with ghosts, the Daily, ranked, a ghost link,
// a versus series, a quick race and the all-AI demo. Real meta / sim / AI / ghost code, fake renderer and UI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, runUntil, TODAY } from './fakes.mjs';
import { validate } from '../../src/core/ghost/index.js';

function unlocked(h) {
  h.persist.write(h.M.debugGrant(h.persist.save, { unlockAll: true, coins: 5000 }, TODAY));
  h.session.setBot(true);
}

test('Time Attack free play: medal ghost on track, personal best stored and replayed next time', async () => {
  const h = makeHarness();
  const { M, session, persist } = h;
  unlocked(h);
  const spec = { kind: 'timeAttack', slotKey: 'T1', classId: 'C', carId: 'nib', ghosts: { a: 'pb', b: 'next' } };
  await session.start(spec);
  let cars = h.renderer.loads[h.renderer.loads.length - 1].cars;
  assert.deepEqual(cars.map((c) => c.id), ['player', 'ghost:a', 'ghost:b']);
  assert.equal(cars[2].isGhost, true);
  assert.equal(session.race.mode, 'TA');
  // during the first timed lap the bronze pace ghost is on the snapshot given to the renderer
  runUntil(h, () => session.race.snapshot().cars[0].lapsDone >= 1, 60);
  session.fastForward(3);
  session.frame(0.5, 1 / 60);
  assert.ok(h.renderer.lastFrame.cars >= 2, 'a ghost car is drawn');
  const t = runUntil(h, () => h.results.length === 1, 200);
  const p = h.results[0];
  assert.equal(p.kind, 'ta');
  assert.equal(p.commit.ok, true, p.commit.reason);
  assert.equal(p.result.context, 'ta:T1:C');
  assert.equal(p.result.lapTimes.length, 3);
  const stored = h.ui.modes.ghosts.pb('T1', 'C');
  assert.ok(stored, 'personal-best payload stored');
  const v = validate(stored, { created: [] });
  assert.equal(v.playable, true);
  assert.ok(Math.abs(v.ghost.lapMs / 1000 - p.result.bestLap) < 0.002, 'the stored ghost is the best lap of the session');
  assert.ok(h.storage.getItem('voltline.pace.T1.C.bronze'), 'the pace ghost is cached');
  // second session: slot A now replays the stored lap
  await session.start(spec);
  const r = session.run;
  assert.ok(r.ghostSet.describe()[0].lapTime > 0, 'slot A has the personal best');
  assert.equal(M.timeAttackPair(persist.save, 'T1', 'C').record.sessions, 1);
  console.log(`# app: TA free play ${t} s, best ${p.result.bestLap.toFixed(3)}, medal ${p.result.medal}, ghost ${stored.length} chars`);
});

test('Daily Challenge: the day\'s generated track, REF block, commit with tier', async () => {
  const h = makeHarness();
  const { M, session, persist } = h;
  unlocked(h);
  const ref = await session.dailyRef(TODAY);
  assert.ok(ref && ref.parLap > 0);
  const a0 = (persist.save.daily.records[TODAY] || { attempts: 0 }).attempts;
  await session.start({ kind: 'daily', dayKey: TODAY });
  assert.equal(persist.save.daily.records[TODAY].attempts, a0 + 1, 'a start without `attempt` is counted here');
  const ds = M.dailySpec(TODAY);
  assert.equal(session.race.mode, ds.mode);
  assert.equal(session.race.config.cars[0].carId, ds.carId);
  const t = runUntil(h, () => h.results.length === 1, 500);
  const p = h.results[0];
  assert.equal(p.kind, 'daily');
  assert.equal(p.commit.ok, true, p.commit.reason);
  assert.ok(p.commit.breakdown.daily, 'the daily hook ran');
  assert.ok(!p.commit.breakdown.daily.skipped, 'the result counted for today');
  console.log(`# app: daily ${ds.mode} ${t} s, P${p.result.position}, tier ${p.commit.breakdown.daily.tier}, ref lap ${ref.parLap}`);
});

test('ranked: pending key, go flag, commit with the exact order, forfeit', async () => {
  const h = makeHarness();
  const { M, session, persist } = h;
  unlocked(h);
  const r0 = persist.save.ranked.rating;
  await session.start({ kind: 'ranked', carId: 'nib' });
  let pending = JSON.parse(h.storage.getItem(M.RANKED_PENDING_KEY));
  assert.equal(pending.go, false);
  assert.equal(session.run.plan.opts.restart, false);
  assert.equal(await session.restart(), false, 'no restart in ranked');
  session.fastForward(4);
  pending = JSON.parse(h.storage.getItem(M.RANKED_PENDING_KEY));
  assert.equal(pending.go, true);
  const t = runUntil(h, () => h.results.length === 1, 500);
  const p = h.results[0];
  assert.equal(p.commit.ok, true, p.commit.reason);
  assert.equal(p.commit.breakdown.ranked.pairsExact, true);
  assert.equal(h.storage.getItem(M.RANKED_PENDING_KEY), null);
  assert.notEqual(persist.save.ranked.rating, r0);
  // forfeit after the lights
  const r1 = persist.save.ranked.rating;
  await session.start({ kind: 'ranked', carId: 'nib' });
  session.fastForward(5);
  const out = session.forfeit();
  assert.equal(out.ok, true);
  assert.ok(out.summary && out.summary.forfeit);
  assert.ok(persist.save.ranked.rating < r1);
  assert.equal(h.storage.getItem(M.RANKED_PENDING_KEY), null);
  assert.equal(session.live, false);
  console.log(`# app: ranked ${t} s, P${p.result.position}, ${r0} → ${r1} → ${persist.save.ranked.rating} after a forfeit`);
});

test('ghost link: race a stored lap, win or lose, reply payload', async () => {
  const h = makeHarness();
  const { session } = h;
  unlocked(h);
  // make a lap to challenge: a Time Attack session, then race its payload as a link from "someone else"
  await session.start({ kind: 'timeAttack', slotKey: 'T2', classId: 'C', carId: 'nib', ghosts: { a: 'none', b: 'none' } });
  runUntil(h, () => h.results.length === 1, 300);
  const link = h.results[0].ghost.lapPayload;
  const v = validate(link, { created: [] });
  assert.equal(v.playable, true);
  await session.start({ kind: 'ghost', id: v.id, payload: link, tune: { gear: 0, magnet: 0 } });
  assert.equal(session.race.mode, 'TA');
  assert.deepEqual(h.renderer.loads[h.renderer.loads.length - 1].cars.map((c) => c.id), ['player', 'ghost:a']);
  const t = runUntil(h, () => h.results.length === 2, 300);
  const p = h.results[1];
  assert.equal(p.kind, 'ghost');
  assert.equal(p.result.context, `ghost:${v.id}`);
  assert.equal(typeof p.result.ghostBeaten, 'boolean');
  assert.equal(p.ghost.id, v.id);
  assert.ok(p.ghost.lapPayload, 'own lap offered for sharing');
  if (p.result.ghostBeaten) assert.ok(p.ghost.replyPayload, 'a win offers "send it back"');
  console.log(`# app: ghost link ${t} s, beaten ${p.result.ghostBeaten}, margin ${p.result.ghostMargin}, commit ${p.commit.ok ? 'ok' : p.commit.reason}`);
});

test('versus: a best-of-three series, two views, one commit', async () => {
  const h = makeHarness();
  const { M, session, persist } = h;
  unlocked(h);
  h.hud.layout = () => ({ split: 'portrait', views: [{ x: 0, y: 422, w: 390, h: 422, rotate180: false, car: 0 }, { x: 0, y: 0, w: 390, h: 422, rotate180: true, car: 1 }] });
  const m0 = persist.save.versus.matches;
  const setup = { ...M.versusDefaults(), series: 3, laps: 2 };
  assert.equal(await session.start({ kind: 'versus', setup }), true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(session.live, true);
  assert.equal(session.run.views.length, 2);
  assert.equal(session.run.views[1].rotate180, true);
  assert.deepEqual(session.run.listener, ['p1', 'p2']);
  let races = 0;
  for (let i = 0; i < 3 && persist.save.versus.matches === m0; i++) {
    const r = session.run;
    runUntil(h, () => r.presented, 300);
    races++;
    await new Promise((res) => setTimeout(res, 20));
  }
  assert.ok(races >= 2 && races <= 3, `series took ${races} races`);
  assert.equal(persist.save.versus.matches, m0 + 1);
  assert.equal(persist.save.versus.p1Wins + persist.save.versus.p2Wins, 1);
  assert.equal(session.versus, null);
  console.log(`# app: versus series in ${races} races, ${h.log.filter((l) => l[0] === 'versusResult').map((l) => l[1]).join(' → ')}`);
});

test('quick race commits nothing; the demo has no player and keeps running', async () => {
  const h = makeHarness();
  const { M, session, persist } = h;
  persist.write(M.completeTutorial(persist.save).save);
  const coins = persist.save.wallet.coins;
  session.setBot(true);
  await session.start({ kind: 'quick', track: 'T3', laps: 2 });
  assert.equal(session.race.carIds.length, 6);
  runUntil(h, () => h.results.length === 1, 200);
  assert.equal(h.results[0].commit, null);
  assert.equal(persist.save.wallet.coins, coins);
  session.setBackdrop('attract');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(session.run.role, 'parade', 'the finished race stays on stage');
  // nothing on stage → a demo is loaded
  const h2 = makeHarness();
  h2.session.setBackdrop('attract');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h2.session.run.role, 'demo');
  assert.equal(h2.session.run.humans.length, 0);
  assert.equal(h2.hud.shown, null);
  h2.session.fastForward(30);
  h2.session.frame(0, 1 / 60);
  assert.ok(h2.renderer.lastFrame.time > 26);
  assert.equal(h2.audio.frames, 0, 'the attract race makes no sound');
});
