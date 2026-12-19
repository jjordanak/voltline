// Voltline — sim smoke test: full 6-car races on three tracks with simple scripted drivers (the reference
// throttle rule of 01 §15.7 with staggered skill, plus naive lane changes and boosts), printing the results
// and the simulation speed. Target: a 6-car race simulates at least 50× real time in Node.
//
//   node tools/sim-smoke.mjs                 three races (T1, T6, T11)
//   node tools/sim-smoke.mjs --modes         also one short event of every mode (RACE, TA, ELIM, DUEL, EDGE, RUSH, VERSUS)
//   node tools/sim-smoke.mjs --track T8 --laps 4 --seed 7
//
// The scripted driver here is NOT the game's AI (src/core/ai); it only reads the snapshot and writes CarInput,
// which is all a driver may do. tests/core/sim.test.mjs imports `createScriptedDriver` and `runRace` from here.

import { pathToFileURL } from 'node:url';
import {
  DT, CAR_LEN, CELL_CU, createRace, getTrack, resolveSlot, makeStats, statsFromEffective, referenceProfile,
  tableAt, mulberry32, REF_LOOK_T, REF_LOOK_M, SIM_VERSION,
} from '../src/core/index.js';

const CLASS_STATS = {
  C: { accel: 24.0, vTop: 46.0, grip: 24.0, brake: 26.0, stabMax: 1.0, stabRec: 0.5, boostDur: 1.2 },
  B: { accel: 35.0, vTop: 56.6, grip: 29.4, brake: 33.5, stabMax: 1.18, stabRec: 0.575, boostDur: 1.56, chargeMul: 1.12 },
  A: { accel: 43.0, vTop: 67.3, grip: 32.8, brake: 37.1, stabMax: 1.12, stabRec: 0.575, boostDur: 1.70, chargeMul: 1.12 },
  S: { accel: 55.9, vTop: 72.2, grip: 40.2, brake: 44.8, stabMax: 1.06, stabRec: 0.575, boostDur: 1.63, chargeMul: 1.12, mass: 0.82 },
};

/**
 * A simple scripted driver: reference throttle rule on a profile built at ρ* = 0.80 + 0.18·skill, lifts
 * behind a slower car, pulls out to pass in zones, fires a cell on long straights. Reads the snapshot only.
 * @param {object} race from createRace
 * @param {number} carIndex
 * @param {{ skill?: number, seed?: number, lanes?: boolean, boost?: boolean, rho?: number, follow?: boolean }} [opts]
 *   lanes / boost / follow: false switches that behaviour off (follow: false = never lifts for the car ahead)
 * @returns {{ update: (snapshot: object) => { throttle: boolean, lane: number, boost: boolean } }}
 */
export function createScriptedDriver(race, carIndex, opts = {}) {
  const track = race.track;
  const stats = race.stats[carIndex];
  const skill = opts.skill === undefined ? 0.8 : opts.skill;
  const rho = opts.rho === undefined ? 0.80 + 0.18 * skill : opts.rho;
  const rng = mulberry32((opts.seed || 1) + 7919 * carIndex);
  const profiles = [];
  for (let l = 0; l < track.lanes; l++) profiles.push(referenceProfile(track, stats, l, { rho, brakeFactor: 0.78 + 0.14 * skill }).vT);
  const out = { throttle: false, lane: 0, boost: false };
  const react = 0.10 + 0.35 * (1 - skill);
  let laneCooldown = 0;
  let boostCooldown = 0;
  return {
    update(snap) {
      const me = snap.cars[carIndex];
      out.lane = 0;
      out.boost = false;
      out.throttle = false;
      if (snap.state === 'COUNTDOWN' || snap.state === 'GRID') return out;
      if (me.mode !== 'RACING') return out;
      if (snap.time < react && me.launch === 'NONE') return out;
      const look = me.s + REF_LOOK_T * me.v + REF_LOOK_M;
      let target = tableAt(track, profiles[me.lane], look);
      if (me.lc.state === 'CHANGING' || me.lc.state === 'ABORTING') {
        const other = tableAt(track, profiles[me.lane === me.lc.to ? me.lc.from : me.lc.to], look);
        if (other < target) target = other;
      }
      let throttle = me.v < target;
      // Car ahead in my lane?
      let lead = null;
      let gap = 1e9;
      for (let i = 0; i < snap.cars.length; i++) {
        if (i === carIndex) continue;
        const c = snap.cars[i];
        if (c.mode !== 'RACING' || c.ghost || Math.abs(c.d - me.d) > 1.7) continue;
        let ds = c.s - me.s;
        if (ds < -0.5 * track.L) ds += track.L; else if (ds > 0.5 * track.L) ds -= track.L;
        if (ds > 0 && ds < gap) {
          gap = ds;
          lead = c;
        }
      }
      if (lead) {
        const closing = me.v - lead.v;
        const bumper = gap - CAR_LEN;
        if (opts.follow !== false && closing > 0 && bumper < 2 + 0.45 * closing + (1 - skill) * 6) throttle = false;
        if (laneCooldown <= 0 && me.lc.state === 'IDLE' && bumper < 25 && closing > -1 && opts.lanes !== false) {
          let dir = rng.chance(0.5) ? 1 : -1;
          if (me.lane + dir < 0 || me.lane + dir >= track.lanes) dir = -dir;
          out.lane = dir;
          laneCooldown = 2.0;
        }
      }
      if (laneCooldown > 0) laneCooldown -= DT;
      // Boost on a long straight: the braking curve is far above the present speed for the whole burst.
      if (boostCooldown > 0) boostCooldown -= DT;
      if (opts.boost !== false && throttle && !me.boosting && me.cu >= CELL_CU && boostCooldown <= 0 && me.rho < 0.3) {
        const far = tableAt(track, profiles[me.lane], me.s + stats.boostDur * stats.vTopB + 30);
        const near = tableAt(track, profiles[me.lane], me.s + 0.5 * stats.boostDur * stats.vTopB);
        if (far >= stats.vTop && near >= stats.vTopB && me.v > 0.4 * stats.vTop) {
          out.boost = true;
          boostCooldown = 1.0;
        }
      }
      out.throttle = throttle;
      return out;
    },
  };
}

/**
 * Run a race to DONE with one scripted driver per configured car (traffic cars use the sim's built-in driver).
 * @param {object} config RaceConfig
 * @param {{ skills?: number[], rhos?: number[], seed?: number, maxTicks?: number,
 *   onTick?: (race: object, snap: object, events: object[]) => void, lanes?: boolean, boost?: boolean,
 *   follow?: boolean }} [opts] skills / rhos are per car index (cycled); default skill 1 − 0.08·index
 * @returns {{ race: object, ticks: number, ms: number, events: Object<string, number>, results: object[] }}
 */
export function runRace(config, opts = {}) {
  const race = createRace(config);
  const n = config.cars.length;
  const drivers = [];
  for (let i = 0; i < n; i++) {
    const skill = opts.skills ? opts.skills[i % opts.skills.length] : 1 - 0.08 * i;
    drivers.push(createScriptedDriver(race, i, {
      skill, seed: opts.seed || config.seed || 1, lanes: opts.lanes, boost: opts.boost, follow: opts.follow,
      rho: opts.rhos ? opts.rhos[i % opts.rhos.length] : undefined,
    }));
  }
  const inputs = new Array(race.carIds.length).fill(null);
  const counts = {};
  const maxTicks = opts.maxTicks || 120 * 1200;
  const t0 = process.hrtime.bigint();
  let ticks = 0;
  while (race.state !== 'DONE' && ticks < maxTicks) {
    const snap = race.snapshot();
    for (let i = 0; i < n; i++) inputs[i] = drivers[i].update(snap);
    race.step(inputs);
    ticks++;
    const ev = race.drainEvents();
    for (let k = 0; k < ev.length; k++) counts[ev[k].type] = (counts[ev[k].type] || 0) + 1;
    if (opts.onTick) opts.onTick(race, snap, ev);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { race, ticks, ms, events: counts, results: race.results() };
}

// Car i is driven with skill 1 − 0.08·i and starts on slot count − 1 − i: the quickest driver starts last.
function field(cls, count, humans = 0) {
  const cars = [];
  for (let i = 0; i < count; i++) {
    const base = CLASS_STATS[cls];
    // Small spread so the field is not six identical cars.
    const k = 1 + 0.01 * ((i * 3) % 5 - 2);
    cars.push({
      id: i < humans ? `p${i + 1}` : `car${i}`, driver: i < humans ? `human:${i}` : `ai:script${i}`,
      stats: makeStats({ ...base, accel: base.accel * k, grip: base.grip / k }), gridSlot: count - 1 - i, carId: 'smoke',
    });
  }
  return cars;
}

function printResults(title, run) {
  const { race, ticks, ms, results } = run;
  const simS = ticks * DT;
  console.log(`\n${title}: state ${race.state}, ${ticks} ticks = ${simS.toFixed(1)} s sim in ${ms.toFixed(0)} ms ` +
    `-> ${(ticks / (ms / 1000)).toFixed(0)} ticks/s, ${(simS / (ms / 1000)).toFixed(0)}x real time`);
  const rows = results.slice().sort((a, b) => a.position - b.position);
  for (const r of rows) {
    console.log(`  P${r.position} ${r.id.padEnd(6)} total ${r.totalTime.toFixed(2).padStart(7)}  best ${r.bestLap.toFixed(2).padStart(6)}  laps ${r.lapTimes.length}` +
      `  deslots ${r.deslots}  overtakes ${r.overtakes}  passed ${r.timesPassed}  hits ${r.hitsGiven}/${r.hitsTaken}  boosts ${r.boostsFired}` +
      `  lanechg ${r.laneChanges}  edge ${r.edgeTime.toFixed(1)}s  draft ${r.draftTime.toFixed(1)}s  clean ${r.cleanLaps}  margin ${r.marginToNext.toFixed(2)}` +
      (r.edgeScore ? `  edgeScore ${r.edgeScore}` : ''));
  }
  const ev = Object.entries(run.events).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`  events: ${ev}`);
  return simS / (ms / 1000);
}

function trackOf(slotKey) {
  const r = resolveSlot(slotKey);
  return { track: getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror }), slot: r.slot };
}

const SLOT_CLASS = { T1: 'C', T2: 'C', T3: 'C', T4: 'C', T5: 'B', T6: 'B', T7: 'B', T8: 'B', T9: 'A', T10: 'A', T11: 'S' };

function main() {
  const argv = process.argv.slice(2);
  const arg = (name, def) => {
    const i = argv.indexOf(name);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
  };
  const seed = Number(arg('--seed', 20261210));
  const slots = argv.includes('--track') ? [arg('--track', 'T1')] : ['T1', 'T6', 'T11'];
  const lapsArg = Number(arg('--laps', 0));
  console.log(`Voltline sim smoke — SIM_VERSION ${SIM_VERSION}, seed ${seed}`);
  let worst = Infinity;
  for (const key of slots) {
    const { track, slot } = trackOf(key);
    const cls = SLOT_CLASS[slot] || 'C';
    const laps = lapsArg || Math.max(2, Math.min(8, Math.round(100 / (track.L / (0.62 * CLASS_STATS[cls].vTop)))));
    // Warm-up run so the JIT does not dominate the timing of the first race.
    runRace({ mode: 'RACE', track, laps: 1, seed, cars: field(cls, 6) }, { seed });
    const run = runRace({ mode: 'RACE', track, laps, seed, cars: field(cls, 6), meta: { context: 'smoke', trackSlot: slot, classId: cls } }, { seed });
    const x = printResults(`RACE ${key} "${track.name}" class ${cls}, ${laps} laps, 6 cars`, run);
    if (x < worst) worst = x;
  }
  console.log(`\nslowest race: ${worst.toFixed(0)}x real time (target >= 50x) -> ${worst >= 50 ? 'OK' : 'TOO SLOW'}`);

  if (argv.includes('--modes')) {
    const { track } = trackOf('T1');
    const nib = statsFromEffective({});
    const modes = [
      ['TA', { mode: 'TA', laps: 3, cars: field('C', 1, 1), medals: { bronze: 21, silver: 20, gold: 19.2, volt: 18.8 } }],
      ['ELIM', { mode: 'ELIM', cars: field('C', 6, 1) }],
      ['DUEL', { mode: 'DUEL', laps: 3, cars: field('C', 2, 1) }],
      ['EDGE', { mode: 'EDGE', duration: 60, cars: field('C', 1, 1) }],
      ['RUSH', { mode: 'RUSH', duration: 75, cars: field('C', 1, 1), traffic: { stats: nib, count: 5 } }],
      ['VERSUS', { mode: 'VERSUS', laps: 4, cars: field('C', 4, 2) }],
    ];
    for (const [name, cfg] of modes) {
      const run = runRace({ track, seed, ...cfg }, { seed, skills: [0.95, 0.9, 0.8, 0.7, 0.6, 0.5] });
      printResults(`${name} on T1`, run);
      const R = run.race.internal;
      if (R.rush) console.log(`  rush count ${R.rush.count}, level ${R.rush.level}`);
      if (R.edge) console.log(`  edge points ${Math.floor(R.edge.points)}, M ${R.edge.M}, hot ${R.edge.hot}/${R.edge.corners}`);
      if (R.elim) console.log(`  elimination order: ${R.cars.filter((c) => c.elimPos).sort((a, b) => b.elimPos - a.elimPos).map((c) => `${c.id}(P${c.elimPos} @${c.elimTime.toFixed(1)}s)`).join(' ')}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
