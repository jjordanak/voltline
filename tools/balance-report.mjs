// Voltline — reports of the career balance tool (tools/balance.mjs): the text table, the before / after markdown,
// coins per minute by league, the AI tuning search and the ranked ladder on the real sim. Split from balance.mjs
// for the 900-line rule (SPEC §3); run everything through `node tools/balance.mjs`.

import { DT, createRace } from '../src/core/index.js';
import { driversForRace, NEUTRAL_PERSONA } from '../src/core/ai/index.js';
import { eventConfig } from '../src/meta/career.js';
import { EVENTS } from '../src/meta/data/career.js';
import { UPGRADE_TRACKS, MAX_LEVEL } from '../src/meta/data/upgrades.js';
import { PACING_MODEL } from '../src/meta/data/economy.js';
import { garageFor, runJobs, raceSeed, PROFILES, PLAYER_ID, SOLO, DEFAULT_GARAGE } from './balance.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Output

const P = (x) => (x === null || x === undefined ? '  - ' : `${String(Math.round(100 * x)).padStart(3)}%`);
const F = (x, d = 1, w = 5) => (x === null || x === undefined ? '-'.padStart(w) : x.toFixed(d).padStart(w));

/**
 * One text line per event and profile.
 * @param {object} sums from summariseAll
 * @param {string[]} ids event order
 * @param {string[]} profiles
 * @returns {string}
 */
export function textTable(sums, ids, profiles) {
  const lines = [];
  lines.push('event mode  prof     skill  car/lvl     AI lvl/skl | win  pod  star1 star2 star3 | pos   gap  sprd  ovt(cl)  ldr  desl aiD/10 train | other');
  for (const id of ids) {
    const ev = eventConfig(id);
    for (const p of profiles) {
      const s = sums[id] && sums[id][p];
      if (!s) continue;
      const g = garageFor(id, (PROFILES[p] && PROFILES[p].garage) || DEFAULT_GARAGE);   // FIX(review-meta) R1-META-01
      let other = '';
      if (s.mode === 'EDGE') other = `score ${Math.round(s.score)} (${F(s.scoreRatio, 2, 4)} ref) tiers ${s.tierHist.join('/')}`;
      else if (s.mode === 'RUSH') other = `passes ${F(s.passes, 1, 4)} thr ${ev.thresholds.bronze}/${ev.thresholds.silver}/${ev.thresholds.gold} tiers ${s.tierHist.join('/')}`;
      else if (s.mode === 'TA') other = `lap ${F(s.lapRatio, 3, 5)} PL medals ${s.tierHist.join('/')}`;
      else other = `time ${F(s.timeRatio, 3, 5)} P`;
      const racing = !SOLO[s.mode];
      lines.push(`${id.padEnd(5)} ${s.mode.padEnd(5)} ${p.padEnd(8)} ${F(s.skill, 2, 4)}  ${g.carId.slice(0, 5).padEnd(5)} ${F(g.mean, 1, 3)}  ${String(ev.ai.level).padStart(3)} ${ev.ai.skill === null ? '  -  ' : ev.ai.skill.toFixed(2)} |` +
        ` ${racing ? P(s.win) : '  - '} ${racing ? P(s.podium) : '  - '} ${P(s.star[0])}  ${P(s.star[1])}  ${P(s.star[2])} |` +
        ` ${racing ? F(s.meanPos, 1, 3) : '  -'} ${racing ? F(s.gap, 1, 5) : '    -'} ${racing ? F(s.spread, 1, 4) : '   -'} ${racing ? F(s.overtakes, 1, 4) : '   -'}(${racing ? F(s.cleanOvertakes, 1, 3) : '  -'}) ${racing ? F(s.leaderChanges, 1, 3) : '  -'} ${F(s.deslots, 2, 4)} ${racing ? F(s.aiDeslotsPer10, 2, 5) : '    -'} ${racing ? F(s.trainMax, 2, 4) : '   -'} | ${other}` +
        `${s.unfinished ? ` UNFINISHED ${s.unfinished}` : ''}`);
    }
  }
  return lines.join('\n');
}

/**
 * Coins per minute by league from summaries (typical profile), against 02 §6.4's purse-only rates.
 * @param {object} sums
 * @param {string} [profile]
 * @returns {{ league: number, coinsPerMin: number, model: number, meanCoins: number }[]}
 */
export function economyByLeague(sums, profile = 'typical') {
  const model = [52, 67, 83, 110, 142, 176];
  const out = [];
  for (let L = 1; L <= 6; L++) {
    const rows = EVENTS.filter((e) => e.league === L).map((e) => sums[e.id] && sums[e.id][profile]).filter(Boolean);
    if (!rows.length) continue;
    const coins = rows.reduce((a, s) => a + s.coins, 0);
    const minutes = rows.reduce((a, s) => a + (s.raceTime + PACING_MODEL.overheadS) / 60, 0);
    out.push({ league: L, coinsPerMin: coins / minutes, model: model[L - 1], meanCoins: coins / rows.length });
  }
  return out;
}

/**
 * 02 §6.4's league table redone with measured purses: attempts per event from the model (or from the measured
 * star-1 rate: 1 / rate, at most 4), coins per attempt and race time from the sim, side modes +15 %, garage and
 * menus +12 %, stars + rivals, dailies and achievements from the model. Income against the cumulative parity cost.
 * @param {object} sums from summariseAll
 * @param {{ profile?: string, attempts?: 'model'|'measured' }} [o]
 * @returns {{ league: number, minutes: number, purses: number, coinsPerMin: number, income: number,
 *   cumIncome: number, parity: number, ratio: number }[]}
 */
export function economyCheck(sums, o = {}) {
  const profile = o.profile || 'typical';
  const pm = PACING_MODEL;
  const out = [];
  let cum = 150;
  for (let L = 1; L <= 6; L++) {
    const evs = EVENTS.filter((e) => e.league === L);
    let purses = 0;
    let seconds = 0;
    for (const e of evs) {
      const s = sums[e.id] && sums[e.id][profile];
      if (!s) continue;
      let att = pm.median.attempts[L - 1] * (e.isRival ? pm.rivalAttemptFactor : 1);
      if (o.attempts === 'measured') att = Math.min(4, 1 / Math.max(0.25, s.star[0] || 0));
      purses += att * s.coins;
      seconds += att * (s.raceTime + pm.overheadS);
    }
    purses *= 1 + pm.sidePct / 100;
    const minutes = (seconds * (1 + (pm.garagePct + pm.sidePct) / 100)) / 60;
    const m = pm.expected[L - 1];
    const income = purses + m.starsRival + m.dailies + m.achievements;
    cum += income;
    out.push({ league: L, minutes, purses, coinsPerMin: purses / minutes, income, cumIncome: cum, parity: m.parity, ratio: cum / m.parity });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Ranked ladder on the real sim (03 §3)

/**
 * A scripted player climbing the ranked ladder: every race is the card `rankedCard` deals (track, field, laps,
 * grid), built by `rankedRaceConfig`, raced on the sim with the stand-in at `skill`, and applied with
 * `rankedApply` (exact finishing order). The calendar day advances every `racesPerDay` races.
 * @param {{ skill: number, races: number, seed?: number, carId?: string, level?: number, racesPerDay?: number,
 *   day?: string }} o
 * @returns {Promise<{ ratings: number[], tiers: number[], positions: number[], wins: number }>} after each race
 */
export async function rankedLadder(o) {
  const M = await import('../src/meta/index.js');
  const carId = o.carId || 'nib';
  const level = o.level === undefined ? 3 : o.level;
  let day = o.day || '2026-12-01';
  const nextDay = (d) => new Date(Date.parse(`${d}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  let save = M.defaultSave({ today: day, now: `${day}T10:00:00Z`, seed: o.seed === undefined ? 1 : o.seed });
  save = M.completeTutorial(save).save;
  for (const e of M.leagueEvents(1)) save.career.events[e.id] = { ...M.newEventRecord(), stars: 1, plays: 1 };
  save = M.repairSave(save, { today: day }).save;
  save = M.rollDay(save, day, { hooks: false }).save;
  for (const t of UPGRADE_TRACKS) save.garage.cars[carId].up[t] = level;
  const ratings = [];
  const tiers = [];
  const positions = [];
  let wins = 0;
  for (let n = 0; n < o.races; n++) {
    if (n > 0 && n % (o.racesPerDay || 6) === 0) {
      day = nextDay(day);
      save = M.rollDay(save, day, { hooks: false }).save;
    }
    const card = M.rankedCard(save, day, carId);
    if (!card || card.ok === false) throw new Error(`ranked card refused: ${card && card.reason}`);
    const config = M.rankedRaceConfig(save, card, { resultId: `bal_${n}` });
    const race = createRace(config);
    const set = driversForRace(race, { human: () => ({ kind: 'ai', driverId: PLAYER_ID, skill: o.skill, persona: NEUTRAL_PERSONA }) });
    let ticks = 0;
    while (race.state !== 'DONE' && ticks < 1500 / DT) {
      race.step(set.inputs(race.snapshot()));
      race.drainEvents();
      ticks++;
    }
    const res = race.result(PLAYER_ID);
    const order = race.results().slice().sort((a, b) => a.position - b.position).map((r) => r.id);
    const out = M.rankedApply(save, res, { ...M.rankedPending(card), order }, { today: day });
    if (!out.ok) throw new Error(`rankedApply refused: ${out.reason}`);
    save = out.save;
    ratings.push(save.ranked.rating);
    tiers.push(save.ranked.tier);
    positions.push(res.position);
    if (res.position === 1) wins++;
  }
  return { ratings, tiers, positions, wins };
}

// ---------------------------------------------------------------------------------------------------------------
// Tuning helper: the AI lead skill (and, when skill alone cannot do it, the AI level) that gives a target win rate

/**
 * Win rate of the typical player for an event with the AI overridden.
 * @param {string} id
 * @param {{ skill: number, level: number }} ai
 * @param {{ seeds: number, seed0?: number, jobs?: number, profile?: string }} o
 * @returns {Promise<number>}
 */
async function winRate(id, ai, o) {
  const league = eventConfig(id).league;
  const skill = PROFILES[o.profile || 'typical'].skill(league);
  const jobs = [];
  // FIX(review-meta) R1-META-01: tuned against the garage the profiles race (funded), no longer the parity garage
  for (let k = 0; k < o.seeds; k++) jobs.push({ id, profile: 'tune', skill, seed: raceSeed(id, (o.seed0 || 1) + k), garage: o.garage || DEFAULT_GARAGE, ai });
  const runs = await runJobs(jobs, { jobs: o.jobs || 1, keepPool: true });
  return runs.filter((r) => r.done && r.position === 1).length / runs.length;
}

/**
 * Search the AI lead skill (0.50 … 1.00, steps of 0.01) that brings the typical player's win rate closest to
 * `target`; raise the AI level when even skill 1.00 leaves the player winning too often.
 * @param {string} id event id (RACE / ELIM / DUEL)
 * @param {{ target: number, seeds: number, jobs?: number }} o
 * @returns {Promise<{ id: string, level: number, skill: number, win: number, tried: string[] }>}
 */
export async function tuneEvent(id, o) {
  const ev = eventConfig(id);
  let level = ev.ai.level;
  const tried = [];
  for (;;) {
    let lo = 0.5;
    let hi = 1.0;
    const atHi = await winRate(id, { level, skill: hi }, o);
    tried.push(`L${level}@1.00:${atHi.toFixed(2)}`);
    if (atHi > o.target + 0.1 && level < MAX_LEVEL) { level++; continue; }
    let best = { skill: hi, win: atHi };
    const atLo = await winRate(id, { level, skill: lo }, o);
    tried.push(`L${level}@0.50:${atLo.toFixed(2)}`);
    if (atLo < o.target) return { id, level, skill: lo, win: atLo, tried };
    if (Math.abs(atLo - o.target) < Math.abs(best.win - o.target)) best = { skill: lo, win: atLo };
    while (hi - lo > 0.015) {
      const mid = Math.round(((lo + hi) / 2) * 100) / 100;
      const w = await winRate(id, { level, skill: mid }, o);
      tried.push(`L${level}@${mid.toFixed(2)}:${w.toFixed(2)}`);
      if (Math.abs(w - o.target) < Math.abs(best.win - o.target) - 1e-9) best = { skill: mid, win: w };
      if (w > o.target) lo = mid; else hi = mid;
    }
    return { id, level, skill: best.skill, win: best.win, tried };
  }
}

/**
 * Before / after table of two --json runs, one row per event (docs/status/balance-table.md).
 * @param {object} before parsed --json file
 * @param {object} after parsed --json file
 * @returns {string} markdown
 */
export function compareMarkdown(before, after) {
  const pc = (x) => (x === null || x === undefined ? '–' : String(Math.round(100 * x)));
  const stars = (s) => (s ? s.star.map(pc).join('/') : '–');
  const ai = (e) => (e ? `L${e.level}${e.skill === null || e.skill === undefined ? '' : ' ' + e.skill.toFixed(2)}` : '?');
  const lines = [];
  lines.push(`# Career balance: before / after (tools/balance.mjs)`);
  lines.push('');
  // FIX(review-meta) R1-META-01: the garage each run raced is part of the --json file
  lines.push(`Before: ${before.when} (${before.seeds} seeds, garage ${before.garage || 'model'}). After: ${after.when} (${after.seeds} seeds, garage ${after.garage || 'model'}).`);
  // FIX(review-meta) R2-META-03: the funded garage spends the income a simulated career really earns
  lines.push('Garage `model` = 02 §6.4 income spent on the main car up to parity; `funded` = the income a simulated career really earns by each league (tools/balance.mjs CAREER_INCOME, R2-META-03) up to parity + 1 (duels at least parity + 1).');
  lines.push('Rates in %. Stars = star 1 / star 2 / star 3 rate. Win / pod = typical player (skill 0.75 + 0.03 per league).');
  lines.push('`mode extra` = EDGE score / REF score, RUSH passes, TA best lap / ref lap (typical); RACE: clean overtakes, field spread s.');
  lines.push('');
  lines.push('Weak+ = the weak player with one upgrade level past parity (02 §6.4\'s struggling player), after only.');
  lines.push('');
  lines.push('| Event | Mode | AI before → after | Typical win | Typical pod | Typical stars | Strong stars | Weak stars | Weak+ | Mode extra (after) | Star texts after (changed: *) |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const id of after.ids) {
    const b = before.sums[id] || {};
    const a = after.sums[id] || {};
    const eb = before.events && before.events[id];
    const ea = after.events && after.events[id];
    const t = a.typical;
    let extra = '';
    if (t) {
      if (t.mode === 'EDGE') extra = `score ${t.scoreRatio === null ? '–' : t.scoreRatio.toFixed(2)} REF`;
      else if (t.mode === 'RUSH') extra = `${t.passes.toFixed(1)} passes`;
      else if (t.mode === 'TA') extra = `lap ${t.lapRatio.toFixed(3)} PL`;
      else extra = `ovt ${t.cleanOvertakes.toFixed(1)}${t.spread === null || t.spread === undefined ? '' : `, spread ${t.spread.toFixed(1)} s`}`;
    }
    const racing = t && t.win !== undefined;
    const changed = ea && eb ? ea.stars.map((x, k) => (x !== eb.stars[k] ? `${x}*` : x)) : (ea ? ea.stars : []);
    lines.push(`| ${id} | ${t ? t.mode : ''} | ${ai(eb)} → ${ai(ea)} | ${racing ? `${pc(b.typical && b.typical.win)} → ${pc(t.win)}` : '–'} | ` +
      `${racing ? `${pc(b.typical && b.typical.podium)} → ${pc(t.podium)}` : '–'} | ${stars(b.typical)} → ${stars(t)} | ` +
      `${stars(b.strong)} → ${stars(a.strong)} | ${stars(b.weak)} → ${stars(a.weak)} | ${stars(a.weakplus)} | ${extra} | ${changed.join(' · ')} |`);
  }
  return lines.join('\n') + '\n';
}

