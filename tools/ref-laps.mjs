// Voltline — REF-bot results for the meta game (02-progression.md §1.3, 03-competitive.md §4.1): the `ref`
// block of every career event and the REF flying laps per (track slot, variant, class) at upgrade levels 0, 3
// and 6, from which the Time Attack medal times follow. Written as a JS module to
// src/meta/data/ref.generated.js, which src/meta/data/ref.js prefers over its built-in estimates.
//
//   node tools/ref-laps.mjs                    everything (54 events, 22 slot keys × 4 classes × 3 levels), write
//   node tools/ref-laps.mjs --dry              the same, print only
//   node tools/ref-laps.mjs --check            compare the shipped file with a fresh run; exit 1 on drift > 1.5 %
//   node tools/ref-laps.mjs --only T3,T10R     only these slot keys (prints; writes only with --out)
//   node tools/ref-laps.mjs --event L1E5       one event's ref block (prints)
//   node tools/ref-laps.mjs --out /tmp/ref.js  write somewhere else        --json  machine-readable output
//
// What is run (the REF bot = the AI at skill 1.00, no noise, no mistakes, class reference car, neutral tuning):
//   laps    Time Attack session, out-lap + 4 timed laps, boosting by its rule with the cell it is given each
//           lap; PLk = best timed lap at uniform level k, rounded to 0.001 s (03 §4.1 steps 1–2)
//   events  RACE / ELIM / DUEL: the event's lap count from a standing start → parTime, parLap, edgeTime
//           TA: out-lap + the event's timed laps → parTime (timed laps), parLap, edgeTime
//           EDGE: the Edge Run REF (ρ* 1.06) for the event's duration → parLap, edgeTime; edgeScore is the
//                 median of EDGE_REF_RUNS runs of the REF driver with its noise and mistake model on (see
//                 `edgeRefScore`; FIX(review-meta) R1-META-04)
//           RUSH: the REF against the event's traffic for the event's duration → rushCount
// The run is deterministic: the same sources give the same file (apart from `generatedAt`).

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { getTrack, resolveSlot, statsFromEffective, SIM_VERSION } from '../src/core/index.js';
import { refRun, refLap } from '../src/core/ai/index.js';
import { edgeRefScore as sharedEdgeRefScore, EDGE_REF_RULES } from '../src/app/edgeRef.js';
import { hash32 } from '../src/core/prng.js';
import { effectiveStatsFor } from '../src/meta/stats.js';
import { EVENTS, SLOTS } from '../src/meta/data/career.js';
import { CLASSES, CLASS_IDS } from '../src/meta/data/cars.js';
import { buildRefTables, medalTimesFromLaps } from '../src/meta/data/ref.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Where the generated module lives. */
export const REF_FILE = resolve(HERE, '../src/meta/data/ref.generated.js');
/** Upgrade levels the medal tables need (03 §4.1). */
export const REF_LEVELS = Object.freeze([0, 3, 6]);
/** Largest accepted difference between a shipped value and a fresh run (02 §1.3). */
export const REF_DRIFT = 0.015;
/** Runs behind an Edge Run event's `edgeScore` (odd: the median is one run). */
export const EDGE_REF_RUNS = 41;

function trackFor(slotKey) {
  const r = resolveSlot(slotKey);
  return getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror });
}

function refStats(classId, level) {
  return statsFromEffective(effectiveStatsFor(CLASSES[classId].refCar, level));
}

/**
 * REF flying laps of one (slot key, class) pair at levels 0, 3 and 6.
 * @param {string} slotKey 'T1' … 'T11', optionally with R / M
 * @param {string} classId 'C' | 'B' | 'A' | 'S'
 * @returns {{ PL0: number, PL3: number, PL6: number, deslots: number }}
 */
export function lapsFor(slotKey, classId) {
  const track = trackFor(slotKey);
  const out = { deslots: 0 };
  for (const level of REF_LEVELS) {
    const r = refLap(track, refStats(classId, level), { laps: 4 });
    out[`PL${level}`] = r.lap;
    out.deslots += r.deslots;
  }
  return out;
}

/**
 * The Edge Run reference score of an event (FIX(review-meta) R1-META-04): the median score of EDGE_REF_RUNS runs
 * of the REF driver (skill 1.00, the Edge Run ρ* 1.06, neutral persona, class reference car at the event's level)
 * with its noise and mistake model ON, under the career race rules, one fixed seed per run. The mistake-free REF
 * never breaks its ×5 chain, so tiers taken as fractions of it made every slip a lost star: at skill 0.9 the scores of
 * one event spread from 0.4 to 1.0 of it and even the pass star was a coin flip. The median of a REF who makes
 * human mistakes is what a REF-level player usually scores; the tier factors (02 §1.3) apply to that.
 * @param {object} event a row of EVENTS (an EDGE event)
 * @param {object} stats the class reference car's stats at the event's level
 * @returns {{ score: number, scores: number[], deslots: number }} score: the median, not rounded
 */
export function edgeRefScore(event, stats) {
  // R2-APP-03: one implementation with the Daily Challenge's Edge Run (src/app/edgeRef.js); same seeds and rules as before
  return sharedEdgeRefScore({
    track: trackFor(event.slotKey), duration: event.durationS, stats, runs: EDGE_REF_RUNS,
    seedOf: (k) => hash32(`edgeref:${event.id}:${k}`), rules: EDGE_REF_RULES,
  });
}

/**
 * The `ref` block of one career event (02 §1.3).
 * @param {object} event a row of EVENTS (src/meta/data/career.js)
 * @returns {{ level: number, parTime: number, parLap: number, edgeTime: number, edgeScore: number|null,
 *   rushCount: number|null, deslots: number }}
 */
export function refForEvent(event) {
  const level = event.ai.level;
  const stats = refStats(event.classId, level);
  const r = refRun({
    mode: event.mode, track: trackFor(event.slotKey), laps: event.laps || undefined,
    duration: event.durationS || undefined, stats, trafficStats: stats,
  });
  const edge = event.mode === 'EDGE' ? edgeRefScore(event, stats) : null;
  return {
    level,
    parTime: Math.round(r.parTime * 100) / 100,
    parLap: r.parLap,
    edgeTime: Math.round(r.edgeTime * 10) / 10,
    edgeScore: edge ? Math.round(edge.score / 10) * 10 : null,
    rushCount: r.rushCount,
    deslots: r.deslots,
  };
}

/** Every slot key the meta game asks for: each slot forward and reversed. */
export function allSlotKeys() {
  const keys = [];
  for (const s of SLOTS) keys.push(s.slot, `${s.slot}R`);
  return keys;
}

/**
 * Run the REF bot for a set of slot keys and events.
 * @param {{ slotKeys?: string[], events?: object[], log?: (line: string) => void }} [opts] defaults: everything
 * @returns {{ generated: object, deslots: number, medalProblems: string[] }} `generated` has the shape of
 *   REF_GENERATED (see src/meta/data/ref.generated.js)
 */
export function generate(opts = {}) {
  const slotKeys = opts.slotKeys || allSlotKeys();
  const events = opts.events || EVENTS;
  const log = opts.log || (() => {});
  const laps = {};
  const evs = {};
  const medalProblems = [];
  let deslots = 0;
  for (const slotKey of slotKeys) {
    let line = `${slotKey.padEnd(5)}`;
    for (const classId of CLASS_IDS) {
      const l = lapsFor(slotKey, classId);
      deslots += l.deslots;
      laps[`${slotKey}:${classId}`] = { PL0: l.PL0, PL3: l.PL3, PL6: l.PL6 };
      const m = medalTimesFromLaps(l);
      const ok = m.bronze > m.silver && m.silver >= 1.005 * m.gold && m.gold >= 1.005 * m.volt;
      if (!ok) medalProblems.push(`${slotKey}:${classId} bronze ${m.bronze} silver ${m.silver} gold ${m.gold} volt ${m.volt}`);
      line += `  ${classId} ${l.PL0.toFixed(2)} / ${l.PL3.toFixed(2)} / ${l.PL6.toFixed(2)}${l.deslots ? ' DESLOT' : ''}${ok ? '' : ' MEDALS?'}`;
    }
    log(line);
  }
  for (const e of events) {
    const r = refForEvent(e);
    deslots += r.deslots;
    evs[e.id] = { level: r.level, parTime: r.parTime, parLap: r.parLap, edgeTime: r.edgeTime, edgeScore: r.edgeScore, rushCount: r.rushCount };
    log(`${e.id.padEnd(5)} ${e.mode.padEnd(4)} ${e.slotKey.padEnd(4)} ${e.classId} L${r.level}  par ${String(r.parTime).padStart(7)}  lap ${String(r.parLap).padStart(7)}  edge ${String(r.edgeTime).padStart(5)} s` +
      `${r.edgeScore === null ? '' : `  edgeScore ${r.edgeScore}`}${r.rushCount === null ? '' : `  rushCount ${r.rushCount}`}${r.deslots ? '  DESLOT' : ''}`);
  }
  return { generated: { simVersion: SIM_VERSION, generatedAt: new Date().toISOString(), events: evs, laps }, deslots, medalProblems };
}

/**
 * The text of src/meta/data/ref.generated.js for a generated object.
 * @param {object} generated from `generate`
 * @returns {string}
 */
export function moduleText(generated) {
  const lines = [];
  lines.push('// GENERATED by tools/ref-laps.mjs from the real sim. Do not edit by hand: re-run the tool.');
  lines.push('// The REF bot (the AI at skill 1.00, 03-competitive.md §1.6.3) in the class reference car, neutral tuning.');
  lines.push('// src/meta/data/ref.js prefers these values over its built-in estimates, entry by entry; a missing or');
  lines.push('// invalid entry falls back to the estimate. Do not delete the file: ref.js imports it statically.');
  lines.push('//');
  lines.push('//   events  one block per career event id (02-progression.md §1.3), REF at the event\'s level:');
  lines.push('//           parTime (s, standing start; duration for EDGE / RUSH), parLap (s), edgeTime (s in 0.85 ≤ ρ ≤ 1.15),');
  lines.push('//           edgeScore (EDGE events), rushCount (RUSH events)');
  lines.push('//   laps    REF flying laps per "<slotKey>:<class>" at uniform levels 0, 3 and 6 (Time Attack session,');
  lines.push('//           best of 4 timed laps); slotKey = T1..T11, reverse variants T1R..T11R');
  lines.push('');
  lines.push('export const REF_GENERATED = {');
  lines.push(`  simVersion: ${generated.simVersion},`);
  lines.push(`  generatedAt: '${generated.generatedAt}',`);
  lines.push('  events: {');
  for (const id of Object.keys(generated.events)) {
    const e = generated.events[id];
    lines.push(`    ${id}: { level: ${e.level}, parTime: ${e.parTime}, parLap: ${e.parLap}, edgeTime: ${e.edgeTime}, edgeScore: ${e.edgeScore}, rushCount: ${e.rushCount} },`);
  }
  lines.push('  },');
  lines.push('  laps: {');
  for (const key of Object.keys(generated.laps)) {
    const l = generated.laps[key];
    lines.push(`    '${key}': { PL0: ${l.PL0}, PL3: ${l.PL3}, PL6: ${l.PL6} },`);
  }
  lines.push('  },');
  lines.push('};');
  lines.push('');
  return lines.join('\n');
}

/**
 * Compare a shipped REF_GENERATED object with fresh values.
 * @param {object} shipped the object exported by ref.generated.js
 * @param {object} fresh from `generate` (may cover a subset)
 * @returns {{ checked: number, worst: number, drifts: string[] }} drifts: entries off by more than REF_DRIFT
 */
export function compare(shipped, fresh) {
  const drifts = [];
  let worst = 0;
  let checked = 0;
  const cmp = (label, a, b) => {
    if (b === null || b === undefined) return;
    checked++;
    if (!(a > 0)) {
      drifts.push(`${label}: missing in the shipped file (fresh ${b})`);
      return;
    }
    const d = Math.abs(a / b - 1);
    if (d > worst) worst = d;
    if (d > REF_DRIFT) drifts.push(`${label}: shipped ${a}, fresh ${b} (${(d * 100).toFixed(2)} %)`);
  };
  const se = (shipped && shipped.events) || {};
  const sl = (shipped && shipped.laps) || {};
  for (const id of Object.keys(fresh.events)) {
    const f = fresh.events[id];
    const s = se[id] || {};
    for (const k of ['parTime', 'parLap', 'edgeScore', 'rushCount']) cmp(`events.${id}.${k}`, s[k], f[k]);
  }
  for (const key of Object.keys(fresh.laps)) {
    const f = fresh.laps[key];
    const s = sl[key] || {};
    for (const k of ['PL0', 'PL3', 'PL6']) cmp(`laps.${key}.${k}`, s[k], f[k]);
  }
  return { checked, worst, drifts };
}

function arg(argv, name, def) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
}

async function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const log = json ? () => {} : (l) => console.log(l);
  const only = arg(argv, '--only', null);
  const eventId = arg(argv, '--event', null);
  const out = arg(argv, '--out', null);
  const subset = !!(only || eventId);
  const opts = { log };
  if (only) {
    opts.slotKeys = only.split(',');
    opts.events = EVENTS.filter((e) => opts.slotKeys.indexOf(e.slotKey) >= 0);
  }
  if (eventId) {
    const ids = eventId.split(',');
    opts.events = EVENTS.filter((e) => ids.indexOf(e.id) >= 0);
    if (opts.events.length !== ids.length) throw new Error(`unknown event in "${eventId}"`);
    if (!only) opts.slotKeys = [];
  }
  log(`Voltline ref-laps — SIM_VERSION ${SIM_VERSION}; REF flying laps PL0 / PL3 / PL6 per class, then the event ref blocks`);
  const t0 = Date.now();
  const res = generate(opts);
  const tables = buildRefTables(res.generated);
  const problems = subset ? [] : tables.problems;
  log(`${Object.keys(res.generated.laps).length} lap entries, ${Object.keys(res.generated.events).length} events in ${((Date.now() - t0) / 1000).toFixed(1)} s; REF deslots ${res.deslots}; ` +
    `medal tables not well separated: ${res.medalProblems.length}; loader problems: ${problems.length}`);
  for (const p of res.medalProblems) log(`  medals: ${p}`);
  for (const p of problems) log(`  loader: ${p}`);

  if (argv.includes('--check')) {
    if (!existsSync(REF_FILE)) throw new Error(`${REF_FILE} does not exist`);
    const mod = await import(`${pathToFileURL(REF_FILE).href}?t=${Date.now()}`);
    const shipped = mod.REF_GENERATED;
    if (!shipped) {
      console.log('the shipped file is the stub (REF_GENERATED = null): nothing to check; run the tool without --check');
      process.exitCode = 1;
      return;
    }
    const c = compare(shipped, res.generated);
    console.log(`checked ${c.checked} values against ${REF_FILE}: worst drift ${(c.worst * 100).toFixed(2)} %, over ${(REF_DRIFT * 100).toFixed(1)} %: ${c.drifts.length}`);
    for (const d of c.drifts) console.log(`  ${d}`);
    if (c.drifts.length > 0 || shipped.simVersion !== SIM_VERSION) process.exitCode = 1;
    return;
  }
  if (json) console.log(JSON.stringify(res.generated, null, 1));
  if (res.deslots > 0) {
    console.error('the REF bot deslotted: the values are not written (fix the bot or the track first)');
    process.exitCode = 1;
    return;
  }
  const target = out ? resolve(out) : (subset || argv.includes('--dry') ? null : REF_FILE);
  if (!target) return;
  if (target === REF_FILE && existsSync(REF_FILE)) {
    // Keep the timestamp when nothing changed, so that a re-run leaves the file byte-identical.
    const old = readFileSync(REF_FILE, 'utf8');
    const m = /generatedAt: '([^']+)'/.exec(old);
    if (m && moduleText({ ...res.generated, generatedAt: m[1] }) === old) {
      log(`${REF_FILE} is up to date`);
      return;
    }
  }
  writeFileSync(target, moduleText(res.generated));
  log(`wrote ${target}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
