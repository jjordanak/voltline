// Quality ladder and frame-time governor (src/render/quality.js). 04 §12 was never written; these tests are its contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, SCALES, LADDER, GOVERNOR, createGovernor, initialStep, stepOfTier } from '../../src/render/quality.js';

const feed = (g, ms, n) => {
  const changes = [];
  for (let i = 0; i < n; i++) {
    const r = g.sample(ms);
    if (r !== null) changes.push(r);
  }
  return changes;
};

test('ladder: 3 tiers × 3 scales, best first', () => {
  assert.equal(LADDER.length, 9);
  assert.deepEqual(LADDER.map((s) => s.tier), ['high', 'high', 'high', 'med', 'med', 'med', 'low', 'low', 'low']);
  for (let i = 0; i < 9; i++) assert.equal(LADDER[i].scale, SCALES[i % 3]);
  assert.equal(stepOfTier('high'), 0);
  assert.equal(stepOfTier('med'), 3);
  assert.equal(stepOfTier('low'), 6);
  // Cost never rises down the ladder: taps, MSAA and DPR caps are monotonic across tiers.
  for (const k of ['dprCap', 'msaa', 'bloomLevels', 'tiltTaps', 'reflTaps', 'envSize', 'roadCars', 'propFraction']) {
    assert.ok(TIERS.high[k] >= TIERS.med[k] && TIERS.med[k] >= TIERS.low[k], k);
  }
  assert.equal(TIERS.low.reflections, false);
});

test('governor: steps down under sustained slow frames, one window at a time', () => {
  const g = createGovernor({ step: 0 });
  const changes = feed(g, 24, 4 * (GOVERNOR.WINDOW + GOVERNOR.WARMUP));
  assert.deepEqual(changes, [1, 2, 3, 4]);
});

test('governor: very slow frames drop two steps; stalls (every frame a "pause") still step down', () => {
  const g = createGovernor({ step: 0 });
  assert.deepEqual(feed(g, 40, GOVERNOR.WINDOW + GOVERNOR.WARMUP), [2]);
  const s = createGovernor({ step: 0 });
  assert.deepEqual(feed(s, 400, 20), [2, 4, 6, 8]);
  assert.equal(s.step, 8);
});

test('governor: a single long pause is ignored', () => {
  const g = createGovernor({ step: 3 });
  feed(g, 16.7, 60);
  assert.equal(g.sample(3000), null);
  assert.deepEqual(feed(g, 16.7, 100), []);
  assert.equal(g.step, 3);
});

test('governor: steps up only after several clean windows, and bans a step it had to leave again', () => {
  const g = createGovernor({ step: 4 });
  const up = feed(g, 16.7, GOVERNOR.WARMUP + GOVERNOR.WINDOW * GOVERNOR.UP_WINDOWS);
  assert.deepEqual(up, [3]);
  // The new step turns out too heavy: back down at once, and step 3 is banned for BAN_S seconds.
  assert.deepEqual(feed(g, 26, GOVERNOR.WARMUP + GOVERNOR.WINDOW), [4]);
  const quiet = feed(g, 16.7, Math.round((GOVERNOR.BAN_S - 8) * 60));
  assert.deepEqual(quiet, [], 'no retry inside the ban');
  const later = feed(g, 16.7, 12 * 60);
  assert.deepEqual(later, [3], 'retry after the ban');
});

test('governor: range, manual set and disabled mode', () => {
  const g = createGovernor({ step: 0, min: 6, max: 8 });
  assert.equal(g.step, 6, 'clamped into the LDR range');
  assert.equal(g.set(0), 6);
  assert.equal(g.set(8), 8);
  g.setEnabled(false);
  assert.deepEqual(feed(g, 16.7, 2000), []);
  assert.deepEqual(feed(g, 400, 50), []);
  assert.equal(g.step, 8);
  g.setEnabled(true);
  assert.equal(g.setRange(0, 4), 4);
});

test('initialStep: software renderers start at the bottom, phones in the middle, desktops high', () => {
  assert.equal(initialStep({ software: true }), 8);
  assert.equal(initialStep({ mobile: true, cores: 4, memoryGb: 4 }), stepOfTier('low'));
  assert.equal(initialStep({ mobile: true, cores: 8, memoryGb: 8 }), stepOfTier('med'));
  assert.equal(initialStep({ cores: 12 }), stepOfTier('high'));
});
