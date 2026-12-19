// Voltline — reference laps for every shipped layout and lane (01-gameplay.md §15.7).
//
//   node tools/ref-run.mjs                    all 11 layouts, forward, Nib L0 + the class reference car
//   node tools/ref-run.mjs --only T6          one layout (slot key or track id; T6R / T4M select a variant)
//   node tools/ref-run.mjs --variants         also reverse, mirror and reverse+mirror
//   node tools/ref-run.mjs --rho 1.04         another target ratio (default 0.96)
//   node tools/ref-run.mjs --no-features      ignore slick patches (the "features ignored" laps of 01 §10)
//   node tools/ref-run.mjs --json out.json    also write the table as JSON
//
// For each lane: standing lap, flying lap (lap 3), lowest stability, peak ρ, deslots, edge seconds and edge
// charge of the flying lap. The best lane and its lap go to `track.par` (in memory) through fillPar.
// The shipped `ref` blocks and medal tables come from the AI's REF bot (SPEC §1), not from this tool; this is
// the physics regression oracle.

import { writeFileSync } from 'node:fs';
import {
  LAYOUT_LIST, getTrack, resolveSlot, makeStats, statsFromEffective, referenceRun, fillPar, estimateLap, SIM_VERSION,
} from '../src/core/index.js';

// Reference cars of 01 §2.2 (absolute values). Used when src/meta cannot be imported.
const FALLBACK = {
  'nib:L0': { accel: 24.0, vTop: 46.0, grip: 24.0, brake: 26.0, stabMax: 1.0, stabRec: 0.5, boostDur: 1.2 },
  'nib:L6': { accel: 34.2, vTop: 51.5, grip: 27.6, brake: 33.8, stabMax: 1.36, stabRec: 0.65, boostDur: 1.63 },
  'filament:L3': { accel: 35.0, vTop: 56.6, grip: 29.4, brake: 33.5, stabMax: 1.18, stabRec: 0.575, boostDur: 1.56 },
  'glint:L3': { accel: 43.0, vTop: 67.3, grip: 32.8, brake: 37.1, stabMax: 1.12, stabRec: 0.575, boostDur: 1.70 },
  'arclight:L3': { accel: 55.9, vTop: 72.2, grip: 40.2, brake: 44.8, stabMax: 1.06, stabRec: 0.575, boostDur: 1.63 },
  'nullpoint:L6': { accel: 61.8, vTop: 82.4, grip: 40.3, brake: 47.3, stabMax: 1.36, stabRec: 0.65, boostDur: 2.37 },
};
// Class of each slot (01 §11) and the class reference car (01 §2.2).
const SLOT_CLASS = { T1: 'C', T2: 'C', T3: 'C', T4: 'C', T5: 'B', T6: 'B', T7: 'B', T8: 'B', T9: 'A', T10: 'A', T11: 'S' };
const CLASS_CAR = { C: 'nib:L0', B: 'filament:L3', A: 'glint:L3', S: 'arclight:L3' };
// Target reference laps of 01 §11 (class reference car).
const TARGET = { T1: 18.7, T2: 22.9, T3: 28.0, T4: 20, T5: 28, T6: 25, T7: 30, T8: 33, T9: 27, T10: 36, T11: 36 };

async function carStats(key) {
  const [id, lv] = key.split(':L');
  try {
    const meta = await import('../src/meta/index.js');
    return statsFromEffective(meta.effectiveStatsFor(id, Number(lv), { gear: 0, magnet: 0 }));
  } catch (e) {
    if (!FALLBACK[key]) throw new Error(`no stats for ${key}`);
    return makeStats(FALLBACK[key]);
  }
}

function parseArgs(argv) {
  const a = { only: null, variants: false, rho: 0.96, features: true, json: null, cars: null };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--only') a.only = argv[++i];
    else if (k === '--variants') a.variants = true;
    else if (k === '--rho') a.rho = Number(argv[++i]);
    else if (k === '--no-features') a.features = false;
    else if (k === '--json') a.json = argv[++i];
    else if (k === '--cars') a.cars = argv[++i].split(',');
    else if (k === '--help' || k === '-h') a.help = true;
  }
  return a;
}

const f2 = (x) => (x > 0 ? x.toFixed(2) : '  -  ');

/**
 * Run the reference driver for one track variant and one car; print one line per lane.
 * @param {object} track compiled Track
 * @param {string} carKey e.g. "nib:L0"
 * @param {object} stats CarStats
 * @param {object} opts { rho, features }
 * @returns {object} referenceRun result
 */
export function report(track, carKey, stats, opts) {
  const run = referenceRun(track, stats, { rho: opts.rho, features: opts.features });
  for (const l of run.lanes) {
    const est = estimateLap(track, stats, l.lane, { rho: opts.rho, features: opts.features });
    console.log(
      `    ${carKey.padEnd(13)} lane ${l.lane}  standing ${f2(l.standing).padStart(6)}  flying ${f2(l.flying).padStart(6)}` +
      `  est ${est.toFixed(2).padStart(6)}  minStab ${l.minStab.toFixed(2)}  peakRho ${l.maxRho.toFixed(2)}` +
      `  deslots ${l.deslots}  edge ${l.edgeTime.toFixed(1)} s / ${l.edgeCu.toFixed(1)} cu` +
      (l.lane === run.bestLane ? '   <- best' : '') + (l.completed ? '' : '   NOT COMPLETED'));
  }
  return run;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log('usage: node tools/ref-run.mjs [--only <slot|id>] [--variants] [--rho 0.96] [--no-features] [--cars nib:L0,glint:L3] [--json file]');
    return;
  }
  const t0 = Date.now();
  const table = [];
  let jobs = [];
  if (args.only) {
    let r;
    try {
      r = resolveSlot(args.only);
    } catch (e) {
      const def = LAYOUT_LIST.find((d) => d.id === args.only);
      if (!def) throw new Error(`unknown layout "${args.only}"`);
      r = { slot: def.slot, trackId: def.id, reverse: false, mirror: false };
    }
    jobs.push(r);
  } else {
    for (const def of LAYOUT_LIST) jobs.push({ slot: def.slot, trackId: def.id, reverse: false, mirror: false });
  }
  if (args.variants) {
    const all = [];
    for (const j of jobs) {
      for (const v of [[false, false], [true, false], [false, true], [true, true]]) all.push({ ...j, reverse: v[0], mirror: v[1] });
    }
    jobs = all;
  }
  console.log(`Voltline reference laps — SIM_VERSION ${SIM_VERSION}, rho* ${args.rho}, features ${args.features ? 'on' : 'ignored'}`);
  for (const j of jobs) {
    const track = getTrack(j.trackId, { reverse: j.reverse, mirror: j.mirror });
    const cls = SLOT_CLASS[j.slot] || 'C';
    const keys = args.cars || Array.from(new Set(['nib:L0', CLASS_CAR[cls]]));
    console.log(`\n${j.slot}${j.reverse ? 'R' : ''}${j.mirror ? 'M' : ''}  ${track.key}  "${track.name}"  ${track.L.toFixed(1)} m, ${track.lanes} lanes, ` +
      `grip ${track.trackGrip}, class ${cls}, target lap ${TARGET[j.slot] || '?'} s (${CLASS_CAR[cls]})`);
    for (const key of keys) {
      const stats = await carStats(key);
      const run = report(track, key, stats, args);
      if (key === CLASS_CAR[cls]) fillPar(track, cls, run, true);
      else fillPar(track, key, run, false);
      const target = key === CLASS_CAR[cls] && TARGET[j.slot] ? TARGET[j.slot] : 0;
      table.push({
        slot: j.slot, key: track.key, car: key, bestLane: run.bestLane, bestLap: run.bestLap, lap: run.lap,
        standing: run.lanes.map((l) => l.standing), deslots: run.lanes.map((l) => l.deslots),
        target, off: target ? run.bestLap / target - 1 : 0,
      });
      if (target) console.log(`    -> best lane ${run.bestLane}, ${run.bestLap.toFixed(2)} s vs target ${target} s (${((run.bestLap / target - 1) * 100).toFixed(1)} %)`);
    }
  }
  console.log(`\n${table.length} runs in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (args.json) {
    writeFileSync(args.json, JSON.stringify({ simVersion: SIM_VERSION, rho: args.rho, features: args.features, runs: table }, null, 1));
    console.log(`wrote ${args.json}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
