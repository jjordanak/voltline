// The session against the real meta, sim, AI and ghost code, with fake renderer / HUD / UI (tests/app/fakes.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, runUntil, TODAY } from './fakes.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));

test('first session: shakedown, then career event one with the bot, coins and stars, next event open', async () => {
  const h = makeHarness();
  const { M, session, persist } = h;
  assert.equal(persist.save.tutorial.done, false);

  // shakedown
  assert.equal(await session.start({ kind: 'tutorial' }), true);
  assert.equal(h.ui.mode, 'race');
  assert.equal(session.live, true);
  assert.equal(h.input.enabled, true);
  assert.equal(h.renderer.loads.length, 1);
  assert.equal(h.renderer.loads[0].cars.length, 1);
  assert.equal(h.renderer.loads[0].venueId, 'workshop');
  assert.deepEqual(session.race.config.rules, { stabDrainScale: 0.6, deslotTime: 0.8, startCu: 0 });
  session.setBot(true);
  const tT = runUntil(h, () => h.results.length === 1, 120);
  assert.ok(tT < 70, `shakedown took ${tT} s`);
  assert.equal(h.results[0].kind, 'tutorial');
  assert.equal(h.results[0].coins, 150);
  assert.equal(persist.save.tutorial.done, true);
  assert.equal(persist.save.wallet.coins, 150);
  assert.ok(h.ui.prompts.some((p) => p[0] === 'hold'), 'the coach prompted "hold"');
  assert.equal(session.live, false);
  assert.equal(h.hud.shown, null);

  // career event one
  assert.equal(await session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' }), true);
  assert.equal(session.race.carIds.length, 4);
  assert.equal(session.race.carIds[0], 'player');
  assert.equal(h.hud.shown.cars.length, 4);
  const tR = runUntil(h, () => h.results.length === 2, 200);
  assert.ok(tR < 120, `race took ${tR} s`);
  const p = h.results[1];
  assert.equal(p.result.context, 'career:L1E1');
  assert.equal(p.result.finished, true);
  assert.equal(p.commit.ok, true);
  assert.ok(p.commit.breakdown.total > 0, 'coins were paid');
  assert.equal(p.field.length, 4);
  assert.deepEqual(p.field.map((f) => f.position), [1, 2, 3, 4]);
  assert.equal(p.field.filter((f) => f.isPlayer).length, 1);
  assert.ok(M.totalStars(persist.save) >= 1, 'stars were earned');
  assert.ok(persist.save.wallet.coins > 150);
  assert.equal(M.canEnterEvent(persist.save, 'L1E2', 'nib').ok, true);
  // the save on "disk" is the save in memory
  const reloaded = M.createStore(h.storage, { today: () => TODAY }).load();
  assert.equal(reloaded.save.wallet.coins, persist.save.wallet.coins);
  assert.equal(reloaded.save.rev, persist.save.rev);
  console.log(`# app: shakedown ${tT} s, L1E1 ${tR} s, P${p.result.position}, +${p.commit.breakdown.total} coins, ${M.totalStars(persist.save)} stars`);
});

test('pause, resume, restart and quit; a quit commits nothing', async () => {
  const h = makeHarness({ save: (s) => h0(s) });
  function h0(s) { return s; }
  const { M, session, persist } = h;
  persist.write(M.completeTutorial(persist.save).save);
  const coins = persist.save.wallet.coins;
  await session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' });
  session.setBot(true);
  session.fastForward(5);
  const t1 = session.race.time;
  session.pause();
  assert.equal(session.paused, true);
  assert.equal(session.canStep(), false);
  session.tick();
  assert.equal(session.race.time, t1, 'a paused race does not step');
  assert.equal(h.input.enabled, false);
  session.resume();
  assert.equal(session.canStep(), true);
  session.tick();
  assert.ok(session.race.time > t1);
  const before = session.race;
  assert.equal(await session.restart(), true);
  assert.notEqual(session.race, before);
  assert.ok(session.race.time < -2.9, 'the restarted race is back on the grid');
  assert.equal(session.live, true);
  session.fastForward(4);
  session.quit();
  assert.equal(session.live, false);
  assert.equal(h.hud.shown, null);
  assert.equal(persist.save.wallet.coins, coins);
  assert.equal(h.results.length, 0);
  // the quit race keeps running behind the menus and never produces results
  session.fastForward(200);
  assert.equal(h.results.length, 0);
});

test('every career mode runs to a committed result with the bot', async () => {
  const h = makeHarness();
  const { M, session, persist } = h;
  persist.write(M.debugGrant(persist.save, { unlockAll: true, coins: 1000 }, TODAY));
  session.setBot(true);
  const seen = {};
  for (const id of ['L1E3', 'L1E5', 'L1E6', 'L1E7', 'L1B']) {
    const ev = M.eventConfig(id);
    const n0 = h.results.length;
    await session.start({ kind: 'career', eventId: id, carId: 'nib' });
    const t = runUntil(h, () => h.results.length > n0, 400);
    const p = h.results[n0];
    assert.ok(p, `${id} (${ev.mode}) produced results`);
    assert.equal(p.commit.ok, true, `${id}: ${p.commit.reason}`);
    assert.equal(p.result.mode, ev.mode);
    seen[ev.mode] = `${id} ${t}s P${p.result.position}`;
    if (ev.mode === 'TA') {
      assert.ok(p.result.bestLap > 0);
      assert.ok(p.ghost && p.ghost.lapPayload, 'a Time Attack session hands back its best lap as a payload');
      assert.ok(h.ui.modes.ghosts.pb(ev.slotKey, ev.classId), 'the personal-best ghost was stored');
    }
    if (ev.mode === 'RUSH') assert.equal(h.renderer.loads[h.renderer.loads.length - 1].cars.length, session.race.carIds.length);
  }
  assert.deepEqual(Object.keys(seen).sort(), ['DUEL', 'EDGE', 'ELIM', 'RUSH', 'TA']);
  console.log(`# app: ${JSON.stringify(seen)}`);
});
