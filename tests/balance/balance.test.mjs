// Career balance locks (docs/status/balance.md): every career event raced on the real simulation by the scripted
// player of tools/balance.mjs (the AI driver with the neutral personality, in the garage the 02 §6.4 pacing model
// expects at that point of the career), one fixed seed per profile. The sim is deterministic, so these are
// regression locks with some margin: a change to the physics, the AI or the career data that makes objectives
// impossible for a strong player, hands a weak player everything, or breaks the shape of the races fails here.
// The full picture (10+ seeds, every rate) is `node tools/balance.mjs`; the numbers are in docs/status/balance-table.md.
// Run: node --test tests/balance/   (two worker processes)

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  garagePlan, garageFor, aiLevelFor, makeJobs, runJobs, summariseAll, objectiveStrategy, edgeRhoFor, PARITY, MAIN_CAR,
  typicalSkill, FUNDED_OVER, CAREER_INCOME,
} from '../../tools/balance.mjs';
import { dataRuleProblems, levelSixSkillCap } from '../../tools/balance-checks.mjs';
import { EVENTS, EVENT_IDS } from '../../src/meta/data/career.js';
import { eventConfig } from '../../src/meta/career.js';
import { UPGRADE_TRACKS } from '../../src/meta/data/upgrades.js';

const note = (s) => console.log(`# balance: ${s}`);
const pct = (x) => `${Math.round(100 * x)} %`;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const SOLO = { TA: true, EDGE: true, RUSH: true };

let SUMS = null;

/** One seed of every event for the strong, weak and typical players (180 races on two workers, about 33 s). */
async function measured() {
  if (SUMS) return SUMS;
  const jobs = makeJobs(EVENT_IDS, ['strong', 'weak', 'typical'], { seeds: 1, seed0: 1 });
  const t0 = Date.now();
  const runs = await runJobs(jobs, { jobs: 2 });
  note(`${jobs.length} races in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  assert.equal(runs.filter((r) => !r.done).length, 0, 'every race finishes');
  SUMS = summariseAll(runs);
  return SUMS;
}

test('expected garage follows 02 §6.4: owned main car, never past parity, never sold back, stock at L1E1', () => {
  const plan = garagePlan();
  assert.deepEqual(Object.keys(plan), EVENT_IDS);
  const last = {};
  for (const e of EVENTS) {
    const g = plan[e.id];
    assert.equal(g.carId, MAIN_CAR[e.classId], `${e.id}: the main car of class ${e.classId}`);
    const cap = PARITY[e.league - 1][e.classId];
    for (const t of UPGRADE_TRACKS) {
      assert.ok(g.levels[t] <= cap, `${e.id}: ${t} level ${g.levels[t]} within parity ${cap}`);
      if (last[g.carId]) assert.ok(g.levels[t] >= last[g.carId][t], `${e.id}: ${t} never goes down`);
    }
    assert.ok(g.coins >= 0, `${e.id}: never spends coins it does not have`);
    last[g.carId] = g.levels;
  }
  assert.equal(plan.L1E1.mean, 0, 'the garage opens after L1E1');
  note(`player car mean level at each league opener: ${[1, 2, 3, 4, 5, 6].map((L) => plan[`L${L}E1`].mean.toFixed(1)).join(' / ')}`);
  // FIX(review-meta) R1-META-01: the funded garage the profiles race spends up to parity + 1;
  // FIX(review-meta) R2-META-03: with the income a simulated career really earns (CAREER_INCOME)
  const funded = garagePlan({ over: FUNDED_OVER, income: 'career' });
  for (const e of EVENTS) {
    const g = funded[e.id];
    assert.equal(g.carId, MAIN_CAR[e.classId]);
    for (const t of UPGRADE_TRACKS) assert.ok(g.levels[t] <= PARITY[e.league - 1][e.classId] + FUNDED_OVER, `${e.id}: funded ${t} within parity + ${FUNDED_OVER}`);
    assert.ok(g.coins >= 0, `${e.id}: the funded garage never spends coins it does not have`);
  }
  const duels = EVENTS.filter((e) => e.isRival).map((e) => garageFor(e.id, 'funded').pr - eventConfig(e.id).recPR);
  note(`funded garage at the rival duels, PR over Rec. PR: ${duels.map((d) => (d > 0 ? `+${d}` : String(d))).join(' / ')}`);
});

// FIX(review-meta) R2-META-02 / 03: the garage can answer every event (tools/balance-checks.mjs has the simulated checks).
test('level-6 rule: AI at level 6 races at or below the league\'s typical skill, no rival drives a maxed car, the career garage maxes the Skitter by league 4', () => {
  assert.deepEqual(dataRuleProblems(), []);
  for (const e of EVENTS) {
    const cap = levelSixSkillCap(e.id);
    if (cap !== null) assert.ok(eventConfig(e.id).ai.skill <= cap, `${e.id}`);
  }
  assert.ok(EVENTS.filter((e) => e.isRival).every((e) => eventConfig(e.id).ai.level < 6));
  assert.equal(garageFor('L4E1', 'funded').mean, 6, 'a simulated career brings a maxed Skitter to league 4 (39–41k coins earned)');
  assert.ok(CAREER_INCOME.at.every((x, i) => i === 0 || x > CAREER_INCOME.at[i - 1]) && CAREER_INCOME.end > CAREER_INCOME.at[5]);
});

test('career data agrees with the funded garage: racing AI and Rush traffic at the player\'s level, Rec. PR honest', () => {
  // FIX(review-meta) R1-META-01: the AI levels follow the garage the economy funds (tools/balance.mjs aiLevelFor:
  // the funded plan's mean level; duels at least parity + 1; L1E1 / L1E2 stay 0; Sable one level up; R2: no rival at level 6).
  for (const e of EVENTS) {
    const cfg = eventConfig(e.id);
    if (cfg.mode === 'TA' || cfg.mode === 'EDGE') continue;
    const lvl = aiLevelFor(e.id);
    assert.equal(cfg.ai.level, lvl, `${e.id}: AI level ${cfg.ai.level}, funded garage ${lvl}`);
    if (cfg.ai.skill !== null) assert.ok(cfg.ai.skill >= 0.5 && cfg.ai.skill <= 1.0, `${e.id}: lead skill in 02 §1.4's range`);
  }
  for (const L of [1, 2, 3, 4, 5, 6]) assert.ok(typicalSkill(L) >= 0.75 && typicalSkill(L) <= 0.9);
  assert.ok(Math.abs(edgeRhoFor(1.0) - 1.06) < 1e-12 && edgeRhoFor(0.6) < edgeRhoFor(0.75), 'Edge Run target ratio grows with skill');
  assert.equal(EVENTS.filter((e) => objectiveStrategy(eventConfig(e.id))).length, 6, 'six events restrict how the player drives');
});

test('every event can be passed and every star earned by a strong player (skill 1.00)', async () => {
  const sums = await measured();
  const s1 = EVENT_IDS.filter((id) => sums[id].strong.star[0] === 1).length;
  const all3 = EVENT_IDS.filter((id) => sums[id].strong.star.every((x) => x === 1)).length;
  const s3 = EVENT_IDS.filter((id) => sums[id].strong.star[2] === 1).length;
  const byLeague = [1, 2, 3, 4, 5, 6].map((L) => EVENTS.filter((e) => e.league === L && sums[e.id].strong.star[2] === 1).length);
  note(`strong player, seed 1: star 1 on ${s1} / 54, star 3 on ${s3} / 54 (by league ${byLeague.join(' / ')}), all three on ${all3} / 54`);
  assert.ok(s1 >= 52, `strong player passes ${s1} / 54 events (lock ≥ 52)`);
  assert.ok(s3 >= 42, `strong player third star on ${s3} / 54 events (lock ≥ 42; over 16 seeds every star is ≥ 19 %)`);
  assert.ok(byLeague.every((n) => n >= 6), 'every league has third stars a strong player gets on the first try');
});

test('a weak player (skill 0.60) gets through league 1, keeps a foothold later, and stars beyond the first are rarely handed out', async () => {
  const sums = await measured();
  const rate = (L) => mean(EVENTS.filter((e) => e.league === L).map((e) => sums[e.id].weak.star[0]));
  const extra = EVENT_IDS.reduce((a, id) => a + sums[id].weak.star[1] + sums[id].weak.star[2], 0);
  const racingExtra = EVENTS.filter((e) => !SOLO[e.mode]).reduce((a, e) => a + sums[e.id].weak.star[1] + sums[e.id].weak.star[2], 0);
  note(`weak player, seed 1: star 1 by league ${[1, 2, 3, 4, 5, 6].map((L) => pct(rate(L))).join(' / ')}; stars 2 + 3 earned ${extra} of 108 (racing events ${racingExtra})`);
  assert.ok(rate(1) >= 5 / 9 - 1e-9, 'league 1 is passable for a weak player');
  assert.ok([2, 3, 4, 5, 6].every((L) => rate(L) >= 2 / 9 - 1e-9), 'every later league has events a weak player passes (Time Attack, Edge Run, Rush)');
  assert.ok(extra <= 24, `weak player earns stars 2 / 3 ${extra} times (lock ≤ 24)`);
  assert.ok(racingExtra <= 8, `in racing events the weak player rarely beats the field (${racingExtra}, lock ≤ 8)`);
});

test('typical player: wins about half the regular races, the duels are harder, races look like races', async () => {
  const sums = await measured();
  const reg = [];
  const duel = [];
  const races = [];
  for (const e of EVENTS) {
    if (SOLO[e.mode]) continue;
    const s = sums[e.id].typical;
    (e.isRival ? duel : reg).push(s.win);
    if (e.mode === 'RACE') races.push(s);
  }
  const shape = {
    overtakes: mean(races.map((s) => s.cleanOvertakes)), spread: mean(races.map((s) => s.spread)),
    leaders: mean(races.map((s) => s.leaderChanges)), aiDeslots: mean(races.map((s) => s.aiDeslotsPer10)),
    podium: mean(races.map((s) => s.podium)), trains: races.filter((s) => s.trainMax > 0.6).length,
  };
  note(`typical player, seed 1: regular wins ${reg.filter((x) => x === 1).length} / ${reg.length}, duels ${duel.filter((x) => x === 1).length} / ${duel.length}; ` +
    `RACE events: podium ${pct(shape.podium)}, clean overtakes ${shape.overtakes.toFixed(1)}, spread ${shape.spread.toFixed(1)} s, ` +
    `leader changes ${shape.leaders.toFixed(1)}, AI deslots ${shape.aiDeslots.toFixed(2)} per 10 laps, trains ${shape.trains}`);
  assert.ok(mean(reg) >= 0.4 && mean(reg) <= 0.85, `regular win rate ${pct(mean(reg))}`);
  assert.ok(mean(duel) <= 0.67, `rival duels won ${pct(mean(duel))}`);
  assert.ok(shape.podium >= 0.7, 'the typical player is on the podium in most races');
  assert.ok(shape.overtakes >= 2.5, 'the typical player makes real overtakes');
  assert.ok(shape.spread >= 2 && shape.spread <= 15, 'the field spreads over a few seconds');
  assert.ok(shape.leaders >= 1, 'the lead changes hands');
  assert.ok(shape.aiDeslots >= 0.05 && shape.aiDeslots <= 1.5, 'AI deslot rate is human-like');
  assert.ok(shape.trains <= 2, 'no clearly faster car sits behind the same slower car for most of a race');
});
