// Regression tests for the r2 review fixes in src/meta (docs/review/r2-triage.md, R2-META-01 … 05).
// The balance items (R2-META-02 / 03) are checked by tests/balance and tools/balance.mjs --check; the Daily TA factors
// (R2-META-04) next to the Daily tables in daily.test.mjs as well as here.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import * as C from '../../src/core/index.js';
import { refLap } from '../../src/core/ai/index.js';
import { TODAY, saveWith, leaguePassed } from './helpers.mjs';

const rankedSave = (levels) => {
  const s = M.rollDay(saveWith(leaguePassed(2)), TODAY, { hooks: false }).save;
  M.UPGRADE_TRACKS.forEach((t, i) => { s.garage.cars.nib.up[t] = levels[i]; });
  return s;
};

test('R2-META-01: ranked AI cars copy the player\'s six levels, so a focused build meets cars that are as fast', () => {
  const focused = [6, 6, 0, 0, 0, 0];
  const s = rankedSave(focused);
  for (let n = 0; n < 12; n++) {
    s.ranked.races = n;
    const card = M.rankedCard(s, TODAY, 'nib', { parLap: 25 });
    assert.equal(card.ok, true);
    assert.deepEqual(card.aiLevels, focused);
    const cfg = M.rankedRaceConfig(s, card, { resultId: `r${n}` });
    for (const car of cfg.cars.slice(1)) {
      assert.deepEqual(car.stats, M.effectiveStatsFor(car.carId, focused), `${car.id} drives Motor 6 + Tires 6 too`);
    }
  }
  // The lap count reads the stored REF laps at the build's lap-equivalent level: Motor 6 + Tires 6 laps like a uniform
  // level 4 (T1: 17.30 s against 17.26 s at uniform 4 and 17.83 s at uniform 2), not like its mean level 2.
  assert.ok(Math.abs(M.lapLevel(focused) - 4) <= 0.05, `lapLevel ${M.lapLevel(focused)}`);
  for (const L of [0, 2, 3, 6]) assert.equal(M.lapLevel(Array(6).fill(L)), L, 'a uniform build is its own level');
  const t1 = C.getTrack('lamp_loop');
  const lapAt = (lv) => refLap(t1, M.effectiveStatsFor('nib', lv), { laps: 3 }).lap;
  const focusedLap = lapAt(focused);
  const table = M.refLaps('T1', 'C');
  const PL = M.lapLevel(focused) <= 3 ? table.PL0 + ((table.PL3 - table.PL0) * M.lapLevel(focused)) / 3
    : table.PL3 + ((table.PL6 - table.PL3) * (M.lapLevel(focused) - 3)) / 3;
  assert.ok(Math.abs(PL - focusedLap) / focusedLap < 0.01, `stored-lap estimate ${PL.toFixed(3)} vs the build's REF lap ${focusedLap.toFixed(3)}`);
  // generated tracks size themselves on the build's real top speed
  const gen = (() => {
    for (let n = 0; n < 40; n++) {
      s.ranked.races = n;
      const c = M.rankedCard(s, TODAY, 'nib', { parLap: 25 });
      if (c.track.kind === 'generated') return c;
    }
    return null;
  })();
  assert.ok(gen, 'a generated card within 40 races');
  const vTop = C.statsFromEffective(M.effectiveStatsFor('nib', focused)).vTop;
  assert.ok(Math.abs(gen.track.gen.vTopRef - vTop) <= 0.005);
});

test('R2-META-05: an imported save whose calendar is far ahead continues from today, and the preview says so', () => {
  const day = '2026-12-13';
  let s = M.completeTutorial(M.defaultSave({ today: day, now: `${day}T10:00:00Z`, seed: 5 })).save;
  const g = M.debugGrant(s, { unlockAll: true, coins: 1000 }, day);
  s = M.clone(g.save || g);
  s.clock.day = '2099-01-01';
  s.streak = { ...s.streak, current: 7, best: 7, lastDay: '2098-12-31' };
  s.missions.day = '2099-01-01';
  s.ranked.season.id = '2099-01';
  s.daily.records['2099-01-01'] = { best: 1, tier: 3 };
  s.ghostLinks.paidDay = '2099-01-01';
  s.ghostLinks.paidCount = 3;
  const store = M.createStore(M.memoryStorage(), { today: () => day });
  const pv = store.importPreview(M.exportSave(s));
  assert.equal(pv.ok, true);
  assert.deepEqual(pv.summary.calendar, { from: '2099-01-01', to: '2026-12-12', days: M.dayDiff('2026-12-12', '2099-01-01') });
  const imp = store.importApply(M.exportSave(s));
  assert.equal(imp.ok, true);
  const v = imp.save;
  assert.deepEqual([v.clock.day, v.streak.lastDay, v.streak.current, v.missions.day, v.ranked.season.id, v.ghostLinks.paidDay, v.ghostLinks.paidCount],
    ['2026-12-12', '2026-12-11', 7, null, '2026-12', null, 0]);
  assert.equal(v.daily.records['2099-01-01'], undefined, 'records dated after today are dropped');
  const r = M.rollDay(v, day);
  assert.deepEqual([r.rolled, r.clockBack, r.save.clock.day], [true, false, day]);
  const mv = M.missionsView(r.save, day);
  assert.equal(mv.current, true);
  assert.ok(mv.available > 0, 'today\'s missions are on offer');
  // a calendar at most one day ahead (time zones) is left to the clock-back rule; a normal load never rewinds
  for (const ahead of ['2026-12-13', '2026-12-14']) {
    const t = M.clone(s);
    t.clock.day = ahead;
    const p2 = M.createStore(M.memoryStorage(), { today: () => day }).importPreview(M.exportSave(t));
    assert.deepEqual([p2.summary.calendar, p2.save.clock.day], [null, ahead]);
  }
  const mem = M.memoryStorage();
  const local = M.createStore(mem, { today: () => '2099-01-01' });
  local.write(s);
  const later = M.createStore(mem, { today: () => day }).load();
  assert.equal(later.save.clock.day, '2099-01-01', 'store.load keeps the clock-back rule');
});

test('R2-META-05: the profile name drops control, zero-width and bidi characters, in repair and in setProfileName', () => {
  const s = saveWith({});
  s.profile.name = '‮evil\u0000name';
  const fixed = M.repairSave(M.clone(s), { today: TODAY });
  assert.equal(fixed.save.profile.name, 'evilname');
  assert.ok(fixed.fixes.includes('profile.name cleaned'));
  assert.deepEqual(M.repairSave(M.clone(fixed.save), { today: TODAY }).fixes, [], 'idempotent');
  for (const [raw, want] of [['​⁦﻿', 'Player'], ['  Ann  ', 'Ann'], ['abcdefghijk😀', 'abcdefghijk'], ['x'.repeat(20), 'x'.repeat(12)]]) {
    const t = M.clone(s);
    t.profile.name = raw;
    assert.equal(M.repairSave(t, { today: TODAY }).save.profile.name, want, JSON.stringify(raw));
  }
  assert.equal(M.setProfileName(s, '‮Jo\u0007sie‏').save.profile.name, 'Josie');
  assert.equal(M.setProfileName(s, '‮\u0000').reason, 'invalid');
  assert.equal(M.setProfileName(s, 'x'.repeat(13)).reason, 'invalid');
  assert.equal(M.setProfileName(s, 'Zoë ✨').save.profile.name, 'Zoë ✨');
});

test('R2-META-04: Daily TA gold sits 3 % off the loaner\'s REF lap and Daily Rush gold at the REF\'s count; career tables unchanged', () => {
  assert.deepEqual({ ...M.DAILY_TA_FACTORS }, { bronze: 1.08, silver: 1.05, gold: 1.03 });
  assert.deepEqual({ ...M.DAILY_RUSH_TIER_FACTORS }, { bronze: 0.80, silver: 0.90, gold: 1.0 }, 'final round: bronze 0.75 → 0.80');
  assert.equal(M.medalTimesFromLaps({ PL0: 20, PL3: 19, PL6: 18 }).gold, M.lapLimit(M.MEDAL_FACTORS.gold, 19), 'career medals still from MEDAL_FACTORS');
  assert.deepEqual({ ...M.RUSH_TIER_FACTORS }, { bronze: 0.55, silver: 0.75, gold: 0.95 }, 'career Rush tiers untouched');
  const day = (mode) => { for (let i = 0; i < 7; i++) { const d = `2026-12-${String(14 + i).padStart(2, '0')}`; if (M.dailySpec(d).mode === mode) return d; } return null; };
  const ta = M.dailySpec(day('TA'));
  const tg = M.dailyTargets(ta, { parLap: 24.567 });
  assert.deepEqual([tg.bronze, tg.silver, tg.gold], [M.lapLimit(1.08, 24.567), M.lapLimit(1.05, 24.567), M.lapLimit(1.03, 24.567)]);
  assert.equal(M.dailyTierOf(tg, 24.567 * 1.025), 3, 'a lap 2.5 % off the REF lap is Daily gold');
  assert.deepEqual(ta.tiers.factors, { bronze: 1.08, silver: 1.05, gold: 1.03 });
  const rush = M.dailySpec(day('RUSH'));
  const rt = M.dailyTargets(rush, { rushCount: 14 });
  assert.deepEqual([rt.bronze, rt.silver, rt.gold], [11, 13, 14]);
  assert.deepEqual(rush.tiers.factors, { bronze: 0.8, silver: 0.9, gold: 1 });
  // a career Rush event still uses the career factors
  const ev = M.eventConfig('L1E7');
  assert.deepEqual(ev.thresholds, M.scoreThresholds('RUSH', ev.ref));
});
