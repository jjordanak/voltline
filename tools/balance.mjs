// Voltline — career balance on the real simulation (02-progression.md §1.4, §2, §6; 03-competitive.md §1.14, §1.18, §3).
//
// Every career event is raced N times (different seeds) exactly as the app builds it (src/app/plans.js careerPlan:
// the event's field from buildField, pack assist, grid, rival car, Rush traffic, Time Attack medals), with a
// scripted "player": the AI driver with the neutral personality at a chosen skill, in the car and upgrade levels a
// player is expected to own at that point of the career (02 §6.4 pacing model, see `garagePlan`). The car is
// entered as `human:0`, so pack assist, the grid and the end-of-race rule treat it as the player.
//
//   node tools/balance.mjs                              all 54 events, profiles typical / strong / weak, 10 seeds
//   node tools/balance.mjs --events L1E2,L3B --seeds 20 some events          --league 4      one league
//   node tools/balance.mjs --profiles typical           --skill 0.82         one fixed skill instead of the profiles
//   node tools/balance.mjs --garage funded (default) | model | parity | over | ai | stock
//                                                       funded = what the economy pays for (see `garagePlan`),
//                                                       model = the same capped at parity, ai = the AI's car
//   node tools/balance.mjs --json f.json --jobs 2 --seed0 1                  machine-readable summary; worker count
//   node tools/balance.mjs --race L4E4 --skill 0.84 --seed 3                 one race, every car's line
//   node tools/balance.mjs --garages [--share 0.8]                           the expected garage at every event
//   node tools/balance.mjs --tune [--events …] [--target 0.6 --rival-target 0.4] [--seeds 12]
//                                                       AI lead skill (and level if needed) for a typical win rate
//   node tools/balance.mjs --compare before.json after.json --md out.md      before / after table
//   node tools/balance.mjs --economy --from f.json                           coins per minute, 02 §6.4 redone
//   node tools/balance.mjs --ranked [--skills 0.6,0.8,1.0 --races 40 --players 3]   ranked ladder on the sim
//   node tools/balance.mjs --checks [--seeds 32]       R2-META-02 checks (tools/balance-checks.mjs): level-6 rule,
//                                                       maxed car vs every racing event, no rival a wall, duel floor
//                                                       (FIX(final-meta))
//
// Profiles (targets and reasons in docs/status/balance.md):
//   typical  skill 0.75 in league 1 rising by 0.03 a league to 0.90 in league 6, funded garage
//   strong   skill 1.00 (REF pace), funded garage
//   weak     skill 0.60, funded garage
// FIX(review-meta) R1-META-01: the profiles race the garage the economy funds (parity + 1 cap), no longer the
// parity garage; the AI levels of the career follow it (docs/status/balance.md, DECISIONS r1 balance).
// FIX(review-meta) R2-META-03: "funded" spends the coins a simulated career really earns by each league
// (CAREER_INCOME, 1.55x the 02 model by league 4: the Skitter is maxed for all of league 4), not the model's.
//
// Edge Run: the player rides the edge on purpose (see `edgeRhoFor`), with the governor floor of the Edge variant;
// noise and mistakes stay on. Overtake Rush and Time Attack: the ordinary driver at the profile's skill.
// Stars that restrict the driving (boosts=0 / <=N, laneChanges<=N, avoidLane, laneShare) are also raced with
// that behaviour (`objectiveStrategy`, one extra run per seed); such a star counts if either run earns it.
// Reports, the tuning search and the ranked ladder live in tools/balance-report.mjs.

import { fork } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { availableParallelism } from 'node:os';
import { DT, createRace } from '../src/core/index.js';
import { hash32 } from '../src/core/prng.js';
import {
  buildField, driversForRace, paceFactor, NEUTRAL_PERSONA, EDGE_REF_RHO_STAR,
} from '../src/core/ai/index.js';
import { eventConfig } from '../src/meta/career.js';
import { EVENTS, EVENT_IDS } from '../src/meta/data/career.js';
import { effectiveStatsFor, ratingFor } from '../src/meta/stats.js';
import { evalStars } from '../src/meta/objectives.js';
import { medalForLap, lapWithin, tierForScore } from '../src/meta/data/ref.js';
import { UPGRADE_TRACKS, upgradeCost, MAX_LEVEL } from '../src/meta/data/upgrades.js';
import {
  PACING_MODEL, POSITION_PCT, DUEL_PCT, TIER_PCT, EDGE_RIDER_SHARE, HARD_CHARGER_PASSES, TUTORIAL_REWARD, purseCoins,
} from '../src/meta/data/economy.js';
import { CLASSES } from '../src/meta/data/cars.js';
import { textTable, economyByLeague, economyCheck, compareMarkdown, rankedLadder, tuneEvent } from './balance-report.mjs';

const SELF = fileURLToPath(import.meta.url);
/** A car counts as held up (a "train") only behind a car at least this much less skilled (0.8 % pace, 03 §1.6). */
const TRAIN_SKILL_GAP = 0.059;
/** Car id of the scripted player. */
export const PLAYER_ID = 'player';
/** Levels past 02 §6.4's parity the funded garage may reach (R1-META-01: what a player spending on the car they race
 * reaches with the model's income; it reproduces the Rec. PR margins of the r1 career run, +2 / +11 / +15 / +10 / +6
 * at rivals 1–5). */
export const FUNDED_OVER = 1;
/** Garage of the profiles unless a profile names its own. */
export const DEFAULT_GARAGE = 'funded';
/** Modes raced alone. */
export const SOLO = Object.freeze({ TA: true, EDGE: true, RUSH: true });

// ---------------------------------------------------------------------------------------------------------------
// Profiles

/** Skill of the typical player in a league (0.75 in league 1, +0.03 a league, 0.90 in league 6). */
export function typicalSkill(league) {
  return Math.round((0.75 + 0.03 * (league - 1)) * 1000) / 1000;
}

/** The three player profiles of the balance targets. `skill(league)` → skill. */
export const PROFILES = Object.freeze({
  typical: Object.freeze({ id: 'typical', label: 'typical', skill: typicalSkill }),
  strong: Object.freeze({ id: 'strong', label: 'strong (1.00)', skill: () => 1.0 }),
  weak: Object.freeze({ id: 'weak', label: 'weak (0.60)', skill: () => 0.6 }),
  /** The weak player who answers with the garage (02 §6.4's struggling player can afford one level past parity). */
  weakplus: Object.freeze({ id: 'weakplus', label: 'weak, over-levelled', skill: () => 0.6, garage: 'over' }),
});

// ---------------------------------------------------------------------------------------------------------------
// Expected garage (02 §6.4)

/** 02 §6.4 parity: one main car per class at the highest AI level the league throws at it. Index = league − 1. */
export const PARITY = Object.freeze([{ C: 2 }, { C: 5 }, { B: 3 }, { B: 5 }, { A: 4 }, { C: 6, B: 5, A: 5, S: 3 }]);
/** The car a player races in each class: the starter, then the prize cars of rivals 2, 4 and 5. */
export const MAIN_CAR = Object.freeze({ C: 'nib', B: 'skitter', A: 'glint', S: 'arclight' });
/** League from which the main car of a class is owned. */
const OWNED_FROM = { C: 1, B: 3, A: 5, S: 6 };

const zeroLevels = () => Object.fromEntries(UPGRADE_TRACKS.map((t) => [t, 0]));

/**
 * FIX(review-meta) R2-META-03: coins a simulated typical career has really earned (everything: purses, stars, rival
 * prizes, dailies, streak, missions, ranked, achievements, mastery) by the first event of each league, and by the
 * Champion's duel. Measured through the real session (r2 progression harness `career.mjs typical 30 60`: skill
 * 0.68 → 0.92, 30 min a day, dailies / ranked / Time Attack free play / missions) as coins earned at the last
 * purchase before each opener (a lower bound). Against 02 §6.4's model (150 / 6,400 / 14,769 / 26,392 / 44,013 /
 * 77,450) the career earns about the model in leagues 1–2 and 1.55× by league 4, where the model's garage (mean
 * 4.8–5.5) under-reads the maxed Skitter real players bring. `at[L − 1]` = earned at LxE1; `end` = at L6B.
 * A second typical career on the r2 data earned 730 / 8,180 / 13,780 / 34,380 / 54,190 / 70,970 / 137,350: the same
 * AI level at every event (aiLevelFor), the garage within 0.5 of a level (L3E1 2.8 vs 3.3, L4E1 5.8 vs 6.0).
 */
export const CAREER_INCOME = Object.freeze({ at: Object.freeze([150, 6530, 17360, 40590, 54680, 70620]), end: 134800 });

/**
 * The garage a player is expected to own before each career event, from 02 §6.4: coins arrive at the rate of the
 * pacing model's league totals (everything included: purses, stars, rivals, dailies, achievements; `share` scales
 * them), spread evenly over the league's nine events; all of it goes into upgrades of the main car of each class,
 * cheapest upgrade first (the rule of tests/meta/career.test.mjs), never more than `over` levels past the league's
 * parity level (02 §6.4), the class of the coming event first. Nothing can be bought before L1E1 is finished (the
 * garage unlocks there). `over: 0` is the parity garage ('model'); `over: FUNDED_OVER` is the funded garage the
 * profiles race (income runs 2–2.6× parity in leagues 2–5, so a player who spends on the car they race is past
 * parity, R1-META-01).
 * FIX(review-meta) R2-META-03: `income: 'career'` replaces the model's league totals with CAREER_INCOME, what a
 * simulated career really earns by each league; the funded garage uses it.
 * @param {{ share?: number, over?: number, income?: 'model'|'career' }} [opts] share of the income spent on the main
 *   cars (default 1); levels allowed past parity (default 0); income source (default 'model', 02 §6.4)
 * @returns {Object<string, { carId: string, levels: Object<string, number>, mean: number, pr: number,
 *   coins: number, spent: number }>} by event id
 */
export function garagePlan(opts = {}) {
  const share = typeof opts.share === 'number' ? opts.share : 1;
  const over = typeof opts.over === 'number' ? opts.over : 0;
  const career = opts.income === 'career';
  const totals = career
    ? CAREER_INCOME.at.map((x, i) => ((i < 5 ? CAREER_INCOME.at[i + 1] : CAREER_INCOME.end) - x) * share)
    : PACING_MODEL.expected.map((r) => r.total * share);
  const levels = Object.fromEntries(Object.values(MAIN_CAR).map((c) => [c, zeroLevels()]));
  const classOf = Object.fromEntries(Object.entries(MAIN_CAR).map(([k, c]) => [c, k]));
  let spent = 0;
  let before = career ? CAREER_INCOME.at[0] : TUTORIAL_REWARD;
  const out = {};
  for (let L = 1; L <= 6; L++) {
    const evs = EVENTS.filter((e) => e.league === L);
    evs.forEach((e, i) => {
      const earned = before + (totals[L - 1] * i) / evs.length;
      if (e.id !== 'L1E1') {
        const targets = PARITY[L - 1];
        const order = Object.keys(targets).filter((k) => OWNED_FROM[k] <= L)
          .sort((a, b) => (a === e.classId ? -1 : 0) - (b === e.classId ? -1 : 0));
        for (const cls of order) {
          const carId = MAIN_CAR[cls];
          const lv = levels[carId];
          for (;;) {
            let best = null;
            for (const t of UPGRADE_TRACKS) {
              if (lv[t] >= targets[cls] + over || lv[t] >= MAX_LEVEL) continue;
              const price = upgradeCost(t, lv[t] + 1, cls);
              if (price <= earned - spent && (!best || price < best.price)) best = { t, price };
            }
            if (!best) break;
            lv[best.t] += 1;
            spent += best.price;
          }
        }
      }
      const carId = MAIN_CAR[e.classId];
      const lv = { ...levels[carId] };
      const mean = UPGRADE_TRACKS.reduce((a, t) => a + lv[t], 0) / UPGRADE_TRACKS.length;
      out[e.id] = { carId, levels: lv, mean, pr: ratingFor(carId, lv), coins: Math.round(earned - spent), spent, cls: classOf[carId] };
    });
    before += totals[L - 1];
  }
  return out;
}

let PLAN_CACHE = null;
let FUNDED_CACHE = null;

/**
 * The player's car for an event under a garage mode.
 * @param {string} eventId
 * @param {'funded'|'model'|'parity'|'over'|'ai'|'stock'|{carId:string, levels:any}} [mode] default 'funded' (the
 *   plan with the parity + FUNDED_OVER cap); 'model' = the plan capped at parity; 'parity' / 'over' = uniform parity
 *   / parity + 1 levels
 * @returns {{ carId: string, levels: any, mean: number, pr: number }}
 */
export function garageFor(eventId, mode = DEFAULT_GARAGE) {
  const ev = eventConfig(eventId);
  if (mode && typeof mode === 'object') return { ...mode, pr: ratingFor(mode.carId, mode.levels) };
  if (mode === 'ai') {
    const carId = CLASSES[ev.classId].refCar;
    return { carId, levels: ev.ai.level, mean: ev.ai.level, pr: ratingFor(carId, ev.ai.level) };
  }
  if (mode === 'stock') return { carId: MAIN_CAR[ev.classId], levels: 0, mean: 0, pr: ratingFor(MAIN_CAR[ev.classId], 0) };
  if (mode === 'parity' || mode === 'over') {
    const base = PARITY[ev.league - 1][ev.classId];
    const lvl = eventId === 'L1E1' ? 0 : Math.min(MAX_LEVEL, base + (mode === 'over' ? 1 : 0));
    return { carId: MAIN_CAR[ev.classId], levels: lvl, mean: lvl, pr: ratingFor(MAIN_CAR[ev.classId], lvl) };
  }
  if (mode === 'funded') {
    if (!FUNDED_CACHE) FUNDED_CACHE = garagePlan({ over: FUNDED_OVER, income: 'career' });
    const plan = FUNDED_CACHE[eventId];
    if (!ev.isRival) return plan;
    // A rival duel comes last in its league, after the player has had the league's income (2–2.6× parity in
    // leagues 2–5, 1.55× in league 6): the duel car is at least parity + 1 everywhere. Only the Champion's S car
    // differs from the plan (S 3.2 → 4, PR 343 → 354, the r1 career run's 354).
    const over = garageFor(eventId, 'over');
    return over.pr > plan.pr ? { ...over, coins: plan.coins, spent: plan.spent, cls: plan.cls } : plan;
  }
  if (!PLAN_CACHE) PLAN_CACHE = garagePlan();
  return PLAN_CACHE[eventId];
}

/**
 * The AI level a career event should carry (racing events and Rush traffic): the funded garage's mean level,
 * rounded (R1-META-01). L1E1 and L1E2 stay 0 (the first races; meta tests lock L1E2's Rec. PR 200); Sable's
 * duel car races one level up (03 §2). FIX(review-meta) R2-META-02: no rival duel runs at the maximum level, so a
 * maxed car always out-levels the rival and the garage can answer every duel (02 §2.5 gives Sable Anvil L5). Time
 * Attack and Edge Run levels are the levels of their ref blocks and are not tied to the garage.
 * @param {string} eventId
 * @returns {number|null} null for TA / EDGE events
 */
export function aiLevelFor(eventId) {
  const ev = eventConfig(eventId);
  if (ev.mode === 'TA' || ev.mode === 'EDGE') return null;
  if (eventId === 'L1E1' || eventId === 'L1E2') return 0;
  const lvl = Math.round(garageFor(eventId, 'funded').mean);
  if (!ev.isRival) return lvl;
  // FIX(review-meta) R2-META-02: no rival drives a maxed car (Roxy was Ratchet 6 at 0.875, Sable Anvil 6 at 1.00).
  return Math.min(MAX_LEVEL - 1, eventId === 'L4B' ? lvl + 1 : lvl);
}


// ---------------------------------------------------------------------------------------------------------------
// One race

/**
 * RaceConfig + field of a career event, as src/app/plans.js careerPlan builds it, with the player's car given.
 * @param {object} ev eventConfig record
 * @param {{ carId: string, levels: any, tune?: { gear: number, magnet: number } }} garage
 * @param {number} seed
 * @param {{ packAssist?: boolean }} [o]
 * @returns {{ config: object, field: object[] }}
 */
export function careerConfig(ev, garage, seed, o = {}) {
  // FIX(final-meta) R2-META-02: a garage may carry the player's tuning ({ carId, levels, tune }), as a real player sets it.
  const player = { id: PLAYER_ID, driver: 'human:0', carId: garage.carId,
    stats: effectiveStatsFor(garage.carId, garage.levels, garage.tune || undefined) };
  const cars = [player];
  const config = {
    mode: ev.mode, track: { ...ev.track }, seed, laps: ev.laps || 0, duration: ev.durationS || 0, cars,
    rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 },
    meta: { context: `career:${ev.id}`, trackSlot: ev.trackSlot, classId: ev.classId },
  };
  let field = [];
  if (SOLO[ev.mode]) {
    player.gridSlot = 0;
    if (ev.mode === 'TA') config.medals = { ...ev.medals };
    if (ev.mode === 'RUSH') config.traffic = { stats: effectiveStatsFor(CLASSES[ev.classId].refCar, ev.ai.level || 0) };
  } else {
    const duel = ev.mode === 'DUEL';
    field = buildField({
      kind: 'career', eventId: ev.id, league: ev.league, classId: ev.classId, mode: ev.mode, fieldSize: ev.fieldSize,
      gridPos: ev.gridPos, ai: ev.ai, playerCarId: garage.carId, packAssist: o.packAssist !== false,
    });
    if (!duel) player.gridSlot = ev.gridPos - 1;
    if (ev.gridLane !== null && ev.gridLane !== undefined) player.lane = ev.gridLane;
    for (const f of field) {
      const car = {
        id: f.driverId, driver: `ai:${f.driverId}`, carId: f.carId, stats: effectiveStatsFor(f.carId, f.level || 0, f.tune || undefined),
        ai: { skill: f.skill, assist: f.assist || 0 },
      };
      if (!duel) car.gridSlot = f.gridSlot;
      cars.push(car);
    }
  }
  return { config, field };
}

/**
 * Behaviour a player adopts when going for a star that restricts how they drive (02 §2.3): no boost for
 * `boosts=0` / `boosts<=N`, a lane-change budget for `laneChanges<=N`, a forbidden lane for `avoidLane(i)`, a
 * home lane for `laneShare(i)>=x`. A real player reads the objective; the AI stand-in only does it when told.
 * @param {object} ev eventConfig record
 * @returns {{ noBoost: boolean, laneBudget: number|null, avoid: number|null, home: number|null, stars: boolean[] }|null}
 *   null when no star of the event restricts the driving; `stars[k]` = star k has such a clause; lanes 0-based
 */
export function objectiveStrategy(ev) {
  const out = { noBoost: false, laneBudget: null, avoid: null, home: null, stars: [false, false, false] };
  ev.stars.forEach((star, k) => {
    for (const c of star.all) {
      if (c.k === 'boosts' && (c.op === '==' || c.op === '<=')) { out.noBoost = true; out.stars[k] = true; }
      if (c.k === 'laneChanges' && c.op === '<=') { out.laneBudget = c.v; out.stars[k] = true; }
      if (c.k === 'avoidLane') { out.avoid = c.lane - 1; out.stars[k] = true; }
      if (c.k === 'laneShare') { out.home = c.lane - 1; out.stars[k] = true; }
    }
  });
  return out.stars.some(Boolean) ? out : null;
}

/**
 * Apply an objective strategy to the player's input of this tick (mutates `inp`).
 * @param {object} st from objectiveStrategy
 * @param {object} inp the player's CarInput
 * @param {object} car the player's snapshot car
 * @param {number} lanes lanes of the track
 * @param {{ starts: number, lastPull: number }} mem lane changes started so far, tick of the last home pull
 * @param {number} tick
 * @returns {void}
 */
function applyStrategy(st, inp, car, lanes, mem, tick) {
  if (st.noBoost) inp.boost = false;
  const lc = car.lc;
  if (inp.lane !== 0) {
    let target;
    if (lc.state === 'IDLE') target = car.lane + inp.lane;
    else if (lc.state === 'ARMED') target = inp.lane === lc.dir ? car.lane + 2 * inp.lane : null;
    else target = lc.to + inp.lane;
    const pending = (lc.state === 'ARMED' ? lc.count : 0) + (lc.state === 'CHANGING' || lc.state === 'ABORTING' ? 1 : 0);
    if (st.avoid !== null && target === st.avoid) inp.lane = 0;
    if (st.laneBudget !== null && target !== null && mem.starts + pending >= st.laneBudget) inp.lane = 0;
  }
  if (st.home !== null && inp.lane === 0 && lc.state === 'IDLE' && car.lane !== st.home && tick - mem.lastPull > 30 && car.mode === 'RACING') {
    inp.lane = car.lane < st.home ? 1 : -1;
    mem.lastPull = tick;
  }
  if (inp.lane !== 0 && (inp.lane + car.lane < 0 || inp.lane + car.lane >= lanes) && lc.state === 'IDLE') inp.lane = 0;
}

/**
 * Target ratio of a player riding the edge on purpose in Edge Run: the Edge Run REF's ρ* 1.06 (03 §1.6.3) times
 * the square root of the skill's pace factor (1.06 at skill 1.00, 1.041 at 0.75, 1.030 at 0.60). Precision is
 * the driver's own noise and mistakes at that skill. Why not the racing ρ*: the pace solve slows a low-skill
 * racer down through corner speed (0.89 at skill 0.75), but an Edge Run player aims at the sparks, not at a lap
 * time; at ρ* 0.92 the measured score is 2 % of the REF's, at 1.03 it is 55–90 % (tools/balance.mjs probe).
 * @param {number} skill
 * @returns {number}
 */
export function edgeRhoFor(skill) {
  return EDGE_REF_RHO_STAR * Math.sqrt(paceFactor(skill));
}

/**
 * The driver spec of the scripted player.
 * @param {object} ev eventConfig record
 * @param {object} race
 * @param {number} skill
 * @returns {object} createDriver spec fields
 */
function playerSpec(ev, race, skill, edgeRho) {
  const spec = { kind: 'ai', driverId: PLAYER_ID, skill, persona: NEUTRAL_PERSONA };
  if (ev.mode === 'EDGE') {
    spec.rho = typeof edgeRho === 'number' ? edgeRho : edgeRhoFor(skill);
    spec.variant = 'edge';
  }
  return spec;
}

/**
 * Race one career event once with the scripted player.
 * @param {string} eventId
 * @param {{ skill: number, seed?: number, garage?: any, packAssist?: boolean, keepRace?: boolean,
 *   ai?: { skill?: number, level?: number } }} o `ai` overrides the event's AI lead skill / level (tuning only;
 *   ref-based stars keep the shipped ref block)
 * @returns {object} run record (see the fields at the end of the function)
 */
export function simulate(eventId, o) {
  const base = eventConfig(eventId);
  if (!base) throw new Error(`unknown event ${eventId}`);
  const ev = o.ai ? { ...base, ai: { ...base.ai, ...o.ai } } : base;
  const garage = garageFor(eventId, o.garage || DEFAULT_GARAGE);
  const seed = o.seed === undefined ? 1 : o.seed;
  const { config, field } = careerConfig(ev, garage, seed, o);
  const race = createRace(config);
  const me = race.carIndex(PLAYER_ID);
  const strategy = o.strategy === 'objective' ? objectiveStrategy(ev) : null;
  const set = driversForRace(race, { human: () => playerSpec(ev, race, o.skill, o.edgeRho) });
  const mem = { starts: 0, lastPull: -1000 };
  const n = race.carIds.length;
  const R = race.internal;
  const skillOf = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const d = set.drivers[i];
    skillOf[i] = i === me ? o.skill : (d ? d.skill : 0);
  }
  // Racing metrics gathered on the way.
  let leaderChanges = 0;
  let playerClean = 0;
  let playerOvt = 0;
  let aiDeslots = 0;
  let bumps = 0;
  const lastDeslot = new Float64Array(n).fill(-1e9);
  const stuckAhead = new Int32Array(n).fill(-1);
  const stuckSince = new Float64Array(n);
  const stuckMax = new Float64Array(n);
  const maxTicks = Math.ceil(1500 / DT);
  let ticks = 0;
  while (race.state !== 'DONE' && ticks < maxTicks) {
    const snap = race.snapshot();
    const inputs = set.inputs(snap);
    if (strategy && inputs[me]) applyStrategy(strategy, inputs[me], snap.cars[me], race.track.lanes, mem, ticks);
    race.step(inputs);
    ticks++;
    const events = race.drainEvents();
    for (let k = 0; k < events.length; k++) {
      const e = events[k];
      if (e.type === 'laneStart' && e.ci === me) mem.starts++;
      if (e.type === 'overtake') {
        const by = race.carIndex(e.by);
        const of = race.carIndex(e.of);
        if (by === me && of >= 0 && !R.cars[of].traffic) {
          playerOvt++;
          const v = R.cars[of];
          if (v.mode === 'RACING' && e.time - lastDeslot[of] > 4) playerClean++;
        }
      } else if (e.type === 'position') {
        if (e.to === 1 && e.time > 5) leaderChanges++;
      } else if (e.type === 'deslot') {
        lastDeslot[e.ci] = e.time;
        if (e.ci !== me && !R.cars[e.ci].traffic) aiDeslots++;
      } else if (e.type === 'bump' && e.kind === 'bump') {
        bumps++;
      }
    }
    // Trains: how long a clearly faster car (TRAIN_SKILL_GAP) sits within 1 s behind the same slower car (10 Hz).
    if (ticks % 12 === 0 && !SOLO[ev.mode]) {
      const s2 = race.snapshot();
      const t = s2.time;
      for (let i = 0; i < n; i++) {
        const c = s2.cars[i];
        if (c.mode !== 'RACING' || c.pos <= 1) { stuckAhead[i] = -1; continue; }
        const a = s2.order[c.pos - 2];
        const close = c.gapAhead > 0 && c.gapAhead <= 1.0 && s2.cars[a].mode === 'RACING';
        if (close && skillOf[i] >= skillOf[a] + TRAIN_SKILL_GAP) {
          if (stuckAhead[i] !== a) { stuckAhead[i] = a; stuckSince[i] = t; }
          const len = t - stuckSince[i];
          if (len > stuckMax[i]) stuckMax[i] = len;
        } else if (!(c.gapAhead > 0 && c.gapAhead <= 1.5) || stuckAhead[i] !== a) {
          stuckAhead[i] = -1;
        }
      }
    }
  }
  const res = race.result(me);
  const done = race.state === 'DONE';
  // Meta's own medal / lapsUnder for Time Attack (commit.js applyMedals).
  const r = { ...res };
  if (ev.mode === 'TA') {
    const laps = r.lapTimes.filter((x) => x > 0);
    if (laps.length) r.bestLap = Math.min(...laps);
    r.medal = medalForLap(r.bestLap, ev.medals);
    r.lapsUnder = { bronze: 0, silver: 0, gold: 0, volt: 0 };
    for (const x of laps) for (const m of ['bronze', 'silver', 'gold', 'volt']) if (lapWithin(x, ev.medals[m])) r.lapsUnder[m]++;
  }
  const stars = done ? evalStars(ev, r) : [false, false, false];
  // Field picture.
  const all = race.results();
  const raceTime = Math.max(1, res.totalTime || ticks * DT);
  let spread = null;
  let gap = null;
  let aiLaps = 0;
  let trainMax = 0;
  let playerTrain = 0;
  if (!SOLO[ev.mode]) {
    const sorted = all.slice().sort((a, b) => a.position - b.position);
    const lead = sorted[0];
    if (ev.mode !== 'ELIM') {
      const last = sorted[sorted.length - 1];
      spread = last.totalTime > 0 && lead.totalTime > 0 ? last.totalTime - lead.totalTime : null;
      if (res.position === 1) gap = -Math.max(0, res.marginToNext || 0);
      else gap = res.totalTime > 0 && lead.totalTime > 0 ? res.totalTime - lead.totalTime : null;
    }
    for (let i = 0; i < n; i++) {
      if (R.cars[i].traffic) continue;
      if (i !== me) aiLaps += R.cars[i].lapsDone || 0;
      const f = stuckMax[i] / raceTime;
      if (f > trainMax) trainMax = f;
    }
    playerTrain = stuckMax[me] / raceTime;
  }
  // Coins for the run (02 §6.2.1–6.2.2; the personal-best bonus is left out).
  let payout;
  let tier = 0;
  if (ev.mode === 'DUEL') payout = res.position === 1 ? DUEL_PCT.win : DUEL_PCT.loss;
  else if (ev.mode === 'TA') { tier = r.medal; payout = TIER_PCT[Math.min(4, tier)]; }
  else if (ev.mode === 'EDGE') { tier = tierForScore(res.edgeScore, ev.thresholds); payout = TIER_PCT[tier]; }
  else if (ev.mode === 'RUSH') { tier = tierForScore(res.overtakes, ev.thresholds); payout = TIER_PCT[tier]; }
  else payout = POSITION_PCT[Math.min(POSITION_PCT.length, res.position) - 1];
  let bonus = 0;
  if (res.deslots === 0) bonus += 15;
  if (res.fastestLapOfRace && (ev.mode === 'RACE' || ev.mode === 'ELIM' || ev.mode === 'DUEL')) bonus += 10;
  if (res.edgeTime >= EDGE_RIDER_SHARE * raceTime) bonus += 10;
  if (res.overtakes >= HARD_CHARGER_PASSES && (ev.mode === 'RACE' || ev.mode === 'ELIM')) bonus += 10;
  const coins = done ? purseCoins(ev.purse, payout, bonus) : 0;
  const out = {
    id: eventId, seed, skill: o.skill, strategy: strategy ? 'objective' : 'race', done, stars,
    position: res.position, fieldSize: res.fieldSize, totalTime: res.totalTime, bestLap: r.bestLap,
    gap, spread, deslots: res.deslots, overtakes: res.overtakes, cleanOvertakes: playerClean, boosts: res.boostsFired,
    laneChanges: res.laneChanges, draftTime: res.draftTime, edgeTime: res.edgeTime, ledLaps: res.ledLaps,
    marginToNext: res.marginToNext, hitsGiven: res.hitsGiven, edgeScore: res.edgeScore, medal: r.medal || 0, tier,
    timeRatio: ev.ref && res.totalTime > 0 && !SOLO[ev.mode] ? res.totalTime / ev.ref.parTime : null,
    lapRatio: ev.ref && r.bestLap > 0 ? r.bestLap / ev.ref.parLap : null,
    leaderChanges, aiDeslots, aiLaps, bumps, trainMax, playerTrain, playerOvt,
    coins, raceTime, field: field.map((f) => f.driverId),
  };
  if (o.keepRace) { out.race = race; out.results = all; out.skillOf = skillOf; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Aggregation

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const share = (xs, f) => (xs.length ? xs.filter(f).length / xs.length : null);

/**
 * Summarise the runs of one event and profile.
 * @param {string} eventId
 * @param {object[]} runs from simulate
 * @returns {object} rates (0..1) and means
 */
export function summarise(eventId, allRuns) {
  const ev = eventConfig(eventId);
  // Runs with the objective strategy only count for the stars whose clauses they serve, seed by seed.
  const st = objectiveStrategy(ev);
  const runs = allRuns.filter((x) => x.strategy !== 'objective');
  const objective = new Map(allRuns.filter((x) => x.strategy === 'objective' && x.done).map((x) => [x.seed, x]));
  const ok = runs.filter((x) => x.done);
  const starOf = (x, k) => x.stars[k] || (!!st && st.stars[k] && objective.has(x.seed) && objective.get(x.seed).stars[k]);
  const solo = !!SOLO[ev.mode];
  const s = {
    id: eventId, mode: ev.mode, league: ev.league, runs: runs.length, unfinished: runs.length - ok.length,
    skill: runs.length ? runs[0].skill : null,
    star: [0, 1, 2].map((k) => share(ok, (x) => starOf(x, k))),
    deslots: mean(ok.map((x) => x.deslots)),
    coins: mean(ok.map((x) => x.coins)),
    coinsPerMin: mean(ok.map((x) => (60 * x.coins) / (x.raceTime + PACING_MODEL.overheadS))),
    raceTime: mean(ok.map((x) => x.raceTime)),
  };
  if (!solo) {
    const podium = ev.fieldSize <= 4 ? 2 : 3;
    Object.assign(s, {
      win: share(ok, (x) => x.position === 1),
      podium: share(ok, (x) => x.position <= podium),
      meanPos: mean(ok.map((x) => x.position)),
      posHist: Array.from({ length: ev.fieldSize }, (_, i) => ok.filter((x) => x.position === i + 1).length),
      gap: mean(ok.filter((x) => x.gap !== null).map((x) => x.gap)),
      spread: mean(ok.filter((x) => x.spread !== null).map((x) => x.spread)),
      overtakes: mean(ok.map((x) => x.overtakes)),
      cleanOvertakes: mean(ok.map((x) => x.cleanOvertakes)),
      leaderChanges: mean(ok.map((x) => x.leaderChanges)),
      aiDeslotsPer10: (() => {
        const laps = ok.reduce((a, x) => a + x.aiLaps, 0);
        return laps > 0 ? (10 * ok.reduce((a, x) => a + x.aiDeslots, 0)) / laps : null;
      })(),
      trainMax: ok.length ? Math.max(...ok.map((x) => x.trainMax)) : null,
      playerTrain: mean(ok.map((x) => x.playerTrain)),
      timeRatio: mean(ok.filter((x) => x.timeRatio).map((x) => x.timeRatio)),
    });
  } else if (ev.mode === 'EDGE') {
    s.score = mean(ok.map((x) => x.edgeScore));
    s.scoreRatio = ev.ref && ev.ref.edgeScore ? s.score / ev.ref.edgeScore : null;
    s.tierHist = [0, 1, 2, 3].map((t) => ok.filter((x) => x.tier === t).length);
  } else if (ev.mode === 'RUSH') {
    s.passes = mean(ok.map((x) => x.overtakes));
    s.tierHist = [0, 1, 2, 3].map((t) => ok.filter((x) => x.tier === t).length);
  } else {
    s.lapRatio = mean(ok.filter((x) => x.lapRatio).map((x) => x.lapRatio));
    s.tierHist = [0, 1, 2, 3, 4].map((t) => ok.filter((x) => x.medal === t).length);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Batches (optionally across worker processes)

/**
 * Run a list of jobs `{ id, profile, skill, seed, garage }` and return the run records in job order.
 * @param {object[]} jobs
 * @param {{ jobs?: number, onProgress?: (done: number, total: number) => void }} [o]
 * @returns {Promise<object[]>}
 */
export async function runJobs(jobs, o = {}) {
  const workers = Math.max(1, Math.min(o.jobs || 1, jobs.length));
  const out = new Array(jobs.length);
  if (workers === 1) {
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      out[i] = { ...simulate(j.id, j), profile: j.profile };
      if (o.onProgress) o.onProgress(i + 1, jobs.length);
    }
    return out;
  }
  const pool = workerPool(workers);
  let next = 0;
  let finished = 0;
  try {
    await Promise.all(pool.children.slice(0, workers).map((child) => new Promise((resolve, reject) => {
      const feed = () => {
        if (next >= jobs.length) { child.removeListener('message', onMsg); child.removeListener('exit', onExit); resolve(); return; }
        const i = next++;
        child.send({ i, job: jobs[i] });
      };
      const onMsg = (m) => {
        out[m.i] = { ...m.run, profile: jobs[m.i].profile };
        finished++;
        if (o.onProgress) o.onProgress(finished, jobs.length);
        feed();
      };
      const onExit = (code) => reject(new Error(`balance worker exited with ${code}`));
      child.on('message', onMsg);
      child.on('exit', onExit);
      feed();
    })));
  } finally {
    if (!o.keepPool) closePool();
  }
  return out;
}

let POOL = null;

/**
 * The worker processes (forks of this file with --worker), created on first use and kept until closePool().
 * @param {number} n
 * @returns {{ children: object[] }}
 */
function workerPool(n) {
  if (POOL && POOL.children.length >= n) return POOL;
  closePool();
  const children = Array.from({ length: n }, () => fork(SELF, ['--worker'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] }));
  POOL = { children };
  return POOL;
}

/**
 * Stop the worker processes (no-op when there are none).
 * @returns {void}
 */
export function closePool() {
  if (!POOL) return;
  for (const c of POOL.children) if (c.connected) c.send({ quit: true });
  POOL = null;
}

/**
 * Race seed of run k of an event. The event id is mixed in because every driver's generator is a function of the
 * race seed and its car index, and the player is always car 0: with plain seeds 1…N the player would draw the same
 * start reactions and mistakes in every event of a run, and one lucky seed would lift a whole league.
 * @param {string} eventId
 * @param {number} k run number (1-based)
 * @returns {number} uint32
 */
export function raceSeed(eventId, k) {
  return hash32(`balance:${eventId}:${k}`);
}

/**
 * Jobs for events × profiles × seeds.
 * @param {string[]} ids event ids
 * @param {string[]} profiles profile ids (or ['fixed'] with `skill`)
 * @param {{ seeds: number, seed0?: number, skill?: number, garage?: string }} o
 * @returns {object[]}
 */
export function makeJobs(ids, profiles, o) {
  const jobs = [];
  for (const id of ids) {
    const league = eventConfig(id).league;
    for (const p of profiles) {
      const skill = p === 'fixed' ? o.skill : PROFILES[p].skill(league);
      const extra = objectiveStrategy(eventConfig(id)) !== null;
      const garage = (PROFILES[p] && PROFILES[p].garage) || o.garage || DEFAULT_GARAGE;
      for (let k = 0; k < o.seeds; k++) {
        const seed = raceSeed(id, (o.seed0 || 1) + k);
        jobs.push({ id, profile: p, skill, seed, garage });
        if (extra) jobs.push({ id, profile: p, skill, seed, garage, strategy: 'objective' });
      }
    }
  }
  return jobs;
}

/**
 * Group run records into summaries: { [eventId]: { [profile]: summary } }.
 * @param {object[]} runs
 * @returns {object}
 */
export function summariseAll(runs) {
  const by = {};
  for (const r of runs) {
    (by[r.id] = by[r.id] || {});
    (by[r.id][r.profile] = by[r.id][r.profile] || []).push(r);
  }
  const out = {};
  for (const id of Object.keys(by)) {
    out[id] = {};
    for (const p of Object.keys(by[id])) out[id][p] = summarise(id, by[id][p]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Checks against the targets

/** Target bands of docs/status/balance.md. */
export const TARGETS = Object.freeze({
  regularWin: [0.45, 0.75],
  rivalWin: [0.30, 0.50],
  podiumMin: 0.6,
  strongStarMin: 0.10,
  weakStar1Max: 0.999,
  typicalStar3Max: 0.85,
  aiDeslotsPer10: [0.1, 1.5],
});

/**
 * Problems of one event against the targets (strings; empty = fine).
 * @param {string} id
 * @param {object} sums { typical, strong, weak } summaries (missing ones are skipped)
 * @returns {string[]}
 */
export function checkEvent(id, sums) {
  const ev = eventConfig(id);
  const out = [];
  const t = sums.typical;
  const st = sums.strong;
  const wk = sums.weak;
  const pct = (x) => `${Math.round(100 * x)} %`;
  if (t && !SOLO[ev.mode]) {
    const band = ev.isRival ? TARGETS.rivalWin : TARGETS.regularWin;
    if (t.win < band[0] - 1e-9 || t.win > band[1] + 1e-9) out.push(`typical win ${pct(t.win)} outside ${pct(band[0])}–${pct(band[1])}`);
    if (!ev.isRival && t.podium < TARGETS.podiumMin) out.push(`typical podium ${pct(t.podium)}`);
  }
  if (t && SOLO[ev.mode] && t.star[0] < 0.5) out.push(`typical star 1 ${pct(t.star[0])}`);
  if (st) st.star.forEach((x, k) => { if (x < TARGETS.strongStarMin) out.push(`strong star ${k + 1} ${pct(x)}`); });
  if (wk) wk.star.forEach((x, k) => { if (k > 0 && x > TARGETS.weakStar1Max) out.push(`weak star ${k + 1} free (${pct(x)})`); });
  if (t && t.star[2] > TARGETS.typicalStar3Max) out.push(`typical star 3 ${pct(t.star[2])} (no effort)`);
  return out;
}

function arg(argv, name, def) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
}

function selectIds(argv) {
  const evs = arg(argv, '--events', null);
  if (evs) return evs.split(',').map((x) => x.trim()).filter(Boolean);
  const lg = arg(argv, '--league', null);
  if (lg) return EVENTS.filter((e) => String(e.league) === String(lg)).map((e) => e.id);
  return EVENT_IDS.slice();
}

function printRace(id, skill, seed, garage) {
  const run = simulate(id, { skill, seed, garage, keepRace: true });
  const ev = eventConfig(id);
  console.log(`${id} ${ev.name} — ${ev.mode} ${ev.slotKey} ${ev.laps ? ev.laps + ' laps' : ev.durationS + ' s'}, seed ${seed}, player skill ${skill}, stars ${run.stars.map((x) => (x ? '*' : '.')).join('')}`);
  const rows = run.results.slice().sort((a, b) => a.position - b.position);
  for (const r of rows) {
    const i = run.race.carIndex(r.id);
    console.log(`  P${r.position} ${r.id.padEnd(8)} ${String(r.carId).padEnd(9)} skill ${F(run.skillOf[i], 2, 4)} total ${F(r.totalTime, 2, 7)} best ${F(r.bestLap, 2, 6)} desl ${r.deslots} ovt ${r.overtakes} laps ${r.positionAtLapEnd.join(' ')}`);
  }
  console.log(`  leader changes ${run.leaderChanges}, player overtakes ${run.overtakes} (clean ${run.cleanOvertakes}), AI deslots ${run.aiDeslots} in ${run.aiLaps} laps, train ${run.trainMax.toFixed(2)}, coins ${run.coins}`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--worker')) {
    process.on('message', (m) => {
      if (m.quit) { process.exit(0); return; }
      const run = simulate(m.job.id, m.job);
      process.send({ i: m.i, run });
    });
    return;
  }
  if (argv.includes('--help') || argv.includes('-h')) { console.log('see the header of tools/balance.mjs'); return; }
  if (argv.includes('--checks')) { await (await import('./balance-checks.mjs')).main(argv); return; }   // FIX(review-meta) R2-META-02
  const garage = arg(argv, '--garage', DEFAULT_GARAGE);
  if (argv.includes('--garages')) {
    const plan = garagePlan({ share: Number(arg(argv, '--share', 1)), over: garage === 'model' ? 0 : FUNDED_OVER,
      income: garage === 'model' ? 'model' : 'career' });
    for (const id of EVENT_IDS) {
      const g = plan[id];
      const ev = eventConfig(id);
      console.log(`${id.padEnd(5)} ${ev.classId} ${g.carId.padEnd(9)} levels ${UPGRADE_TRACKS.map((t) => g.levels[t]).join('')} mean ${g.mean.toFixed(2)} PR ${g.pr} (rec ${ev.recPR}, AI L${ev.ai.level})  spare ${g.coins}`);
    }
    return;
  }
  if (argv.includes('--race')) {
    printRace(arg(argv, '--race', 'L1E1'), Number(arg(argv, '--skill', 0.75)), Number(arg(argv, '--seed', 1)), garage);
    return;
  }
  if (argv.includes('--tune')) {
    const ids = selectIds(argv).filter((id) => !SOLO[eventConfig(id).mode]);
    const seeds = Number(arg(argv, '--seeds', 12));
    const jobs = Number(arg(argv, '--jobs', Math.min(2, availableParallelism())));
    for (const id of ids) {
      const ev = eventConfig(id);
      const target = Number(arg(argv, ev.isRival ? '--rival-target' : '--target', ev.isRival ? 0.4 : 0.6));
      const r = await tuneEvent(id, { target, seeds, jobs });
      console.log(`${id.padEnd(5)} ${ev.mode.padEnd(5)} now L${ev.ai.level} ${ev.ai.skill.toFixed(2)} → L${r.level} ${r.skill.toFixed(2)} (win ${(100 * r.win).toFixed(0)} %, target ${(100 * target).toFixed(0)} %)  ${r.tried.join(' ')}`);
    }
    closePool();
    return;
  }
  if (argv.includes('--ranked')) {
    const skills = arg(argv, '--skills', '0.6,0.8,1.0').split(',').map(Number);
    const races = Number(arg(argv, '--races', 40));
    const players = Number(arg(argv, '--players', 3));
    const marks = [5, 10, 20, 30, 40, 60].filter((k) => k <= races);
    for (const skill of skills) {
      const rows = [];
      for (let p = 0; p < players; p++) rows.push(await rankedLadder({ skill, races, seed: 1000 + p }));
      const at = (k) => rows.map((r) => r.ratings[k - 1]).sort((a, b) => a - b);
      const med = (xs) => xs[Math.floor(xs.length / 2)];
      const winRate = rows.reduce((a, r) => a + r.wins, 0) / (players * races);
      const meanPos = rows.reduce((a, r) => a + r.positions.reduce((x, y) => x + y, 0), 0) / (players * races);
      const tierAt = (k) => rows.map((r) => r.tiers[k - 1]).join('/');
      console.log(`skill ${skill.toFixed(2)}: median rating after ${marks.map((k) => `${k}: ${med(at(k))} [${at(k)[0]}–${at(k)[at(k).length - 1]}]`).join(', ')}; ` +
        `tiers after ${marks.map((k) => `${k}: ${tierAt(k)}`).join(', ')}; win ${(100 * winRate).toFixed(0)} %, mean position ${meanPos.toFixed(2)}`);
      const last = rows.map((r) => r.ratings.slice(-10));
      const wobble = last.map((xs) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) * (b - m), 0) / xs.length); });
      console.log(`  rating SD over the last 10 races: ${wobble.map((x) => x.toFixed(0)).join(' / ')}`);
    }
    return;
  }
  if (argv.includes('--compare')) {
    const i = argv.indexOf('--compare');
    const before = JSON.parse(readFileSync(argv[i + 1], 'utf8'));
    const after = JSON.parse(readFileSync(argv[i + 2], 'utf8'));
    const md = compareMarkdown(before, after);
    const out = arg(argv, '--md', null);
    if (out) { writeFileSync(out, md); console.log(`wrote ${out}`); } else console.log(md);
    return;
  }
  if (argv.includes('--economy')) {
    const data = JSON.parse(readFileSync(arg(argv, '--from', '/tmp/balance.json'), 'utf8'));
    for (const r of economyByLeague(data.sums)) console.log(`L${r.league}: ${r.coinsPerMin.toFixed(0)} coins / min from purses per attempt (02 §6.4 model ${r.model}), mean ${r.meanCoins.toFixed(0)} per run`);
    for (const mode of ['model', 'measured']) {
      console.log(`02 §6.4 redone with measured purses, attempts ${mode === 'model' ? 'of the model' : '= 1 / measured star-1 rate'}:`);
      for (const r of economyCheck(data.sums, { attempts: mode })) {
        console.log(`  L${r.league}: ${r.minutes.toFixed(0)} min, purses ${r.purses.toFixed(0)} (${r.coinsPerMin.toFixed(0)} / min), league income ${r.income.toFixed(0)}, cumulative ${r.cumIncome.toFixed(0)} vs parity ${r.parity} = ${r.ratio.toFixed(2)}x`);
      }
    }
    return;
  }
  const ids = selectIds(argv);
  const fixed = argv.includes('--skill');
  const profiles = fixed ? ['fixed'] : arg(argv, '--profiles', 'typical,strong,weak').split(',');
  const seeds = Number(arg(argv, '--seeds', 10));
  const jobs = makeJobs(ids, profiles, { seeds, seed0: Number(arg(argv, '--seed0', 1)), skill: Number(arg(argv, '--skill', 0.75)), garage });
  const nJobs = Number(arg(argv, '--jobs', Math.min(2, availableParallelism())));
  const t0 = Date.now();
  let lastPrint = 0;
  const runs = await runJobs(jobs, {
    jobs: nJobs,
    onProgress: (d, total) => {
      if (Date.now() - lastPrint > 15000 || d === total) { lastPrint = Date.now(); process.stderr.write(`  ${d} / ${total} races, ${((Date.now() - t0) / 1000).toFixed(0)} s\n`); }
    },
  });
  const sums = summariseAll(runs);
  console.log(`Voltline balance — ${ids.length} events × ${profiles.join('/')} × ${seeds} seeds, garage ${garage}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log(textTable(sums, ids, profiles));
  if (!fixed) {
    let bad = 0;
    for (const id of ids) {
      const probs = checkEvent(id, sums[id] || {});
      if (probs.length) { bad++; console.log(`  ${id}: ${probs.join('; ')}`); }
    }
    console.log(`${bad} of ${ids.length} events outside a target`);
    for (const r of economyByLeague(sums)) console.log(`  L${r.league}: ${r.coinsPerMin.toFixed(0)} purse coins / min (02 §6.4 model ${r.model})`);
  }
  const jsonOut = arg(argv, '--json', null);
  if (jsonOut) {
    const events = Object.fromEntries(ids.map((id) => { const e = eventConfig(id); return [id, { level: e.ai.level, skill: e.ai.skill, stars: e.starText.slice() }]; }));
    writeFileSync(jsonOut, JSON.stringify({ when: new Date().toISOString(), seeds, garage, profiles, ids, sums, events,
      runs: runs.map((r) => ({ id: r.id, profile: r.profile, seed: r.seed, strategy: r.strategy, stars: r.stars, position: r.position,
        deslots: r.deslots, overtakes: r.overtakes, coins: r.coins, boosts: r.boosts, laneChanges: r.laneChanges, draft: r.draftTime,
        edge: r.edgeTime, ledLaps: r.ledLaps, margin: r.marginToNext, timeRatio: r.timeRatio, lapRatio: r.lapRatio, bestLap: r.bestLap,
        edgeScore: r.edgeScore, medal: r.medal, tier: r.tier, hitsGiven: r.hitsGiven })) }, null, 1));
    console.log(`wrote ${jsonOut}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
