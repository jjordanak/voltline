// Medals of a Time Attack run: the sim's provisional `medal` / `lapsUnder` (src/core/sim/result.js) must be what meta
// computes on commit (src/meta/data/ref.js lapWithin / medalForLap, src/meta/commit.js applyMedals), whatever rule meta
// uses (final round, R3-SE-MEDAL-CORE: core used a raw compare while meta compared in whole milliseconds; meta has since
// moved the half-millisecond margin into its thresholds and compares plainly, and core duplicates that rule).
// Run: node --test tests/core/medals.test.mjs   (about 2 s)

import test from 'node:test';
import assert from 'node:assert/strict';

import { createRace, getTrack, makeStats } from '../../src/core/index.js';
import { driversForRace } from '../../src/core/ai/index.js';
import { lapWithin as coreWithin, medalsFor } from '../../src/core/sim/result.js';
import { lapWithin as metaWithin, medalForLap } from '../../src/meta/data/ref.js';

const TIERS = ['bronze', 'silver', 'gold', 'volt'];

/** What meta's commit makes of a run (src/meta/commit.js applyMedals, with meta's own exported rules). */
function metaMedals(lapTimes, medals) {
  const laps = lapTimes.filter((t) => t > 0);
  const best = laps.length ? Math.min(...laps) : 0;
  const lapsUnder = { bronze: 0, silver: 0, gold: 0, volt: 0 };
  for (const t of laps) for (const name of TIERS) if (metaWithin(t, medals[name])) lapsUnder[name]++;
  return { medal: medalForLap(best, medals), lapsUnder, best };
}

test('lapWithin: core and meta agree on boundary laps (18.9604 against 18.96 and 18.97, no-lap values)', () => {
  for (const [lap, limit] of [[18.9604, 18.96], [18.9604, 18.97], [18.96, 18.96], [18.9606, 18.96], [0, 18.96], [18.9, 0]]) {
    assert.equal(coreWithin(lap, limit), metaWithin(lap, limit), `lap ${lap} vs limit ${limit}`);
  }
  let n = 0;
  for (const limit of [18.96, 18.75, 19.0, 20.5, 17.123, 31.007, 0, -1]) {
    for (const offMs of [-1, -0.6, -0.5, -0.4999, -0.4, -1e-4, 0, 1e-4, 0.4, 0.4999, 0.5, 0.5001, 0.6, 1, 7]) {
      const lap = limit + offMs / 1000;
      assert.equal(coreWithin(lap, limit), metaWithin(lap, limit), `lap ${lap} vs limit ${limit}`);
      n++;
    }
    for (const lap of [0, -2, NaN]) assert.equal(coreWithin(lap, limit), metaWithin(lap, limit), `lap ${lap}`);
  }
  assert.ok(n >= 100);
});

test('medalsFor: the same medal and lapsUnder as meta for laps on every tier boundary', () => {
  const medals = { bronze: 20.5, silver: 19.48, gold: 18.96, volt: 18.4 };
  const sets = [
    [18.9604], [18.9606], [19.4804, 20.5004, 20.5006], [18.4004, 18.9604, 19.4796],
    [21.2, 20.4999], [0, 18.9604, 19.0], [18.3995, 18.4005], [], [0],
  ];
  for (const laps of sets) {
    const m = metaMedals(laps, medals);
    const c = medalsFor(laps, m.best, medals);
    assert.equal(c.medal, m.medal, `medal for ${laps.join(', ')}`);
    assert.deepEqual(c.lapsUnder, m.lapsUnder, `lapsUnder for ${laps.join(', ')}`);
  }
  assert.equal(medalsFor([18.9604], 18.9604, { ...medals, gold: 18.97 }).medal, 3, '18.9604 is gold against 18.97');
  assert.equal(medalsFor([18.9604], 18.9604, null).medal, 0);
  assert.equal(medalsFor([0, -1], 0, medals).medal, 0, 'no laps, no medal');
});

test('a Time Attack result carries the medal meta will give it, with medal times on and around the best lap', () => {
  const track = getTrack('lamp_loop');
  const stats = makeStats();
  const runTA = (medals) => {
    const race = createRace({ mode: 'TA', track, laps: 2, seed: 3, medals, cars: [{ id: 'p', driver: 'ref', stats }] });
    const set = driversForRace(race);
    while (race.state !== 'DONE' && race.time < 200) race.step(set.inputs(race.snapshot()));
    return race.result('p');
  };
  const first = runTA(null);
  const b = first.bestLap;
  assert.ok(b > 15 && b < 25, `a flying lap (${b})`);
  // The gold time exactly on the best lap, then the best lap rounded to the millisecond (either side of it).
  for (const gold of [b, Math.round(b * 1000) / 1000, Math.ceil(b * 100) / 100]) {
    const medals = { bronze: b + 1, silver: b + 0.4, gold, volt: b - 0.5 };
    const r = runTA(medals);
    assert.equal(r.bestLap, b, 'deterministic rerun');
    const m = metaMedals(r.lapTimes, medals);
    assert.equal(r.medal, m.medal, `best ${b} against gold ${gold}`);
    assert.deepEqual(r.lapsUnder, m.lapsUnder);
  }
  assert.equal(runTA({ bronze: b + 1, silver: b + 0.4, gold: b, volt: b - 0.5 }).medal, 3, 'a lap equal to the gold time');
});
