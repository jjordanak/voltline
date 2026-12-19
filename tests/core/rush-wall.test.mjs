// Overtake Rush, 01 §13.8's free lane on a four-lane layout (final round, R3-SE-01): traffic cars that between them
// claim every lane never span less than RUSH_WALL_GAP m. Two holes the 2- and 3-lane test in sim-systems did not see:
// wallCap compared true speeds with centreline gaps (a car on the outside of a corner covers less centreline than
// its speed says), and a lane change was judged only when it was armed, from a driver's view.
// Run: node --test tests/core/rush-wall.test.mjs   (about 6 s)

import test from 'node:test';
import assert from 'node:assert/strict';

import { createRace, laneGap, RUSH_WALL_GAP } from '../../src/core/index.js';
import { centreSpeed, laneScale } from '../../src/core/sim/traffic.js';
import { driversForRace } from '../../src/core/ai/index.js';
import { trackOf, carStats } from '../../tools/sim-race.mjs';
import { CLASSES } from '../../src/meta/data/cars.js';

function claim(c) {
  return (1 << c.lane) | ((c.lc.state === 'CHANGING' || c.lc.state === 'ABORTING') ? (1 << c.lc.to) : 0);
}

/** Shortest centre-to-centre span (centreline measure) of any set of tangible traffic cars that claims every lane. */
function shortestWall(track, snap) {
  const full = (1 << track.lanes) - 1;
  const T = snap.cars.filter((c) => c.driver === 'traffic' && c.mode === 'RACING' && !c.ghost);
  let best = Infinity;
  for (const r of T) {
    const ahead = T.filter((c) => c !== r).map((c) => ({ c, g: laneGap(track, r.s, c.s, 0) }))
      .filter((o) => o.g >= 0).sort((a, b) => a.g - b.g);
    let m = claim(r);
    for (const o of ahead) {
      m |= claim(o.c);
      if (m === full) {
        if (o.g < best) best = o.g;
        break;
      }
    }
  }
  return best;
}

test('centreSpeed / laneScale: a car on the outside of a corner covers less centreline than its speed', () => {
  const { track } = trackOf('T6');
  let i = 0;
  while (track.kGeom[i] === 0) i++;
  const s = (i + 0.5) * track.ds;
  const k = track.kGeom[i];
  const out = k > 0 ? Math.min(...track.offsets) : Math.max(...track.offsets);
  assert.ok(Math.abs(laneScale(track, s, out) - (1 - out * k)) < 1e-12);
  assert.ok(centreSpeed(track, s, out, 20) < 20, 'outside lane');
  assert.ok(centreSpeed(track, s, -out, 20) > 20, 'inside lane');
  assert.equal(centreSpeed(track, 0.5 * track.ds, 1.5, 20) === 20, track.kGeom[0] === 0, 'straight: the same speed');
});

test('RUSH on T6 (4 lanes): traffic never walls the track, AI and built-in traffic drivers (R3-SE-01)', () => {
  const { track } = trackOf('T6');
  const stats = carStats(CLASSES.B.refCar, 0);
  // seed 2 at skill 0.9: a re-placed car started a change 18 m ahead of one already changing (span 18.6 m);
  // seed 3 at skill 1.0: the rear car held 34 m to an outside car while closing on an inside one (29.3 m).
  for (const [seed, skill, builtin] of [[2, 0.9, false], [3, 1.0, false], [3, 1.0, true]]) {
    const race = createRace({ mode: 'RUSH', track, duration: 80, seed, traffic: { stats },
      cars: [{ id: 'p', driver: 'ai:wren', stats, gridSlot: 0, ai: { skill } }] });
    const set = driversForRace(race);
    let worst = Infinity;
    let laneStarts = 0;
    while (race.state !== 'DONE') {
      let inp = set.inputs(race.snapshot());
      if (builtin) inp = inp.map((x, i) => (i === 0 ? x : null));
      race.step(inp);
      for (const e of race.drainEvents()) if (e.type === 'laneStart' && e.ci !== 0) laneStarts++;
      const snap = race.snapshot();
      if (snap.state !== 'RUNNING') continue;
      const w = shortestWall(track, snap);
      if (w < worst) worst = w;
    }
    assert.ok(worst >= RUSH_WALL_GAP, `seed ${seed} skill ${skill}${builtin ? ' built-in' : ''}: shortest wall ${worst.toFixed(1)} m`);
    assert.ok(race.result('p').overtakes >= 10, `passes ${race.result('p').overtakes}`);
    if (!builtin) assert.ok(laneStarts >= 1, `traffic still changes lanes (${laneStarts})`);
  }
});
