// Voltline — career difficulty checks of review r2 (R2-META-02 / 03, docs/status/review-meta.md).
//
//   node tools/balance-checks.mjs [--seeds 32] [--duel-seeds 48] [--jobs 2] [--json f]   (or tools/balance.mjs --checks)
//
// 1. Data rules (instant): an event whose AI is at level 6 keeps its lead skill at or below the league's typical
//    skill (the level-6 rule), and no rival duel runs at level 6. Both make sure the garage can answer every event:
//    a maxed car is then at least as fast as the AI and the driving decides.
// 2. Maxed car: the main car of the event's class at level 6, driven at (typical skill − 0.05), wins at least
//    MAXED_MIN_WIN of every racing event (RACE / ELIM / DUEL). The R2 wall: Sable 0 / 16 at skill 0.65–0.75.
// 3. Duel floor (FIX(final-meta) R2-META-02): the maxed main car at (typical skill − DUEL_FLOOR_GAP), the skill a
//    struggling player brings to the duel (the weak career: 0.65–0.70 at Roxy, 0.74–0.80 at Sable), wins at least
//    DUEL_FLOOR_WIN of every duel, so no rival is a wall the garage cannot answer. The r2 Sable: 0–3 % at 0.74–0.75.
// 4. Duels with the car maxed (information, FIX(final-meta)): win rates of the six duels at DUEL_SKILLS with the main
//    car maxed, noting a rival that is harder than every rival after it by more than DUEL_RISE_TOLERANCE (the
//    verifier's view of R2-META-02: the r2 Sable was 2 % / 32 % at 0.75 / 0.80 against Freya's 19 % / 58 %).
//    It does not fail the run: Jun and Cas are easy with a maxed car because the typical player meets them far
//    below the maximum (the designed over-level route, 02 §6.4), so "never easier later" cannot hold there.
//    The r2 gate "duels in order in the funded garage" (`duelOrderCheck`, `--funded-order`) is information too:
//    the career pays for a maxed Skitter during league 3, so it held only while Sable walled every maxed Skitter
//    below skill 0.78 (DECISIONS 2026-12-14 final-meta).
// Exit code 1 when a gate (1–3) fails.

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { availableParallelism } from 'node:os';
import { runJobs, closePool, raceSeed, typicalSkill, MAIN_CAR, SOLO } from './balance.mjs';
import { eventConfig } from '../src/meta/career.js';
import { EVENTS } from '../src/meta/data/career.js';
import { MAX_LEVEL } from '../src/meta/data/upgrades.js';

/** Least win rate of a maxed car at (typical skill − MAXED_SKILL_GAP) in every racing event. */
export const MAXED_MIN_WIN = 0.15;
/** How far below the league's typical skill the maxed-car check drives. */
export const MAXED_SKILL_GAP = 0.05;
/** Skills of the duel checks. FIX(final-meta): 0.70 added (the struggling player's skill in leagues 2–4). */
export const DUEL_SKILLS = Object.freeze([0.7, 0.75, 0.8, 0.85]);
/** Largest allowed gap between a rival and the easiest-to-hardest rivals after it (wall check) at a fixed skill. */
export const DUEL_RISE_TOLERANCE = 0.1;
/** How far below the league's typical skill the duel floor drives (the weak career: 0.65–0.70 at Roxy, 0.74–0.76 at Sable). */
export const DUEL_FLOOR_GAP = 0.1;
/** Least win rate of a maxed main car at (typical skill − DUEL_FLOOR_GAP) in every duel. */
export const DUEL_FLOOR_WIN = 0.1;

/**
 * The highest lead skill the level-6 rule allows an event (FIX(review-meta) R2-META-02): the league's typical skill
 * when the event's AI drives at level 6, otherwise no cap.
 * @param {string} eventId
 * @returns {number|null}
 */
export function levelSixSkillCap(eventId) {
  const ev = eventConfig(eventId);
  if (ev.ai.skill === null || ev.ai.level < MAX_LEVEL) return null;
  return typicalSkill(ev.league);
}

/**
 * Data-rule problems (strings; empty = fine): level-6 events above the league's typical skill, rivals at level 6.
 * @returns {string[]}
 */
export function dataRuleProblems() {
  const out = [];
  for (const e of EVENTS) {
    const ev = eventConfig(e.id);
    const cap = levelSixSkillCap(e.id);
    if (cap !== null && ev.ai.skill > cap + 1e-9) out.push(`${e.id}: AI level 6 at skill ${ev.ai.skill} > league ${ev.league} typical ${cap}`);
    if (ev.isRival && ev.ai.level >= MAX_LEVEL) out.push(`${e.id}: the rival drives a maxed car (level ${ev.ai.level})`);
  }
  return out;
}

/** Racing events (field of two or more). */
export function racingEventIds() {
  return EVENTS.filter((e) => !SOLO[e.mode]).map((e) => e.id);
}

/**
 * Maxed-car check: win rate of the class's main car at level 6, driven at typical − MAXED_SKILL_GAP.
 * @param {{ seeds?: number, jobs?: number, ids?: string[] }} [o] seeds default 32
 * @returns {Promise<Array<{ id: string, skill: number, win: number, ok: boolean }>>}
 */
export async function maxedCarCheck(o = {}) {
  const seeds = o.seeds || 32;
  const ids = o.ids || racingEventIds();
  const jobs = [];
  for (const id of ids) {
    const ev = eventConfig(id);
    const skill = Math.round((typicalSkill(ev.league) - MAXED_SKILL_GAP) * 1000) / 1000;
    for (let k = 1; k <= seeds; k++) {
      jobs.push({ id, profile: 'maxed', skill, seed: raceSeed(id, k), garage: { carId: MAIN_CAR[ev.classId], levels: MAX_LEVEL } });
    }
  }
  const runs = await runJobs(jobs, { jobs: o.jobs || 2, keepPool: true });
  return ids.map((id) => {
    const rs = runs.filter((r) => r.id === id && r.done);
    const win = rs.filter((r) => r.position === 1).length / Math.max(1, rs.length);
    return { id, skill: rs.length ? rs[0].skill : null, win, ok: win >= MAXED_MIN_WIN - 1e-9 };
  });
}

/**
 * Duel-order check (r2; informational since final-meta, `--funded-order`): win rates of the six duels at each fixed
 * skill in the funded garage, with every rise of more than DUEL_RISE_TOLERANCE from one rival to the next.
 * @param {{ seeds?: number, jobs?: number, skills?: number[] }} [o] seeds default 48
 * @returns {Promise<Array<{ skill: number, wins: Object<string, number>, rises: string[] }>>}
 */
export async function duelOrderCheck(o = {}) {
  const seeds = o.seeds || 48;
  const skills = o.skills || DUEL_SKILLS;
  const duels = EVENTS.filter((e) => e.isRival).map((e) => e.id);
  const jobs = [];
  for (const skill of skills) {
    for (const id of duels) for (let k = 1; k <= seeds; k++) jobs.push({ id, profile: `s${skill}`, skill, seed: raceSeed(id, k), garage: 'funded' });
  }
  const runs = await runJobs(jobs, { jobs: o.jobs || 2, keepPool: true });
  return skills.map((skill) => {
    const wins = {};
    for (const id of duels) {
      const rs = runs.filter((r) => r.id === id && r.profile === `s${skill}` && r.done);
      wins[id] = rs.filter((r) => r.position === 1).length / Math.max(1, rs.length);
    }
    const rises = [];
    for (let i = 1; i < duels.length; i++) {
      const up = wins[duels[i]] - wins[duels[i - 1]];
      if (up > DUEL_RISE_TOLERANCE + 1e-9) rises.push(`${duels[i - 1]} → ${duels[i]} +${Math.round(100 * up)} points`);
    }
    return { skill, wins, rises };
  });
}

/** The six rival duels in order. */
function duelIds() {
  return EVENTS.filter((e) => e.isRival).map((e) => e.id);
}

/** The maxed main car of an event's class (garage object for tools/balance.mjs). */
function maxedGarage(id) {
  return { carId: MAIN_CAR[eventConfig(id).classId], levels: MAX_LEVEL };
}

/**
 * FIX(final-meta) R2-META-02 (information): win rates of the six duels at each fixed skill with the main car maxed,
 * listing every rival whose rate is below the lowest rate of the rivals after it by more than DUEL_RISE_TOLERANCE.
 * @param {{ seeds?: number, jobs?: number, skills?: number[] }} [o] seeds default 48
 * @returns {Promise<Array<{ skill: number, wins: Object<string, number>, walls: string[] }>>}
 */
export async function duelWallCheck(o = {}) {
  const seeds = o.seeds || 48;
  const skills = o.skills || DUEL_SKILLS;
  const duels = duelIds();
  const jobs = [];
  for (const skill of skills) {
    for (const id of duels) {
      for (let k = 1; k <= seeds; k++) jobs.push({ id, profile: `m${skill}`, skill, seed: raceSeed(id, k), garage: maxedGarage(id) });
    }
  }
  const runs = await runJobs(jobs, { jobs: o.jobs || 2, keepPool: true });
  return skills.map((skill) => {
    const wins = {};
    for (const id of duels) {
      const rs = runs.filter((r) => r.id === id && r.profile === `m${skill}` && r.done);
      wins[id] = rs.filter((r) => r.position === 1).length / Math.max(1, rs.length);
    }
    const walls = [];
    for (let i = 0; i < duels.length - 1; i++) {
      const later = Math.min(...duels.slice(i + 1).map((id) => wins[id]));
      const gap = later - wins[duels[i]];
      if (gap > DUEL_RISE_TOLERANCE + 1e-9) walls.push(`${duels[i]} ${Math.round(100 * wins[duels[i]])} % < every later rival (≥ ${Math.round(100 * later)} %)`);
    }
    return { skill, wins, walls };
  });
}

/**
 * FIX(final-meta) R2-META-02 duel floor: the maxed main car at (typical − DUEL_FLOOR_GAP) wins ≥ DUEL_FLOOR_WIN of
 * every duel, so a struggling player who maxes the car has a way past every rival.
 * @param {{ seeds?: number, jobs?: number }} [o] seeds default 48
 * @returns {Promise<Array<{ id: string, skill: number, win: number, ok: boolean }>>}
 */
export async function duelFloorCheck(o = {}) {
  const seeds = o.seeds || 48;
  const duels = duelIds();
  const jobs = [];
  for (const id of duels) {
    const skill = Math.round((typicalSkill(eventConfig(id).league) - DUEL_FLOOR_GAP) * 1000) / 1000;
    for (let k = 1; k <= seeds; k++) jobs.push({ id, profile: 'floor', skill, seed: raceSeed(id, k), garage: maxedGarage(id) });
  }
  const runs = await runJobs(jobs, { jobs: o.jobs || 2, keepPool: true });
  return duels.map((id) => {
    const rs = runs.filter((r) => r.id === id && r.profile === 'floor' && r.done);
    const win = rs.filter((r) => r.position === 1).length / Math.max(1, rs.length);
    return { id, skill: rs.length ? rs[0].skill : null, win, ok: win >= DUEL_FLOOR_WIN - 1e-9 };
  });
}

/**
 * CLI entry (also `node tools/balance.mjs --checks`).
 * @param {string[]} argv
 * @returns {Promise<boolean>} true when every check passes
 */
export async function main(argv = process.argv.slice(2)) {
  const val = (name, def) => { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def; };
  const seeds = Number(val('--seeds', 32));
  const duelSeeds = Number(val('--duel-seeds', 48));
  const jobs = Number(val('--jobs', Math.min(2, availableParallelism())));
  const pct = (x) => `${Math.round(100 * x)} %`;
  let ok = true;
  const rules = dataRuleProblems();
  console.log(`data rules: ${rules.length ? rules.join('; ') : 'level-6 events at or below the typical skill, no rival at level 6'}`);
  if (rules.length) ok = false;
  const t0 = Date.now();
  let maxed;
  let walls;
  let floor;
  let duels = [];
  try {
    maxed = await maxedCarCheck({ seeds, jobs });
    walls = await duelWallCheck({ seeds: duelSeeds, jobs });
    floor = await duelFloorCheck({ seeds: duelSeeds, jobs });
    if (argv.includes('--funded-order')) duels = await duelOrderCheck({ seeds: duelSeeds, jobs, skills: [0.75, 0.8, 0.85] });
  } finally {
    closePool();
  }
  const bad = maxed.filter((r) => !r.ok);
  console.log(`maxed car at typical − ${MAXED_SKILL_GAP} (${seeds} seeds), win ≥ ${pct(MAXED_MIN_WIN)}: ${bad.length ? `FAIL ${bad.map((r) => `${r.id} ${pct(r.win)}`).join(', ')}` : 'all pass'}`);
  console.log(`  ${maxed.map((r) => `${r.id} ${pct(r.win)}`).join(' · ')}`);
  if (bad.length) ok = false;
  const lowFloor = floor.filter((r) => !r.ok);
  console.log(`duel floor, maxed main car at typical − ${DUEL_FLOOR_GAP} (${duelSeeds} seeds), win ≥ ${pct(DUEL_FLOOR_WIN)}: ${lowFloor.length ? `FAIL ${lowFloor.map((r) => `${r.id} ${pct(r.win)}`).join(', ')}` : 'all pass'}`);
  console.log(`  ${floor.map((r) => `${r.id} ${pct(r.win)} at ${r.skill}`).join(' · ')}`);
  if (lowFloor.length) ok = false;
  for (const d of walls) {
    console.log(`(info) duels at skill ${d.skill} (maxed main car, ${duelSeeds} seeds): ${Object.entries(d.wins).map(([id, w]) => `${id} ${pct(w)}`).join(' · ')}${d.walls.length ? `  harder than every later rival: ${d.walls.join(', ')}` : ''}`);
  }
  for (const d of duels) {
    console.log(`(info) duels at skill ${d.skill} (funded garage, ${duelSeeds} seeds): ${Object.entries(d.wins).map(([id, w]) => `${id} ${pct(w)}`).join(' · ')}${d.rises.length ? `  rises: ${d.rises.join(', ')}` : ''}`);
  }
  console.log(`${ok ? 'CHECKS OK' : 'CHECKS FAILED'} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const json = val('--json', null);
  if (json) writeFileSync(json, JSON.stringify({ rules, maxed, walls, floor, duels, seeds, duelSeeds }, null, 1));
  if (!ok) process.exitCode = 1;
  return ok;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
