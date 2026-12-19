// Regression tests for the final-round meta fixes (R1-META-02, R2-META-02, R2-META-04 and the side effects R3-SE-09 /
// R3-SE-10 of the r2 balance pass). The duel / event balance itself is measured by tools/balance.mjs --checks and
// tests/balance; what is locked here is the data and the threshold arithmetic those measurements rest on.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import { medalOf } from '../../src/ui/hud/timing.js';
import { medalsFor } from '../../src/core/sim/result.js';

/** The sim's own provisional medal (src/core/sim/result.js `medalsFor`, what RaceResult.medal carries). */
function coreMedal(lap, medals) {
  return medalsFor([lap], lap, medals).medal;
}

test('R1-META-02 (final): meta, the sim and the HUD give the same medal for every lap; a REF-equal lap is gold', () => {
  // REF laps are stored to 0.001 s; the REF's real lap is anywhere in [stored − 0.5 ms, stored + 0.5 ms).
  let checked = 0;
  for (let k = 0; k < 400; k++) {
    const pl3 = Math.round((15 + k * 0.0371) * 1000) / 1000; // walks every millisecond digit, exact hundredths too
    const laps = { PL0: Math.round(pl3 * 1.05 * 1000) / 1000, PL3: pl3, PL6: Math.round(pl3 * 0.95 * 1000) / 1000 };
    const m = M.medalTimesFromLaps(laps);
    for (const u of [-0.0005, -0.0001, 0, 0.0001, 0.00036807, 0.000499]) {
      const real = pl3 + u;
      assert.equal(M.medalForLap(real, m), 3, `REF lap ${real} (stored ${pl3}) is gold against ${m.gold}`);
      assert.equal(medalOf(real, m), 3, 'the HUD agrees');
    }
    for (const k2 of ['bronze', 'silver', 'gold', 'volt']) {
      for (const d of [-0.004, -1e-7, 0, 1e-7, 0.0004, 0.0049]) {
        const lap = m[k2] + d;
        const meta = M.medalForLap(lap, m);
        assert.equal(meta, medalOf(lap, m), `lap ${lap} vs ${k2} ${m[k2]}: meta and HUD agree`);
        assert.equal(meta, coreMedal(lap, m), `lap ${lap} vs ${k2} ${m[k2]}: meta and the sim agree`);
        checked++;
      }
    }
  }
  assert.ok(checked > 9000);
  // The verifier's day: 2026-12-21's REF lap 18.96036807 s is stored as 18.960. Career gold (1.00 x PL) is 18.97.
  const m = M.medalTimesFromLaps({ PL0: 19.9, PL3: 18.96, PL6: 18.1 });
  assert.deepEqual([m.gold, M.medalForLap(18.96036807, m), medalOf(18.96036807, m), coreMedal(18.96036807, m)], [18.97, 3, 3, 3]);
  // Daily TA: the tier stamp (dailyTierOf), the HUD banner and the results lap badge read the same targets the same way.
  const spec = M.dailySpec('2026-12-21');
  const x = M.dailyTargets({ ...spec, mode: 'TA', tiers: { metric: 'lap', lowerIsBetter: true } }, { parLap: 18.96 });
  const medals = { bronze: x.bronze, silver: x.silver, gold: x.gold, volt: 0 };
  for (const lap of [18.96036807, x.gold, x.gold + 1e-6, x.silver, x.silver + 0.0004, x.bronze, x.bronze + 0.001]) {
    assert.equal(M.dailyTierOf(x, lap), medalOf(lap, medals), `Daily lap ${lap}`);
  }
  assert.equal(M.lapLimit(1, 18.96), 18.97);
  assert.equal(M.lapLimit(1, 18.959), 18.96, 'only an exact-hundredth REF lap moves up a hundredth at factor 1');
});

test('R2-META-02 (final): Sable and Roxy leave a struggling player with a maxed car a way through', async () => {
  // Data: Sable Anvil 5 (gear −1, magnet +4) at 0.95 (was 1.00), Roxy Ratchet 5 (gear −1) at 0.885 (was 0.90); the
  // rival table and the event rows agree, and no rival drives a maxed car (02 §2.5: rival car and skill never change).
  const sable = M.RIVALS[3];
  const roxy = M.RIVALS[1];
  assert.deepEqual([sable.carId, sable.level, sable.tune, sable.skill], ['anvil', 5, { gear: -1, magnet: 4 }, 0.95]);
  assert.deepEqual([roxy.carId, roxy.level, roxy.tune, roxy.skill], ['ratchet', 5, { gear: -1, magnet: 0 }, 0.885]);
  for (const r of M.RIVALS) {
    const ev = M.eventConfig(r.eventId);
    assert.deepEqual([ev.ai.skill, ev.ai.level, ev.ai.rivalCar], [r.skill, r.level, r.carId], `${r.eventId} row = rival table`);
    assert.ok(ev.ai.level < M.MAX_LEVEL, `${r.eventId}: the rival's car is below the maximum level`);
  }
  // Sim (tools/balance.mjs, seeds 1–24, deterministic): a maxed Skitter at skill 0.75 (the weak career's skill at
  // Sable) beat the r2 Sable 0 / 24 times; a maxed Nib at 0.68 beat the r2 Roxy 1 / 24 times. Now 5 / 24 and 4 / 24
  // (seeds 1–48: 13 % at 0.74 and 19 % at 0.68, the tools/balance-checks.mjs duel floor).
  const { simulate, raceSeed } = await import('../../tools/balance.mjs');
  const wins = (id, carId, skill) => {
    let w = 0;
    for (let k = 1; k <= 24; k++) if (simulate(id, { skill, seed: raceSeed(id, k), garage: { carId, levels: 6 }, strategy: 'objective' }).position === 1) w++;
    return w;
  };
  const l4b = wins('L4B', 'skitter', 0.75);
  const l2b = wins('L2B', 'nib', 0.68);
  assert.ok(l4b >= 3, `maxed Skitter at 0.75 beats Sable ${l4b} / 24 (r2: 0 / 24)`);
  assert.ok(l2b >= 3, `maxed Nib at 0.68 beats Roxy ${l2b} / 24 (r2: 1 / 24)`);
});

test('R2-META-04 (final): Daily Rush bronze at 0.80 x the REF count; TA and career tables unchanged', () => {
  assert.deepEqual({ ...M.DAILY_RUSH_TIER_FACTORS }, { bronze: 0.8, silver: 0.9, gold: 1 });
  assert.deepEqual({ ...M.DAILY_TA_FACTORS }, { bronze: 1.08, silver: 1.05, gold: 1.03 });
  assert.deepEqual({ ...M.RUSH_TIER_FACTORS }, { bronze: 0.55, silver: 0.75, gold: 0.95 });
  assert.deepEqual({ ...M.MEDAL_FACTORS }, { bronze: 1.08, silver: 1.03, gold: 1, volt: 0.985 });
  let rushDay = null;
  for (let i = 0; i < 7 && !rushDay; i++) { const d = `2026-12-${14 + i}`; if (M.dailySpec(d).mode === 'RUSH') rushDay = d; }
  const spec = M.dailySpec(rushDay);
  // REF counts of real Daily Rush days are 9–18 passes: bronze / silver / gold
  const table = [9, 12, 14, 16, 18].map((n) => { const t = M.dailyTargets(spec, { rushCount: n }); return [t.bronze, t.silver, t.gold]; });
  assert.deepEqual(table, [[7, 8, 9], [10, 11, 12], [11, 13, 14], [13, 14, 16], [14, 16, 18]]);
  const t = M.dailyTargets(spec, { rushCount: 12 });
  assert.deepEqual([9, 10, 11, 12, 13].map((p) => M.dailyTierOf(t, p)), [0, 1, 2, 3, 3]);
});
