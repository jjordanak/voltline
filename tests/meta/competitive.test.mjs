// Ranked ladder, Daily conditions / points / share text, local versus (03-competitive.md §3, §6, §7; acceptance
// tests 15–19, 25–27 of §13). Run: node --test tests/meta/competitive.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';

import * as M from '../../src/meta/index.js';
import * as C from '../../src/core/index.js';
import * as AI from '../../src/core/ai/index.js';
import * as G from '../../src/core/ghost/index.js';
import { mulberry32 } from '../../src/core/prng.js';
import { TODAY, saveWith, leaguePassed, run, nextId, range } from './helpers.mjs';
import { dailySave, dailyRun, REF, addDays } from './daily-helpers.mjs';

const note = (s) => console.log(`# competitive: ${s}`);
const HOOKS = { today: TODAY };
/** A save with ranked unlocked (leagues 1..n passed), rolled to TODAY. */
const rankedSave = (n = 1, over = {}) => {
  const s = M.rollDay(saveWith(leaguePassed(n)), TODAY, { hooks: false }).save;
  s.ranked = { ...s.ranked, ...over };
  return s;
};
const rankedResult = (card, position, over = {}) => ({
  ...run('L1E2', card.carId, { position }), context: 'ranked', fieldSize: card.fieldSize, gridPos: card.playerGrid,
  nominalS: card.nominalS, resultId: nextId('rk'), ...over,
});
/** The opponents that finish ahead when the player takes `position` and the rest finish in rating order. */
const aheadFor = (card, position) => card.opponents.slice(0, position - 1).map((o) => o.id);

// ---- rating maths (3.1) -----------------------------------------------------------------------------------------

test('rating: the expected-score check values and the worked example of 3.1 reproduce', () => {
  const table = [[0, 0.500], [25, 0.536], [50, 0.571], [100, 0.640], [150, 0.703], [200, 0.760], [300, 0.849], [400, 0.909]];
  for (const [diff, e] of table) {
    assert.equal(M.expectedScore(1500, 1500 - diff).toFixed(3), e.toFixed(3), `R − Rj = ${diff}`);
    assert.equal(M.expectedScore(1500, 1500 + diff).toFixed(3), (1 - e).toFixed(3), `R − Rj = −${diff}`);
  }
  // R = 1284, K = 24 against Jun 1340, Arvid 1295, Lux 1250, Roxy 1210, Nell 1380
  const opp = [1340, 1295, 1250, 1210, 1380];
  assert.deepEqual(opp.map((r) => M.expectedScore(1284, r).toFixed(3)), ['0.420', '0.484', '0.549', '0.605', '0.365']);
  assert.equal(opp.reduce((s, r) => s + M.expectedScore(1284, r), 0).toFixed(3), '2.423');
  assert.deepEqual(M.deltaByPosition(1284, opp, 24), [24, 15, 6, -4, -14, -23]);
  assert.deepEqual(range(6, 0).map((S) => M.ratingDelta(1284, opp, 5 - S, 24)), [24, 15, 6, -4, -14, -23]);
  // equally rated field: +K for the win, −K for last, about zero mid-field
  assert.deepEqual(M.deltaByPosition(1200, [1200, 1200, 1200, 1200, 1200], 24), [24, 14, 5, -5, -14, -24]);
  assert.deepEqual(M.deltaByPosition(1200, [1200, 1200, 1200, 1200, 1200], 80), [80, 48, 16, -16, -48, -80]);
  // a two-lane track: three opponents, N / 2 = 1.5
  assert.deepEqual(M.deltaByPosition(1200, [1200, 1200, 1200], 24), [24, 8, -8, -24]);
  // a win is at least +1 and last place at most −1, however lopsided the field
  assert.equal(M.ratingDelta(2400, [1000, 1000, 1000, 1000, 1000], 5, 24), 1);
  assert.equal(M.ratingDelta(600, [1800, 1800, 1800, 1800, 1800], 0, 24), -1);
  // clamped to ±K
  assert.equal(M.ratingDelta(1000, [1800, 1800, 1800, 1800, 1800], 5, 24), 24);
  assert.equal(M.ratingDelta(1800, [1000, 1000, 1000, 1000, 1000], 0, 24), -24);
  // "a clean sweep of a field 150–300 points below pays about +10 at K = 24" (3.7)
  const sweep = M.ratingDelta(1900, [1750, 1700, 1650, 1620, 1600], 5, 24);
  assert.ok(sweep >= 7 && sweep <= 12, `sweep pays ${sweep}`);
  assert.ok(Number.isInteger(sweep));
});

test('rating: K schedule 80 / 40 / 24 and 48 for the two seeding races of a new season', () => {
  const k = (races, seedRaces = 0) => M.rankedK({ races, seedRaces });
  assert.deepEqual(range(5, 0).map((n) => k(n)), [80, 80, 80, 80, 80], 'ranked races 1–5');
  assert.deepEqual([k(5), k(12), k(19)], [40, 40, 40], 'races 6–20');
  assert.deepEqual([k(20), k(21), k(500)], [24, 24, 24], 'race 21 and later');
  assert.deepEqual([k(30, 2), k(30, 1), k(30, 0)], [48, 48, 24], 'season seeding');
  assert.deepEqual([k(10, 2), k(2, 2)], [48, 80], 'seeding never lowers K');
  assert.deepEqual(M.RANKED_K, { placement: 80, settling: 40, established: 24, seeding: 48 });
});

test('tiers: thresholds, the 30-point demotion buffer (1099 → 1102 → 1085 → 1069 gives 0, 1, 1, 0), divisions, 16 rungs', () => {
  assert.deepEqual(M.RANKED_TIER_NAMES, ['Spark', 'Current', 'Surge', 'Arc', 'Storm', 'Volt']);
  assert.deepEqual([1099, 1100, 1249, 1250, 1399, 1400, 1549, 1550, 1699, 1700, 2400, 600].map((r) => M.tierOf(r)), [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 0]);
  let tier = 0;
  const path = [1099, 1102, 1085, 1069].map((r) => { tier = M.tierOf(r, tier); return tier; });
  assert.deepEqual(path, [0, 1, 1, 0]);
  assert.equal(M.tierOf(1070, 1), 1, 'exactly 30 below the floor is still inside the buffer');
  assert.equal(M.tierOf(1669, 5), 4, 'Volt falls to Storm below 1670');
  assert.equal(M.tierOf(1240, 3), 2, 'a long fall stops at the tier whose buffer holds the rating');
  assert.equal(M.tierOf(1219, 3), 1);
  assert.equal(M.tierOf(1700, 0), 5, 'promotion happens when the floor is reached, several tiers at once if need be');
  // divisions III / II / I = 0 / 1 / 2
  assert.deepEqual([700, 999, 1000, 1049, 1050, 1099].map((r) => M.divisionOf(r)), [0, 0, 1, 1, 2, 2], 'Spark: below 1000 / 1000–1049 / 1050–1099');
  assert.deepEqual([1100, 1149, 1150, 1199, 1200, 1249].map((r) => M.divisionOf(r)), [0, 0, 1, 1, 2, 2]);
  assert.deepEqual([1550, 1600, 1650, 1699].map((r) => M.divisionOf(r)), [0, 1, 2, 2]);
  assert.equal(M.divisionOf(1700), null, 'Volt has no divisions');
  assert.equal(M.divisionOf(1085, 1), 0, 'inside the buffer the stored tier shows its lowest division');
  // 15 divisions plus Volt
  const rungs = new Set();
  for (let r = 600; r <= 1800; r++) rungs.add(M.rungOf(r).rung);
  assert.deepEqual([...rungs].sort((a, b) => a - b), range(16, 0));
  assert.deepEqual(M.rungOf(1640, 4), { rung: 13, tier: 4, division: 1, label: 'Storm II', next: { rating: 1650, toGo: 10, label: 'Storm I' } });
  assert.deepEqual(M.rungOf(1213, 1), { rung: 5, tier: 1, division: 2, label: 'Current I', next: { rating: 1250, toGo: 37, label: 'Surge III' } });
  assert.deepEqual(M.rungOf(1699), { rung: 14, tier: 4, division: 2, label: 'Storm I', next: { rating: 1700, toGo: 1, label: 'Volt' } });
  assert.deepEqual(M.rungOf(940).next, { rating: 1000, toGo: 60, label: 'Spark II' });
  assert.equal(M.rungOf(1820).next, null);
});

test('season reset: 1820 → 1640, 1600 → 1475, 1400 → 1325, 1250 → 1213, 1090 → 1090 (3.6), alone and through the month roll', () => {
  const reset = (rating, tier) => M.rankedSeasonReset(rankedSave(1, { rating, tier, peak: 1900, peakTier: 5, promoPaid: 5, races: 60, wins: 20,
    h2h: { jun: [3, 1] }, bestScalp: { id: 'jun', r: 1340 }, streak: 4 })).ranked;
  assert.deepEqual([1820, 1600, 1400, 1250, 1090, 1100, 600].map((r) => reset(r, M.tierOf(r)).rating), [1640, 1475, 1325, 1213, 1090, 1100, 600]);
  const a = reset(1820, 5);
  assert.deepEqual([a.tier, M.rungOf(a.rating, a.tier).label], [4, 'Storm II'], 'Volt to Storm II');
  const b = reset(1250, 2);
  assert.deepEqual([b.tier, M.rungOf(b.rating, b.tier).label], [1, 'Current I'], 'Surge III to Current I: no buffer at the reset');
  assert.deepEqual([a.seedRaces, a.h2h, a.bestScalp, a.peak, a.peakTier, a.races, a.wins, a.streak], [2, {}, { id: null, r: 0 }, 1900, 5, 60, 20, 4]);
  // pure: the input is untouched
  const before = rankedSave(1, { rating: 1820, tier: 5, races: 60 });
  const copy = M.clone(before);
  M.rankedSeasonReset(before);
  assert.deepEqual(before, copy);
  // through rollDay with every hook on: the closing season is paid, then this module's reset runs exactly once
  let s = M.rollDay(saveWith(leaguePassed(1)), '2026-11-30', { hooks: false }).save;
  s.ranked = { ...s.ranked, rating: 1820, peak: 1820, tier: 5, peakTier: 5, promoPaid: 5, races: 40, h2h: { cas: [1, 4] }, season: { id: '2026-11', races: 9, peakTier: 5 } };
  const out = M.rollDay(s, '2026-12-01');
  assert.deepEqual([out.save.ranked.rating, out.save.ranked.tier, out.save.ranked.seedRaces, out.save.ranked.h2h], [1640, 4, 2, {}]);
  assert.deepEqual(out.save.ranked.season, { id: '2026-12', races: 0, peakTier: 4 });
  assert.equal(out.breakdown.seasonCoins, 3200);
  assert.equal(M.rankedK(out.save.ranked), 48);
  assert.equal(M.rollDay(out.save, '2026-12-02').save.ranked.rating, 1640, 'the next day changes nothing');
});

// ---- rated drivers and standings (3.3, 3.7) ---------------------------------------------------------------------

test('rated drivers: base + season form (±40, rivals ±20) + day form (±12), stateless; skill 0.60 at 1000, 16 points per 0.01', () => {
  let maxSeason = 0;
  let maxDay = 0;
  const days = range(400, 0).map((i) => addDays('2026-06-01', i));
  for (const d of AI.ROSTER) {
    const rival = AI.RIVAL_IDS.includes(d.id);
    const seen = new Set();
    for (const day of days) {
      const r = M.driverRating(d.id, day);
      const season = (M.fnv1a(`form:${day.slice(0, 7)}:${d.id}`) % (rival ? 41 : 81)) - (rival ? 20 : 40);
      const form = (M.fnv1a(`day:${day}:${d.id}`) % 25) - 12;
      assert.equal(r, d.rating + season + form, `${d.id} on ${day}`);
      assert.ok(Math.abs(season) <= (rival ? 20 : 40) && Math.abs(form) <= 12);
      maxSeason = Math.max(maxSeason, Math.abs(season));
      maxDay = Math.max(maxDay, Math.abs(form));
      seen.add(r);
    }
    assert.ok(seen.size > 10, `${d.id}: the rating moves from day to day`);
  }
  assert.equal(maxDay, 12);
  assert.equal(maxSeason, 40);
  assert.equal(M.driverRating('nobody', TODAY), 0);
  assert.equal(M.driverRating('ai:jun', TODAY), M.driverRating('jun', TODAY));
  assert.deepEqual([1000, 1016, 1160, 1320, 1640, 600, 2400].map((r) => M.skillOfRating(r)), [0.6, 0.61, 0.7, 0.8, 1, 0.45, 1.1]);
  const table = M.ratedDrivers(TODAY);
  assert.equal(table.length, 24);
  for (let i = 1; i < table.length; i++) assert.ok(table[i - 1].rating >= table[i].rating);
  assert.deepEqual(table.filter((d) => d.isRival).map((d) => d.id).sort(), [...AI.RIVAL_IDS].sort());
});

test('standings: 25 rows, the player placed by rating (ties: the AI ahead), next target, head-to-head, nemesis', () => {
  const s = rankedSave(2, { rating: 1284, tier: 2, races: 30, h2h: { jun: [1, 4], lux: [3, 3], nell: [0, 2] } });
  const rows = M.standings(s, TODAY);
  assert.equal(rows.length, 25);
  assert.deepEqual(rows.map((r) => r.rank), range(25));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].rating >= rows[i].rating);
  const me = rows.find((r) => r.isPlayer);
  assert.deepEqual([me.id, me.name, me.rating, me.tier, me.tierName, me.division], ['player', 'Player', 1284, 2, 'Surge', 0]);
  const above = rows[me.rank - 2];
  assert.equal(above.next, true);
  assert.equal(above.toGo, above.rating - 1284 + 1);
  assert.equal(rows.filter((r) => r.next).length, 1);
  assert.deepEqual(rows.find((r) => r.id === 'jun').h2h, [1, 4]);
  assert.deepEqual(M.nemesisOf(s), { id: 'jun', name: 'Jun Okabe', ahead: 1, behind: 4 }, 'most finishes ahead (at least 3) with a losing balance');
  assert.equal(rows.find((r) => r.id === 'jun').nemesis, true);
  assert.equal(M.nemesisOf(rankedSave(1, { h2h: { lux: [3, 3], nell: [0, 2] } })), null);
  // a tie goes to the AI
  const tied = rankedSave(1, { rating: rows[5].rating });
  const t = M.standings(tied, TODAY);
  assert.equal(t.find((r) => r.isPlayer).rank, 1 + t.filter((r) => !r.isPlayer && r.rating >= rows[5].rating).length);
  // above everyone
  const top = M.standings(rankedSave(1, { rating: 2000, tier: 5 }), TODAY);
  assert.deepEqual([top[0].isPlayer, top.some((r) => r.next)], [true, false]);
  // the view
  const v = M.rankedView(s, TODAY);
  assert.deepEqual([v.unlocked, v.rating, v.tier, v.tierName, v.label, v.K, v.rank, v.nextTarget.id, v.placement.done], [true, 1284, 2, 'Surge', 'Surge III', 24, me.rank, above.id, true]);
  const fresh = M.rankedView(rankedSave(1, { races: 2 }), TODAY);
  assert.deepEqual([fresh.tier, fresh.tierName, fresh.rung, fresh.label, fresh.K], [null, null, null, 'Placement 3 / 5', 80], 'the tier is hidden during placement');
  assert.equal(M.rankedView(saveWith({ L1E1: 1 }), TODAY).unlocked, false);
});

// ---- the race card (3.4) ----------------------------------------------------------------------------------------

test('race card: a pure function of save, date and car; races + 1 changes it; field, grid, deltas and format follow 3.4', () => {
  const base = rankedSave(3, { rating: 1284, tier: 2, peakTier: 2, promoPaid: 2 });
  let generated = 0;
  let layouts = 0;
  let twoLane = 0;
  let balanced = 0;
  const keys = new Set();
  const fields = new Set();
  for (let n = 0; n < 70; n++) {
    const s = M.clone(base);
    s.ranked.races = n;
    const opts = n % 7 === 0 ? {} : { parLap: 24 + (n % 9) };           // most cards skip the headless REF lap
    const card = M.rankedCard(s, TODAY, 'nib', opts);
    assert.equal(card.ok, true, `race ${n}`);
    assert.deepEqual(M.rankedCard(M.clone(s), TODAY, 'nib', opts), card, `race ${n}: the same save gives the same card`);
    assert.equal(card.n, n);
    assert.equal(card.seed, M.fnv1a(`ranked:${s.seed}:${n}`));
    assert.equal(card.K, M.rankedK(s.ranked));
    keys.add(card.track.key);
    fields.add(card.opponents.map((o) => o.id).join(','));

    // track
    if (card.track.kind === 'generated') {
      generated++;
      assert.match(card.track.key, /^gen:[0-9a-f]{8}$/);
      assert.equal(card.track.gen.tier, M.RANKED_GENERATOR_TIER[2]);
      assert.ok(M.RANKED_VENUES.includes(card.track.venue));
      assert.equal(card.track.spec.def.venue, card.track.venue);
      assert.equal(card.track.spec.def.gen.seed, card.track.gen.seed);
      const refTop = C.statsFromEffective(M.effectiveStatsFor('nib', card.aiLevels)).vTop;
      assert.ok(Math.abs(card.track.gen.vTopRef - refTop) <= 0.005, 'vTopRef = top speed of the class reference car, to 0.01');
    } else {
      layouts++;
      const p = M.parseSlotKey(card.track.slotKey);
      assert.ok(p && M.leagueUnlocked(s, p.def.league), `${card.track.slotKey} is unlocked for Time Attack`);
      assert.equal(card.track.lanes, p.def.lanes);
      assert.deepEqual(card.track.spec, { id: p.def.trackId, reverse: p.reverse, mirror: false });
    }

    // field: N nearest-9 drivers, five of them (three on two lanes), not all on one side if it can be helped
    const N = card.track.lanes <= 2 ? 3 : 5;
    if (N === 3) twoLane++;
    assert.equal(card.opponents.length, N);
    assert.equal(card.fieldSize, N + 1);
    const rated = M.ratedDrivers(TODAY);
    const near = rated.slice().sort((x, y) => Math.abs(x.rating - 1284) - Math.abs(y.rating - 1284)).slice(0, N + 4);
    const cutoff = Math.abs(near[near.length - 1].rating - 1284);
    for (const o of card.opponents) {
      assert.equal(o.r, M.driverRating(o.id, TODAY));
      assert.ok(Math.abs(o.r - 1284) <= cutoff, `${o.id} is one of the ${N + 4} nearest`);
      assert.equal(o.skill, M.skillOfRating(o.r));
      assert.equal(o.carId, AI.getDriver(o.id).cars.C);
      assert.deepEqual(o.levels, card.aiLevels);
    }
    assert.equal(new Set(card.opponents.map((o) => o.id)).size, N);
    const above = card.opponents.filter((o) => o.r > 1284).length;
    if (above > 0 && above < N) balanced++;
    else assert.ok(!near.some((d) => (above === 0 ? d.rating > 1284 : d.rating < 1284)), 'one-sided only when no candidate is on the other side');

    // grid: lowest rated on pole, highest last, the player by rating
    assert.equal(card.grid.length, N + 1);
    assert.equal(card.grid[card.playerGrid - 1], 'player');
    const ratingOf = (id) => (id === 'player' ? 1284 : card.opponents.find((o) => o.id === id).r);
    for (let i = 1; i < card.grid.length; i++) assert.ok(ratingOf(card.grid[i - 1]) <= ratingOf(card.grid[i]));
    for (const o of card.opponents) assert.equal(card.grid[o.gridSlot], o.id);

    // stakes and format
    assert.deepEqual(card.deltaByPos, M.deltaByPosition(1284, card.opponents.map((o) => o.r), card.K));
    assert.equal(card.laps, Math.min(8, Math.max(3, Math.round(90 / card.parLap))));
    assert.equal(card.nominalS, Math.round(card.laps * card.parLap + 3));
    assert.ok(card.laps >= 3 && card.laps <= 8);
    if (opts.parLap) assert.equal(card.parLap, opts.parLap);
    else assert.ok(card.parLap > 10 && card.parLap < 80, `REF lap ${card.parLap}`);
  }
  assert.ok(generated >= 20 && layouts >= 20, `${generated} generated, ${layouts} layouts of 70`);
  assert.ok(keys.size >= 40 && fields.size >= 30, 'races + 1 changes the track and the field');
  note(`race cards: 70 races → ${generated} generated tracks, ${layouts} layouts (${twoLane} on two lanes), ${keys.size} different tracks, ` +
    `${fields.size} different fields, ${balanced} with drivers on both sides of the player`);
});

test('race card: the car changes the opponents’ cars and level, never the seed, the drivers or the layout; recent layouts are skipped', () => {
  const s = rankedSave(5, { rating: 1420, tier: 3, peakTier: 3, promoPaid: 3, races: 33 });
  const owned = Object.keys(s.garage.cars);
  assert.ok(owned.length >= 3, `cars: ${owned.join(', ')}`);
  for (let n = 30; n < 44; n++) {
    s.ranked.races = n;
    const cards = owned.map((id) => M.rankedCard(s, TODAY, id, { parLap: 30 }));
    for (const c of cards) {
      assert.equal(c.ok, true);
      assert.equal(c.seed, cards[0].seed);
      assert.equal(c.raceSeed, cards[0].raceSeed);
      assert.equal(c.track.key, cards[0].track.key, 'same layout or generator seed');
      assert.deepEqual(c.opponents.map((o) => o.id), cards[0].opponents.map((o) => o.id), 'same drivers');
      assert.deepEqual(c.grid, cards[0].grid);
      assert.equal(c.classId, M.carDef(c.carId).classId);
      for (const o of c.opponents) assert.equal(M.carDef(o.carId).classId, c.classId, 'AI drivers use their car of the player’s class');
    }
  }
  // R2-META-01: every AI car copies the player's six levels exactly; aiLevel is the build's lap-equivalent level
  const up = M.clone(s);
  up.garage.cars.nib.up = { motor: 6, tires: 5, magnet: 2, brakes: 1, cap: 0, chassis: 1 };
  let upCard = M.rankedCard(up, TODAY, 'nib', { parLap: 30 });
  assert.deepEqual(upCard.aiLevels, [6, 5, 2, 1, 0, 1]);
  for (const o of upCard.opponents) assert.deepEqual(o.levels, [6, 5, 2, 1, 0, 1]);
  assert.equal(upCard.aiLevel, M.lapLevel([6, 5, 2, 1, 0, 1]));
  up.garage.cars.nib.up = { motor: 6, tires: 6, magnet: 0, brakes: 0, cap: 0, chassis: 0 };
  upCard = M.rankedCard(up, TODAY, 'nib', { parLap: 30 });
  assert.deepEqual(upCard.aiLevels, [6, 6, 0, 0, 0, 0]);
  assert.ok(Math.abs(upCard.aiLevel - 4) < 0.1, `Motor 6 + Tires 6 laps like a uniform level 4 (${upCard.aiLevel})`);
  // a layout that is in `recent` is not drawn again
  const few = rankedSave(1, { races: 0 });                                    // leagues 1 and 2: T1–T4 and their reverses
  let checked = 0;
  for (let n = 0; n < 40; n++) {
    few.ranked.races = n;
    few.ranked.recent = [];
    const card = M.rankedCard(few, TODAY, 'nib', { parLap: 25 });
    if (card.track.kind !== 'layout') continue;
    assert.match(card.track.slotKey, /^T[1-4]R?$/);
    few.ranked.recent = [card.track.key, 'T3'];
    const other = M.rankedCard(few, TODAY, 'nib', { parLap: 25 });
    assert.equal(other.track.kind, 'layout');
    assert.ok(other.track.key !== card.track.key && other.track.key !== 'T3', `${other.track.key} after ${card.track.key}`);
    assert.deepEqual(other.opponents.map((o) => o.id).sort(), card.opponents.map((o) => o.id).sort(), 'the field does not depend on which layout came up');
    checked++;
  }
  assert.ok(checked >= 10);
  // refusals
  assert.deepEqual(M.rankedCard(saveWith({ L1E1: 1 }), TODAY, 'nib'), { ok: false, reason: 'locked' });
  assert.deepEqual(M.rankedCard(s, TODAY, 'arclight').ok === false || !!s.garage.cars.arclight, true);
  assert.deepEqual(M.rankedCard(rankedSave(1), TODAY, 'glint'), { ok: false, reason: 'invalid_car' });
  // the day form of the opponents follows the date
  const d1 = M.rankedCard(s, TODAY, 'nib', { parLap: 30 });
  const d2 = M.rankedCard(s, addDays(TODAY, 1), 'nib', { parLap: 30 });
  assert.equal(d1.track.key, d2.track.key);
  assert.notDeepEqual(d1.opponents.map((o) => o.r), d2.opponents.map((o) => o.r));
});

test('race card on a two-lane track: three opponents from the seven nearest, a field of four (03 §12)', () => {
  const s = rankedSave(5, { rating: 1610, tier: 4, peakTier: 4, promoPaid: 4, races: 50 });
  let found = null;
  let tried = 0;
  for (let n = 50; n < 400 && !found; n++) {
    s.ranked.races = n;
    const card = M.rankedCard(s, TODAY, 'nib', { parLap: 28 });
    tried++;
    if (card.track.lanes <= 2) found = card;
  }
  assert.ok(found, `no two-lane track in ${tried} cards`);
  assert.deepEqual([found.opponents.length, found.fieldSize, found.grid.length, found.deltaByPos.length], [3, 4, 4, 4]);
  const rated = M.ratedDrivers(TODAY).slice().sort((a, b) => Math.abs(a.rating - 1610) - Math.abs(b.rating - 1610));
  const cutoff = Math.abs(rated[6].rating - 1610);
  for (const o of found.opponents) assert.ok(Math.abs(o.r - 1610) <= cutoff, `${o.id} is one of the seven nearest`);
  assert.deepEqual(found.deltaByPos, M.deltaByPosition(1610, found.opponents.map((o) => o.r), found.K));
  const race = C.createRace(M.rankedRaceConfig(s, found));
  assert.equal(race.snapshot().cars.length, 4);
  assert.equal(race.track.lanes, 2);
  const lost = M.rankedApply({ ...s, ranked: { ...s.ranked, races: found.n } }, { position: 4 }, M.rankedPending(found));
  assert.deepEqual([lost.summary.N, lost.summary.S, lost.summary.delta], [3, 0, found.deltaByPos[3]]);
  note(`two-lane card: ${found.track.key} (${found.track.kind}) after ${tried} cards; field ${found.opponents.map((o) => `${o.id} ${o.r}`).join(', ')}; deltas ${found.deltaByPos.join(' / ')}`);
});

test('race card → RaceConfig: the sim accepts it and puts the field on the card’s grid; the pending record fits 300 bytes', () => {
  const s = rankedSave(3, { rating: 1150, tier: 1, peakTier: 1, promoPaid: 1, races: 8 });
  let gen = null;
  let lay = null;
  for (let n = 8; n < 40 && !(gen && lay); n++) {
    s.ranked.races = n;
    const card = M.rankedCard(s, TODAY, 'nib');
    if (card.track.kind === 'generated' && !gen) gen = { card, save: M.clone(s) };
    if (card.track.kind === 'layout' && !lay) lay = { card, save: M.clone(s) };
  }
  for (const { card, save } of [gen, lay]) {
    const cfg = M.rankedRaceConfig(save, card, { resultId: 'r1' });
    assert.deepEqual([cfg.mode, cfg.laps, cfg.seed, cfg.meta.context, cfg.meta.nominalS], ['RACE', card.laps, card.raceSeed, 'ranked', card.nominalS]);
    assert.deepEqual([cfg.cars[0].id, cfg.cars[0].driver, cfg.cars[0].carId, cfg.cars[0].gridSlot], ['player', 'human:0', 'nib', card.playerGrid - 1]);
    assert.deepEqual(cfg.cars[0].stats, M.effectiveStats(save, 'nib', card.track.slotKey ? card.track.slotKey.replace(/R$/, '') : null));
    assert.deepEqual(cfg.cars.slice(1).map((c) => c.driver), card.opponents.map((o) => `ai:${o.id}`));
    for (const c of cfg.cars.slice(1)) assert.deepEqual([c.ai.assist, typeof c.ai.skill], [0, 'number'], 'pack assist off');
    for (const c of cfg.cars.slice(1)) {
      assert.deepEqual(c.stats, M.effectiveStatsFor(c.carId, M.levelArray(save.garage.cars.nib.up)), 'R2-META-01: the player’s six levels');
    }
    const race = C.createRace(cfg);
    const snap = race.snapshot();
    assert.equal(snap.cars.length, card.fieldSize);
    assert.equal(race.track.lanes, card.track.lanes);
    const order = snap.cars.slice().sort((a, b) => b.p - a.p).map((c) => c.id);
    assert.deepEqual(order, card.grid, 'grid order on the track = the card');
    // the REF lap behind the lap count is the real one
    const refStats = M.effectiveStatsFor('nib', card.aiLevels);
    if (card.track.kind === 'generated') {
      assert.equal(card.parLap, AI.refLap(race.track, refStats, { laps: 1 }).lap);
    } else {
      const table = M.refLaps(card.track.slotKey, 'C');
      assert.ok(card.parLap <= table.PL0 && card.parLap >= table.PL6);
    }
    const pending = M.rankedPending(card);
    assert.deepEqual(Object.keys(pending), ['n', 'R', 'K', 'opp', 'go', 'track']);
    assert.deepEqual([pending.n, pending.R, pending.K, pending.go, pending.track], [card.n, 1150, card.K, false, card.track.key]);
    assert.ok(JSON.stringify({ ...pending, go: false, ahead: undefined }).length <= 300, `${JSON.stringify(pending).length} bytes`);
  }
  assert.equal(M.RANKED_PENDING_KEY, 'voltline.ranked.pending');
  note(`cards run in the sim: generated ${gen.card.track.key} (${gen.card.track.lanes} lanes, REF lap ${gen.card.parLap} s, ${gen.card.laps} laps), ` +
    `layout ${lay.card.track.key} (REF lap ${lay.card.parLap} s, ${lay.card.laps} laps); pending record ${JSON.stringify(M.rankedPending(gen.card)).length} bytes`);
});

// ---- apply, forfeit, no contest (3.4) ---------------------------------------------------------------------------

test('apply through commitResult: rating by the card’s table, counters, head-to-head, placement reveal, promotion coins from the core', () => {
  let s = rankedSave(1);
  assert.deepEqual([s.ranked.recent, s.ranked.h2h, s.ranked.seedRaces, s.ranked.noContestDay, s.ranked.streak, s.ranked.bestScalp], [[], {}, 0, null, 0, { id: null, r: 0 }]);
  const start = s.wallet.coins;
  const positions = [1, 1, 2, 1, 1, 6, 3, 1];
  const log = [];
  for (let i = 0; i < positions.length; i++) {
    const card = M.rankedCard(s, TODAY, 'nib', { parLap: 25 });
    const pos = positions[i];
    const pending = { ...M.rankedPending(card), go: true, ahead: aheadFor(card, pos) };
    const out = M.commitResult(s, rankedResult(card, pos), { ...HOOKS, extra: { ranked: pending } });
    assert.equal(out.ok, true, out.reason);
    const sum = out.breakdown.ranked;
    const rk = out.save.ranked;
    assert.equal(sum.delta, card.deltaByPos[pos - 1], `race ${i + 1}: the card's table`);
    assert.deepEqual([sum.ratingBefore, sum.ratingAfter, rk.rating], [s.ranked.rating, s.ranked.rating + sum.delta, s.ranked.rating + sum.delta]);
    assert.deepEqual([sum.S, sum.N, sum.K, sum.position, sum.pairsExact, sum.forfeit], [6 - pos, 5, card.K, pos, true, false]);
    assert.equal(sum.E.toFixed(6), card.expected.toFixed(6));
    assert.deepEqual(sum.pairs.map((p) => [p.id, p.won]), card.opponents.map((o, k) => [o.id, k >= pos - 1]));
    assert.equal(rk.races, i + 1);
    assert.equal(rk.wins, positions.slice(0, i + 1).filter((p) => p === 1).length);
    assert.equal(rk.peak, Math.max(s.ranked.peak, rk.rating));
    assert.deepEqual(rk.recent, [...s.ranked.recent.filter((k) => k !== card.track.key), card.track.key].slice(-2));
    for (const o of card.opponents) {
      const was = s.ranked.h2h[o.id] || [0, 0];
      const won = !pending.ahead.includes(o.id);
      assert.deepEqual(rk.h2h[o.id], [was[0] + (won ? 1 : 0), was[1] + (won ? 0 : 1)]);
    }
    assert.equal(rk.streak, sum.delta > 0 ? s.ranked.streak + 1 : 0);
    assert.equal(rk.season.races, i + 1, 'one season race per commit (daily.seasonCount adds it, this module does not double it)');
    // placement: the stored tier stays 0 until the fifth race reveals it
    if (i < 4) {
      assert.deepEqual([rk.tier, rk.peakTier, sum.placement.done, sum.placement.revealed, out.breakdown.rankedPromoCoins], [0, 0, false, false, 0]);
      assert.equal(M.rankedView(out.save, TODAY).tier, null);
    } else if (i === 4) {
      assert.equal(sum.placement.revealed, true);
      assert.equal(rk.tier, M.tierOf(rk.rating));
      assert.ok(rk.tier >= 1, `after four wins and a second place the rating is ${rk.rating}`);
      const promo = range(rk.tier).reduce((n, t) => n + M.RANKED_PROMO[t], 0);
      assert.equal(out.breakdown.rankedPromoCoins, promo, 'the core pays every tier reached, once');
      assert.equal(rk.promoPaid, rk.tier);
      assert.ok(out.notifications.some((x) => x.type === 'rankedPlaced' && x.tier === rk.tier));
    } else {
      assert.equal(rk.tier, M.tierOf(rk.rating, s.ranked.tier), 'afterwards the tier moves with the buffer');
    }
    assert.equal(out.breakdown.purse, M.rankedPurse(s.ranked.tier, card.nominalS), 'the purse uses the tier before the race');
    log.push(`${pos === 1 ? 'P1' : `P${pos}`} ${sum.delta > 0 ? '+' : ''}${sum.delta}`);
    s = out.save;
  }
  assert.ok(s.wallet.coins > start);
  assert.ok(s.ranked.bestScalp.id && s.ranked.bestScalp.r > 0);
  assert.equal(s.ranked.bestScalp.r, Math.max(...Object.keys(s.ranked.h2h).map(() => s.ranked.bestScalp.r)));
  assert.deepEqual(M.normaliseSave(s, { today: TODAY }).fixes, [], 'the save needs no repair afterwards');
  note(`placement run from 1000: ${log.join(', ')} → rating ${s.ranked.rating}, ${M.rungOf(s.ranked.rating, s.ranked.tier).label}, peak ${s.ranked.peak}`);
});

test('apply: the hook rebuilds the card when no pending record is passed; finishing orders; the pure rankedApply agrees', () => {
  const s = rankedSave(2, { rating: 1284, tier: 2, peakTier: 2, promoPaid: 2, races: 25 });
  const card = M.rankedCard(s, TODAY, 'nib', { parLap: 25 });
  const pos = 3;
  // 1. nothing passed: the hook rebuilds the card from the save and assumes the higher-rated drivers are ahead
  let out = M.commitResult(s, rankedResult(card, pos), HOOKS);
  assert.equal(out.ok, true);
  assert.deepEqual([out.breakdown.ranked.delta, out.breakdown.ranked.rebuilt, out.breakdown.ranked.pairsExact], [card.deltaByPos[pos - 1], true, false]);
  assert.deepEqual(out.breakdown.ranked.pairs.filter((p) => !p.won).map((p) => p.id), card.opponents.slice(0, 2).map((o) => o.id));
  // 2. the finishing order of every car: the player beat the two best and lost to the two worst and one more
  const order = [card.opponents[4].id, `ai:${card.opponents[3].id}`, 'player', card.opponents[0].id, card.opponents[1].id, card.opponents[2].id];
  out = M.commitResult(s, rankedResult(card, pos), { ...HOOKS, extra: { ranked: { ...M.rankedPending(card), order } } });
  assert.deepEqual(out.breakdown.ranked.pairs.filter((p) => !p.won).map((p) => p.id).sort(), [card.opponents[3].id, card.opponents[4].id].sort());
  assert.deepEqual([out.breakdown.ranked.delta, out.breakdown.ranked.pairsExact, out.breakdown.ranked.rebuilt], [card.deltaByPos[pos - 1], true, false]);
  assert.deepEqual(out.save.ranked.bestScalp, { id: card.opponents[0].id, r: card.opponents[0].r });
  // 3. the pure function gives the same ladder (it counts the season race itself)
  const pure = M.rankedApply(s, { position: pos }, { ...M.rankedPending(card), order });
  assert.equal(pure.ok, true);
  assert.deepEqual(pure.save.ranked, out.save.ranked);
  assert.deepEqual({ ...pure.summary, rebuilt: false }, out.breakdown.ranked);
  assert.equal(s.ranked.races, 25, 'the input save is untouched');
  assert.deepEqual(M.rankedApply(s, { position: 1 }, { opp: [] }), { ok: false, reason: 'bad_pending', save: s, summary: null });
  // nemesis beaten is called out
  const n = M.clone(s);
  n.ranked.h2h = { [card.opponents[0].id]: [0, 3] };
  const beat = M.rankedApply(n, { position: 1 }, { ...M.rankedPending(M.rankedCard(n, TODAY, 'nib', { parLap: 25 })), ahead: [] });
  assert.equal(beat.summary.nemesisBeaten, true);
  assert.equal(beat.summary.win, true);
  // rating floor
  const low = rankedSave(1, { rating: 610, races: 40 });
  const lowCard = M.rankedCard(low, TODAY, 'nib', { parLap: 25 });
  const lost = M.rankedApply(low, { position: 6 }, M.rankedPending(lowCard));
  assert.ok(lost.summary.delta <= -1);
  assert.equal(lost.save.ranked.rating, Math.max(600, 610 + lost.summary.delta));
  assert.ok(lost.save.ranked.rating >= 600);
  // a demotion needs more than the buffer
  const edge = rankedSave(2, { rating: 1105, tier: 1, peakTier: 1, promoPaid: 1, races: 40 });
  const eCard = M.rankedCard(edge, TODAY, 'nib', { parLap: 25 });
  const drop = M.rankedApply(edge, { position: 6 }, M.rankedPending(eCard));
  assert.ok(drop.save.ranked.rating < 1100 && drop.save.ranked.rating >= 1070);
  assert.deepEqual([drop.save.ranked.tier, drop.summary.demoted, drop.summary.tierAfter, drop.summary.divAfter], [1, false, 1, 0]);
});

test('forfeit and boot: last place without a result or coins; one "no contest" a day, then forfeits', () => {
  const s = rankedSave(2, { rating: 1284, tier: 2, peakTier: 2, promoPaid: 2, races: 25, streak: 3 });
  const card = M.rankedCard(s, TODAY, 'nib', { parLap: 25 });
  const pending = { ...M.rankedPending(card), go: true };
  const f = M.rankedForfeit(s, pending);
  assert.equal(f.ok, true);
  assert.deepEqual([f.summary.S, f.summary.forfeit, f.summary.delta, f.summary.position], [0, true, card.deltaByPos[5], 6]);
  assert.deepEqual([f.save.ranked.rating, f.save.ranked.races, f.save.ranked.wins, f.save.ranked.streak], [1284 + card.deltaByPos[5], 26, 0, 0]);
  assert.deepEqual([f.save.wallet, f.save.stats, f.save.commits, f.save.ranked.season.races], [s.wallet, s.stats, s.commits, s.ranked.season.races], 'no coins, no stats, no result, no season race');
  for (const o of card.opponents) assert.deepEqual(f.save.ranked.h2h[o.id], [0, 1]);
  assert.deepEqual(f.save.ranked.recent, [card.track.key]);
  assert.notDeepEqual(M.rankedCard(f.save, TODAY, 'nib', { parLap: 25 }).seed, card.seed, 'the next race is another one');

  // boot with a pending key
  assert.deepEqual(M.rankedResume(s, null, TODAY), { action: 'none', save: s, summary: null });
  assert.equal(M.rankedResume(s, { ...pending, go: false }, TODAY).action, 'discard');
  assert.equal(M.rankedResume(s, { go: true, opp: 'junk' }, TODAY).action, 'discard');
  assert.equal(M.rankedResume(s, { ...pending, n: 24 }, TODAY).action, 'discard', 'a key left over from an earlier race');
  const first = M.rankedResume(s, pending, TODAY);
  assert.deepEqual([first.action, first.save.ranked.races, first.save.ranked.rating, first.save.ranked.noContestDay], ['no_contest', 25, 1284, TODAY]);
  assert.deepEqual(M.rankedCard(first.save, TODAY, 'nib', { parLap: 25 }), card, 'the same card returns');
  assert.equal(M.rankedView(first.save, TODAY).noContestUsed, true);
  const second = M.rankedResume(first.save, pending, TODAY);
  assert.deepEqual([second.action, second.save.ranked.races, second.summary.delta], ['forfeit', 26, card.deltaByPos[5]]);
  const nextDay = M.rankedResume(first.save, pending, addDays(TODAY, 1));
  assert.deepEqual([nextDay.action, nextDay.save.ranked.noContestDay], ['no_contest', addDays(TODAY, 1)], 'a new day forgives one again');
});

test('convergence with the statistical model of 3.5: medians after 30 races near the table', () => {
  // race time = 90 / (0.86 + 0.14 skill) + 1.3 s of noise; field = five of the nine nearest rated drivers
  const rated = M.ratedDrivers(TODAY).map((d) => ({ r: d.rating, skill: d.skill }));
  const table = { 0.6: [989, 1002, 1002, 1000], 0.8: [1211, 1286, 1304, 1313], 1.0: [1372, 1558, 1620, 1646] };
  const rows = [];
  for (const skill of [0.6, 0.8, 1.0]) {
    const rng = mulberry32(Math.round(skill * 1000));
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
    const time = (sk) => 90 / (0.86 + 0.14 * sk) + 1.3 * gauss();
    const at = { 5: [], 15: [], 30: [], 60: [] };
    for (let p = 0; p < 300; p++) {
      let R = 1000;
      const rk = { races: 0, seedRaces: 0 };
      for (let n = 1; n <= 60; n++) {
        const near = rated.slice().sort((a, b) => Math.abs(a.r - R) - Math.abs(b.r - R)).slice(0, 9);
        const field = rng.shuffle(near).slice(0, 5);
        const mine = time(skill);
        const S = field.filter((o) => time(o.skill) > mine).length;
        R = Math.max(600, R + M.ratingDelta(R, field.map((o) => o.r), S, M.rankedK(rk)));
        rk.races = n;
        if (at[n]) at[n].push(R);
      }
    }
    const med = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const got = [5, 15, 30, 60].map((n) => med(at[n]));
    rows.push(`skill ${skill.toFixed(2)}: ${got.join(' / ')} (design ${table[skill].join(' / ')})`);
    assert.ok(Math.abs(got[2] - table[skill][2]) <= 40, `skill ${skill}: median after 30 races ${got[2]}, design ${table[skill][2]}`);
    assert.ok(Math.abs(got[3] - table[skill][3]) <= 40, `skill ${skill}: median after 60 races ${got[3]}, design ${table[skill][3]}`);
  }
  for (const r of rows) note(`convergence, median rating after 5 / 15 / 30 / 60 races, ${r}`);
});

test('save: the additive ranked and versus keys merge, repair and survive a round trip', () => {
  const d = M.defaultSave({ today: TODAY, seed: 5 });
  assert.deepEqual([d.ranked.recent, d.ranked.h2h, d.ranked.seedRaces, d.ranked.noContestDay, d.ranked.streak, d.ranked.bestScalp, d.versus.last],
    [[], {}, 0, null, 0, { id: null, r: 0 }, {}]);
  assert.deepEqual(M.normaliseSave(M.clone(d), { today: TODAY }).fixes, []);
  const s = rankedSave(2, { rating: 1305, tier: 2, races: 31, recent: ['T3', 'gen:9f31c2aa'], h2h: { mika: [3, 1] }, seedRaces: 1,
    noContestDay: '2026-12-14', streak: 2, bestScalp: { id: 'sable', r: 1462 } });
  s.versus.last = M.normaliseVersusSetup(s, { slotKey: 'T2', series: 5 });
  const round = M.normaliseSave(JSON.parse(JSON.stringify(s)), { today: TODAY });
  assert.deepEqual(round.fixes, []);
  assert.deepEqual(round.save.ranked, s.ranked);
  assert.deepEqual(round.save.versus, s.versus);
  // an old save without the keys gets them
  const old = M.clone(s);
  for (const k of ['recent', 'h2h', 'seedRaces', 'noContestDay', 'streak', 'bestScalp']) delete old.ranked[k];
  delete old.versus.last;
  const merged = M.normaliseSave(old, { today: TODAY }).save;
  assert.deepEqual([merged.ranked.recent, merged.ranked.h2h, merged.ranked.bestScalp, merged.versus.last], [[], {}, { id: null, r: 0 }, {}]);
  // damage is repaired key by key
  const bad = M.clone(s);
  Object.assign(bad.ranked, { rating: 12.7, tier: 9, streak: -3, seedRaces: 7, noContestDay: 'yesterday', recent: ['T1', 5, 'T2', 'T3'],
    h2h: { mika: [3, 1], ghost: [1, 1], jun: 'x', lux: [1, -1] }, bestScalp: { id: 'nobody', r: 5 } });
  bad.versus.last = { slotKey: 'T99', classId: 'S', series: 4, cars: ['arclight'] };
  bad.versus.p1Wins = -2;
  const fixed = M.normaliseSave(bad, { today: TODAY });
  assert.deepEqual([fixed.save.ranked.rating, fixed.save.ranked.tier, fixed.save.ranked.streak, fixed.save.ranked.seedRaces, fixed.save.ranked.noContestDay],
    [600, 5, 0, 2, null]);
  assert.deepEqual([fixed.save.ranked.recent, fixed.save.ranked.h2h, fixed.save.ranked.bestScalp], [['T2', 'T3'], { mika: [3, 1] }, { id: null, r: 0 }]);
  assert.deepEqual([fixed.save.versus.p1Wins, fixed.save.versus.last.slotKey, fixed.save.versus.last.classId, fixed.save.versus.last.series], [0, 'T1', 'C', 3]);
  assert.ok(fixed.fixes.length >= 8, fixed.fixes.join('; '));
});

// ---- Daily Challenge (6) ----------------------------------------------------------------------------------------

test('daily conditions: second seed stream, fixed draw order, identical on every call; 02’s draws are untouched', () => {
  const venues = {};
  const grips = {};
  const days = range(365, 0).map((i) => addDays('2026-01-01', i));
  for (const day of days) {
    const c = M.dailyConditions(day);
    // the rule, re-derived here from the stream
    const rng = mulberry32(M.fnv1a(`voltline-daily-cond-${day}`));
    const venue = ['workshop', 'arcade', 'rooftop', 'canyon', 'icecave'][Math.floor(rng.next() * 5)];
    const u = rng.next();
    const grip = venue === 'icecave' ? (u < 0.6 ? [0.86, 'Frost'] : [0.93, 'Cold']) : (u < 0.7 ? [1, 'Clean'] : [0.93, 'Dusty']);
    assert.deepEqual([c.venue, c.grip, c.gripName, c.twist, c.rules], [venue, grip[0], grip[1], 'none', {}], day);
    assert.deepEqual(M.dailyConditions(day), c);
    const spec = M.dailySpec(day);
    assert.deepEqual(JSON.parse(JSON.stringify(spec.conditions)), c, 'the conditions ride on dailySpec');
    venues[c.venue] = (venues[c.venue] || 0) + 1;
    grips[c.gripName] = (grips[c.gripName] || 0) + 1;
  }
  for (const v of M.DAILY_VENUES) assert.ok(venues[v] > 45 && venues[v] < 105, `${v}: ${venues[v]} of 365`);
  assert.ok(grips.Clean > grips.Dusty && grips.Frost > grips.Cold, JSON.stringify(grips));
  assert.equal(M.dailyConditions('not a day'), null);
  assert.equal(M.DAILY_TWISTS_ENABLED, false, 'twists are a cut stretch item');
  // 02's own draws do not move when the conditions are switched off and on again
  const withCond = M.dailySpec('2026-12-09');
  M.registerDailyConditions(null);
  try {
    const bare = M.dailySpec('2026-12-09');
    assert.equal(bare.conditions, null);
    assert.deepEqual([bare.trackSeed, bare.classId, bare.carId, bare.raceSeed, bare.mode], [withCond.trackSeed, withCond.classId, withCond.carId, withCond.raceSeed, withCond.mode]);
  } finally { M.registerDailyConditions(M.dailyConditions); }
  assert.deepEqual(JSON.parse(JSON.stringify(M.dailySpec('2026-12-09').conditions)), M.dailyConditions('2026-12-09'));
  note(`daily conditions over 2026: venues ${M.DAILY_VENUES.map((v) => `${v} ${venues[v]}`).join(', ')}; grip ${Object.entries(grips).map(([k, n]) => `${k} ${n}`).join(', ')}`);
});

test('daily track: generated from the day’s seed with venue and grip applied, the same on every build; ghost links resolve through it', () => {
  const hashes = new Set();
  let lanes = {};
  for (const day of range(24, 0).map((i) => addDays('2026-12-01', i))) {
    const info = M.dailyTrackInfo(day);
    const spec = M.dailySpec(day);
    assert.equal(info.ok, true);
    assert.equal(info.kind, 'generated', `${day}: the generator ships`);
    assert.deepEqual([info.venue, info.trackGrip], [spec.conditions.venue, spec.conditions.grip]);
    assert.deepEqual([info.track.venue, info.track.trackGrip, info.track.def.venue], [info.venue, info.trackGrip, info.venue]);
    assert.deepEqual([info.gen.seed, info.gen.tier], [spec.trackSeed, { C: 3, B: 5, A: 7, S: 9 }[spec.classId]]);
    assert.ok(Math.abs(info.gen.vTopRef - C.statsFromEffective(spec.loaner.stats).vTop) <= 0.005, 'vTopRef = the loaner’s top speed');
    // built again from scratch: the same track
    const def = C.generateTrackDef({ seed: spec.trackSeed, tier: info.gen.tier, vTopRef: info.gen.vTopRef });
    def.venue = info.venue;
    def.trackGrip = info.trackGrip;
    assert.equal(G.trackHash(C.compileTrack(def)), G.trackHash(info.track), day);
    assert.equal(M.dailyTrack(day), info.track);
    assert.equal(M.dailyTrackInfo(day), info, 'cached');
    hashes.add(G.trackHash(info.track));
    lanes[info.lanes] = (lanes[info.lanes] || 0) + 1;
  }
  assert.equal(hashes.size, 24, 'a different track every day');
  assert.deepEqual(M.dailyTrackInfo('2026-13-45'), { ok: false, reason: 'invalid' });
  assert.equal(M.dailyTrack('nope'), null);
  assert.deepEqual(M.dailyRaceRules('2026-12-09'), {});
  // a Daily ghost link carries no track bytes: the date regenerates the track
  const day = '2026-12-14';
  const track = M.dailyTrack(day);
  const v = 30;
  const count = Math.ceil((track.laneLen[1] / v + 1) / C.DT) + 4;
  const t = [];
  const p = [];
  for (let i = 0; i < count; i++) { t.push((i - 1) * C.DT); p.push(G.progressAtLaneDist(track, 1, v * (i - 1) * C.DT)); }
  const lap = G.buildTrace(track, { t, p, t0: 0, T: track.laneLen[1] / v, pLine: 0, startLane: 1, events: [] });
  assert.ok(lap.ok, lap.why);
  const spec = M.dailySpec(day);
  const enc = G.lapPayload(lap.trace, { track, carId: spec.carId, levels: 3, dayKey: day, daily: true, seed: 1, name: 'Ana' });
  assert.ok(enc.ok, enc.detail);
  const ok = G.validate(enc.payload, { dailyTrack: M.dailyTrack });
  assert.ok(ok.ok, `${ok.reason} ${ok.detail}`);
  assert.equal(ok.track, track);
  assert.equal(G.validate(enc.payload).reason, 'track_mismatch', 'without the resolver the track is unknown');
  const other = G.lapPayload(lap.trace, { track, carId: spec.carId, levels: 3, dayKey: addDays(day, 1), daily: true, seed: 1, name: 'Ana' });
  assert.equal(G.validate(other.payload, { dailyTrack: M.dailyTrack }).reason, 'track_mismatch', 'the same lap claimed for another day');
  note(`daily tracks, 24 days of December 2026: all generated, lanes ${JSON.stringify(lanes)}`);
});

test('daily points (6.2): 1000 = REF, clamp 0–1100, −50 per place, 300 + 60 per lap survived', () => {
  const ref = { parLap: 27.0, parTime: 100, edgeScore: 9000, rushCount: 40 };
  assert.equal(M.dailyPoints('TA', { bestLap: 27.0 }, ref), 1000);
  assert.equal(M.dailyPoints('TA', { bestLap: 27.412 }, ref), 985);
  assert.equal(M.dailyPoints('TA', { bestLap: 26.68 }, ref), 1012);
  assert.equal(M.dailyPoints('TA', { bestLap: 20 }, ref), 1100, 'clamped');
  assert.equal(M.dailyPoints('TA', { bestLap: 0 }, ref), 0);
  assert.deepEqual([1, 2, 3, 6].map((position) => M.dailyPoints('RACE', { position, fieldSize: 6, totalTime: 104 }, ref)), [962, 912, 862, 712]);
  assert.equal(M.dailyPoints('RACE', { position: 1, fieldSize: 6, totalTime: 80 }, ref), 1100);
  assert.equal(M.dailyPoints('RACE', { position: 6, fieldSize: 6, totalTime: 400 }, ref), 0);
  // ELIM: field of 6 → 5 laps; the first car out leaves at the end of lap 1
  assert.deepEqual([6, 5, 4, 3, 2].map((position) => M.dailyPoints('ELIM', { position, fieldSize: 6, totalTime: 60, eliminated: true }, ref)), [300, 360, 420, 480, 540]);
  assert.equal(M.dailyPoints('ELIM', { position: 1, fieldSize: 6, totalTime: 104, eliminated: false }, ref), 962, 'the winner scores as in a race');
  assert.equal(M.dailyPoints('ELIM', { position: 4, fieldSize: 4, totalTime: 30 }, ref), 300, 'no flag: any place but first was eliminated');
  assert.equal(M.dailyPoints('EDGE', { edgeScore: 9000 }, ref), 1000);
  assert.equal(M.dailyPoints('EDGE', { edgeScore: 6480 }, ref), 720);
  assert.equal(M.dailyPoints('EDGE', { edgeScore: 12340 }, ref), 1100);
  assert.equal(M.dailyPoints('RUSH', { overtakes: 31 }, ref), 775);
  assert.equal(M.dailyPoints('RUSH', { overtakes: 0 }, ref), 0);
  // nothing to compare against, or nothing finished
  assert.equal(M.dailyPoints('TA', { bestLap: 27 }, null), 0);
  assert.equal(M.dailyPoints('RACE', { position: 1, totalTime: 90 }, {}), 0);
  assert.equal(M.dailyPoints('TA', { bestLap: 27, finished: false }, ref), 0);
  assert.equal(M.dailyPoints('DUEL', { position: 1 }, ref), 0);
});

test('daily record: points of the best result, the first try stored once and honestly, conditions for the calendar', () => {
  const taDay = range(14, 0).map((i) => addDays(TODAY, i)).find((d) => M.dailySpec(d).mode === 'TA');
  const play = (save, tier, over = {}) => M.commitResult(save, dailyRun(taDay, tier, over), { today: taDay, extra: { dailyRef: REF } });
  // attempt 1 finished with silver
  let s = dailySave(taDay);
  s = M.dailyAttemptStart(s, taDay).save;
  let out = play(s, 2);
  let rec = out.save.daily.records[taDay];
  const p2 = M.dailyPoints('TA', { bestLap: 31.2 }, REF);              // daily-helpers' silver lap (R2-META-04)
  assert.deepEqual([rec.attempts, rec.tier, rec.points, rec.first], [1, 2, p2, { finished: true, tier: 2, points: p2 }]);
  assert.deepEqual(rec.conditions, { venue: M.dailyConditions(taDay).venue, grip: M.dailyConditions(taDay).gripId, twist: 'none' });
  assert.deepEqual([out.breakdown.daily.points, out.breakdown.daily.bestPoints, out.breakdown.daily.first, out.breakdown.daily.newBestLap], [p2, p2, rec.first, true]);
  // attempt 2 is worse: nothing moves; attempt 3 is gold: points follow the best, the first try stays
  s = M.dailyAttemptStart(out.save, taDay).save;
  out = play(s, 0);
  rec = out.save.daily.records[taDay];
  assert.deepEqual([rec.attempts, rec.points, rec.first.tier, out.breakdown.daily.newBestLap, out.breakdown.daily.points], [2, p2, 2, false, M.dailyPoints('TA', { bestLap: 33 }, REF)]);
  s = M.dailyAttemptStart(out.save, taDay).save;
  out = play(s, 3);
  rec = out.save.daily.records[taDay];
  const p3 = M.dailyPoints('TA', { bestLap: 29.9 }, REF);
  assert.deepEqual([rec.attempts, rec.tier, rec.points, rec.first, out.breakdown.daily.newBestLap], [3, 3, p3, { finished: true, tier: 2, points: p2 }, true]);
  assert.deepEqual(M.normaliseSave(out.save, { today: taDay }).fixes, []);
  assert.deepEqual(M.dailyHistory(out.save)[0].first, rec.first, 'the calendar sees the extras');

  // attempt 1 was quit: the first try is "none" for good
  s = M.dailyAttemptStart(dailySave(taDay), taDay).save;         // started, never finished
  s = M.dailyAttemptStart(s, taDay).save;
  out = play(s, 3);
  rec = out.save.daily.records[taDay];
  assert.deepEqual([rec.attempts, rec.first, rec.points], [2, { finished: false, tier: 0, points: 0 }, p3]);
  out = play(M.dailyAttemptStart(out.save, taDay).save, 3, { lapTimes: [29, 29, 29], bestLap: 29 });
  assert.deepEqual(out.save.daily.records[taDay].first, { finished: false, tier: 0, points: 0 });
  assert.equal(out.save.daily.records[taDay].points, M.dailyPoints('TA', { bestLap: 29 }, REF));
  // a stale daily result leaves no extras
  const stale = M.commitResult(dailySave(addDays(taDay, 5)), dailyRun(taDay, 3), { today: addDays(taDay, 5), extra: { dailyRef: REF } });
  assert.equal(stale.breakdown.daily.points, undefined);
});

test('daily share text (6.4): byte for byte for every mode', () => {
  const spec = (mode, carName, dayKey = '2026-12-09') => ({ mode, carName, dayKey });
  const site = { siteUrl: 'https://volt.example/game/', name: 'Josiah' };
  const name64 = G.toBase64Url(G.utf8Encode('Josiah'));
  assert.equal(name64, 'Sm9zaWFo');
  // the design's own example
  assert.equal(
    M.dailyShareText({ mode: 'TA', best: 27.412, tier: 3, attempts: 4, points: 1012, first: { finished: true, tier: 2, points: 990 } }, spec('TA', 'Cathode'), { ...site, payload: 'AQIB' }),
    'Voltline Daily 2026-12-09 | TA | Cathode | 27.412 | Gold\nTry 4 | 1012 pts | first try: Silver\nhttps://volt.example/game/#g=AQIB');
  assert.equal(
    M.dailyShareText({ mode: 'TA', best: 63.5, tier: 0, attempts: 1, points: 870, first: { finished: true, tier: 0, points: 870 } }, spec('TA', 'Nib'), { ...site, payload: 'AQIB' }),
    'Voltline Daily 2026-12-09 | TA | Nib | 1:03.500 | No medal\nTry 1 | 870 pts | first try\nhttps://volt.example/game/#g=AQIB');
  assert.equal(
    M.dailyShareText({ mode: 'RACE', best: 1, bestTime: 103.21, tier: 3, attempts: 2, points: 1050, first: { finished: false, tier: 0, points: 0 } }, spec('RACE', 'Filament', '2026-12-08'), site),
    `Voltline Daily 2026-12-08 | RACE | Filament | P1 1:43.2 | Gold\nTry 2 | 1050 pts | first try: none\nhttps://volt.example/game/#d=2026-12-08.1050.${name64}`);
  assert.equal(
    M.dailyShareText({ mode: 'ELIM', best: 3, bestTime: 58.04, tier: 1, attempts: 3, points: 480, first: { finished: true, tier: 0, points: 300 } }, spec('ELIM', 'Anvil', '2026-12-11'), site),
    `Voltline Daily 2026-12-11 | ELIM | Anvil | P3 0:58.0 | Bronze\nTry 3 | 480 pts | first try: No medal\nhttps://volt.example/game/#d=2026-12-11.480.${name64}`);
  assert.equal(
    M.dailyShareText({ mode: 'EDGE', best: 12340, tier: 2, attempts: 5, points: 1100, first: { finished: true, tier: 1, points: 600 } }, spec('EDGE', 'Glint'), site),
    `Voltline Daily 2026-12-09 | EDGE | Glint | 12,340 | Silver\nTry 5 | 1100 pts | first try: Bronze\nhttps://volt.example/game/#d=2026-12-09.1100.${name64}`);
  assert.equal(
    M.dailyShareText({ mode: 'RUSH', best: 31, tier: 2, attempts: 1, points: 775 }, spec('RUSH', 'Arclight', '2026-12-10'), { siteUrl: 'https://volt.example/game/#old', name: 'Zoë' }),
    `Voltline Daily 2026-12-10 | RUSH | Arclight | 31 passes | Silver\nTry 1 | 775 pts | first try\nhttps://volt.example/game/#d=2026-12-10.775.${G.toBase64Url(G.utf8Encode('Zoë'))}`);
  // without a site: two lines; a TA day without a stored ghost falls back to the #d= link
  assert.equal(M.dailyShareText({ mode: 'EDGE', best: 999, tier: 0, attempts: 1, points: 111 }, spec('EDGE', 'Nib')), 'Voltline Daily 2026-12-09 | EDGE | Nib | 999 | No medal\nTry 1 | 111 pts | first try');
  assert.ok(M.dailyShareText({ mode: 'TA', best: 27, tier: 1, attempts: 1, points: 1000 }, spec('TA', 'Nib'), site).endsWith(`#d=2026-12-09.1000.${name64}`));
  // formats
  assert.deepEqual([M.formatLapTime(9.0004), M.formatLapTime(59.9996), M.formatLapTime(125.25)], ['9.000', '1:00.000', '2:05.250']);
  assert.deepEqual([M.formatRaceTime(103.25), M.formatRaceTime(59.96), M.formatRaceTime(7)], ['1:43.3', '1:00.0', '0:07.0']);
  // with a real record from a commit and the real spec
  const day = range(14, 0).map((i) => addDays(TODAY, i)).find((d) => M.dailySpec(d).mode === 'TA');
  const out = M.commitResult(M.dailyAttemptStart(dailySave(day), day).save, dailyRun(day, 3), { today: day, extra: { dailyRef: REF } });
  const text = M.dailyShareText(out.save.daily.records[day], M.dailySpec(day), { ...site, payload: 'AQIBxyz' });
  assert.equal(text, `Voltline Daily ${day} | TA | ${M.dailySpec(day).carName} | 29.900 | Gold\nTry 1 | ${M.dailyPoints('TA', { bestLap: 29.9 }, REF)} pts | first try\nhttps://volt.example/game/#g=AQIBxyz`);

  // the #d= link
  const link = M.dailyLink('https://volt.example/game/', '2026-12-08', 1050, 'Josiah');
  assert.equal(link, `https://volt.example/game/#d=2026-12-08.1050.${name64}`);
  assert.deepEqual(M.parseDailyLink(link), { dayKey: '2026-12-08', points: 1050, name: 'Josiah' });
  assert.deepEqual(M.parseDailyLink(`2026-12-08.7.${G.toBase64Url(G.utf8Encode('Zoë Å'))}`), { dayKey: '2026-12-08', points: 7, name: 'Zoë Å' });
  assert.deepEqual(M.parseDailyLink('https://x.test/?a=1&d=2026-12-08.1100.&b=2'), { dayKey: '2026-12-08', points: 1100, name: '' });
  assert.deepEqual(M.parseDailyLink('https://x.test/?d=2026-12-08.9999.'), { dayKey: '2026-12-08', points: 1100, name: '' }, 'points are clamped');
  for (const junk of ['', 'https://volt.example/game/', '#d=2026-13-40.5.QQ', '#d=2026-12-08', '#d=2026-12-08.x.QQ', '#d=2026-12-08.5.!!', '#d=2026-12-08.99999.QQ',
    '#g=AQIB', null]) {
    assert.equal(M.parseDailyLink(junk), null, String(junk));
  }
  assert.deepEqual(M.dailyLinkBanner({ dayKey: '2026-12-08', points: 1012, name: 'Ana' }, '2026-12-08'), { sameDay: true, text: 'Beat Ana: 1012 pts' });
  assert.deepEqual(M.dailyLinkBanner({ dayKey: '2026-12-08', points: 1012, name: '' }, '2026-12-09'),
    { sameDay: false, text: 'A friend\'s challenge was for 2026-12-08. Try today\'s Daily instead.' });
});

// ---- Time Attack pace ghosts (4.3) ------------------------------------------------------------------------------

test('pace ghosts: every medal has a roster driver whose retimed lap crosses the line exactly on the medal time', () => {
  // faces: bronze / silver from the home league's regulars, gold its rival, volt the Champion (league 6: 4.3's list)
  const names = (slot) => ['bronze', 'silver', 'gold', 'volt'].map((m) => G.paceGhostFace(slot, m).name);
  assert.deepEqual(names('T11'), ['Teo Marchetti', 'Priya Kestrel', 'Ansel Rook', 'Cas Halloran']);
  assert.deepEqual([G.paceGhostFace('T1', 'gold').name, G.paceGhostFace('T6R', 'gold').name, G.paceGhostFace('T9', 'gold').name], ['Pip Tamsin', 'Jun Okabe', 'Freya Isdal']);
  assert.deepEqual(names('gen:9f31c2aa'), names('T5'), 'generated tracks use league 3’s faces');
  assert.deepEqual(['bronze', 'silver', 'gold', 'volt'].map((m) => [G.paceGhostFace('T3', m).level, G.paceGhostFace('T3', m).skill]), [[0, 0.47], [0, 0.79], [3, 1], [6, 1.1]]);
  assert.equal(G.paceGhostFace('T1', 'platinum'), null);
  assert.deepEqual(['C', 'B', 'A', 'S'].map((c) => G.paceGhostFace('T1', 'gold').carOf(c)), ['C', 'B', 'A', 'S'].map((c) => M.CLASSES[c].refCar));
  for (const slot of ['T1', 'T4', 'T8', 'T10']) {
    const pool = AI.leaguePool(G.paceGhostFace(slot, 'bronze').league).map((d) => d.id);
    for (const m of ['bronze', 'silver', 'gold']) assert.ok(pool.includes(G.paceGhostFace(slot, m).driverId), `${slot} ${m}`);
  }

  const rows = [];
  for (const [slot, classId] of [['T1', 'C'], ['T6', 'B']]) {
    const track = C.compileSlot(slot);
    const medals = M.medalTimes(slot, classId);
    for (const medal of ['bronze', 'silver', 'gold', 'volt']) {
      const face = G.paceGhostFace(slot, medal);
      const input = { track, slot, classId, medal, medalTime: medals[medal], stats: M.effectiveStatsFor(face.carOf(classId), face.level), dayKey: TODAY };
      const out = G.paceGhost(input);
      assert.equal(out.ok, true, `${slot} ${medal}: ${out.reason} ${out.detail}`);
      assert.equal(out.lapMs, Math.round(medals[medal] * 1000));
      assert.ok(Math.abs(out.retime - 1) <= 0.03, `${slot} ${medal}: retimed by ${out.retime}`);
      assert.ok(out.tries >= 1 && out.tries <= 4);
      assert.deepEqual([out.ghost.name, out.ghost.carId, out.ghost.levels, out.ghost.sender, out.ghost.round], [face.name, M.CLASSES[classId].refCar, Array(6).fill(face.level), 0, 0]);
      const v = G.validate(out.payload);
      assert.ok(v.ok && v.verified, `${slot} ${medal}: ${v.reason} ${v.detail}`);
      assert.ok(Math.abs(v.lapTime - medals[medal]) <= 0.002, `${slot} ${medal}: the trace crosses the line at ${v.lapTime}, medal ${medals[medal]}`);
      const pl = G.createPlayer(v.ghost, v.track, { walk: v.walk, stats: input.stats });
      assert.equal(pl.lapTime, medals[medal], 'beating the ghost is earning the medal');
      rows.push(`${slot} ${classId} ${medal} ${face.name}: drove ${out.drivenLap.toFixed(3)} s at skill ${out.skill.toFixed(2)} (${out.tries} ${out.tries === 1 ? 'try' : 'tries'}), retimed × ${out.retime.toFixed(4)} to ${medals[medal]} s`);
      if (medal === 'gold') assert.equal(G.paceGhost(input).payload, out.payload, 'the same on every device');
    }
  }
  assert.deepEqual([G.paceGhost({}).ok, G.paceGhost({ track: C.compileSlot('T1'), medal: 'gold', medalTime: 0, stats: {} }).reason], [false, 'bad_input']);
  for (const r of rows) note(`pace ghost ${r}`);
});

// ---- Versus (7) -------------------------------------------------------------------------------------------------

test('versus setup: options follow the save, every choice is normalised, the last setup is remembered', () => {
  const early = saveWith({ L1E1: 1 });
  const o = M.versusOptions(early);
  assert.deepEqual([o.unlocked, o.tracks.map((t) => t.slotKey), o.classes], [true, ['T1', 'T2', 'T3', 'T4'].filter((k) => k <= 'T2'), ['C']]);
  assert.deepEqual(o.carsByClass.C, M.carsOfClass('C').map((c) => c.id), 'every car of the class, owned or not');
  assert.ok(o.carsByClass.C.length >= 3 && Object.keys(early.garage.cars).length === 1);
  assert.deepEqual([o.levels, o.fillers, o.series, o.powerSteps, o.delays, o.laps], [[0, 3, 6], [0, 2, 4], [1, 3, 5, 7], [0, -5, -10, -15], [0, 1, 2, 3], ['auto', 2, 3, 4, 5, 6]]);
  assert.deepEqual(o.last, M.versusDefaults());
  assert.deepEqual(M.versusDefaults(), { slotKey: 'T1', laps: 'auto', classId: 'C', carRule: 'even', cars: ['nib', 'nib'], level: 3, fillers: 0, fillerTier: 'club',
    series: 3, handicap: [{ power: 0, delay: 0, gripAssist: false }, { power: 0, delay: 0, gripAssist: false }], autoBalance: false });
  assert.equal(M.versusOptions(M.defaultSave()).unlocked, false);
  const late = saveWith(leaguePassed(5));
  assert.deepEqual(M.versusOptions(late).classes, ['C', 'B', 'A', 'S']);
  assert.equal(M.versusOptions(late).tracks.length, 11);
  // normalising
  const n = M.normaliseVersusSetup(early, { slotKey: 'T9', classId: 'A', cars: ['glint', 'cathode'], level: 4, fillers: 3, series: 2, laps: 9,
    handicap: [{ power: -7, delay: 5 }], autoBalance: 'yes', fillerTier: 'god' });
  assert.deepEqual(n, M.versusDefaults(), 'locked or impossible choices fall back to the defaults');
  const m = M.normaliseVersusSetup(late, { slotKey: 'T9', classId: 'A', carRule: 'mirror', cars: ['cathode', 'glint'], level: 6, fillers: 4, series: 7, laps: 5,
    handicap: [{ power: -10, delay: 2 }, { power: 0, delay: 0, gripAssist: true }], autoBalance: true, fillerTier: 'expert' });
  assert.deepEqual(m, { slotKey: 'T9', laps: 5, classId: 'A', carRule: 'mirror', cars: ['cathode', 'cathode'], level: 6, fillers: 2, fillerTier: 'expert', series: 7,
    handicap: [{ power: -10, delay: 2, gripAssist: false }, { power: 0, delay: 0, gripAssist: true }], autoBalance: true }, 'Mirror copies the pick; two lanes allow two fillers');
  assert.deepEqual(M.normaliseVersusSetup(late, { classId: 'B', cars: ['skitter', 'nib'] }).cars, ['skitter', 'skitter'], 'a car of another class is not accepted');
  assert.deepEqual(M.normaliseVersusSetup(late, { classId: 'B', cars: ['skitter', 'anvil'] }).cars, ['skitter', 'anvil']);
});

test('versus RaceConfig: even cars side by side in the outer lanes, swapped every race; Power, delay, fillers; the sim runs it', () => {
  const save = saveWith(leaguePassed(3));
  const setup = M.normaliseVersusSetup(save, { slotKey: 'T6', classId: 'B', cars: ['skitter', 'anvil'], level: 3, fillers: 4, fillerTier: 'pro', series: 5,
    handicap: [{ power: -10, delay: 0 }, { power: 0, delay: 2 }] });
  const series = M.versusSeriesStart(save, setup);
  const cfg0 = M.versusNext(series);
  const cfg1 = M.versusConfig(setup, 1, { seed: series.seed });
  assert.deepEqual([cfg0.mode, cfg0.track, cfg0.meta.context, cfg0.meta.trackSlot], ['VERSUS', { id: 'skyline_sweep', reverse: false, mirror: false }, 'versus', 'T6']);
  assert.deepEqual(cfg0.cars.slice(0, 2).map((c) => [c.id, c.driver, c.carId, c.lane]), [['p1', 'human:0', 'skitter', 0], ['p2', 'human:1', 'anvil', 3]]);
  assert.deepEqual(cfg1.cars.slice(0, 2).map((c) => c.lane), [3, 0], 'lanes swap on the rematch');
  assert.deepEqual([cfg0.meta.versus.laneSwap, cfg1.meta.versus.laneSwap, cfg0.meta.versus.lanes, cfg0.meta.versus.startDelay, cfg0.meta.versus.power], [false, true, [0, 3], [0, 2], [-10, 0]]);
  // Power: motor × h, topSpeed × (0.5 + 0.5 h); nothing else moves
  const stock = M.effectiveStatsFor('skitter', 3);
  assert.deepEqual(cfg0.cars[0].stats, { ...stock, motor: stock.motor * 0.9, topSpeed: stock.topSpeed * 0.95 });
  assert.deepEqual(cfg0.cars[1].stats, M.effectiveStatsFor('anvil', 3), 'no handicap: the car at the match level with neutral tuning');
  assert.deepEqual(M.versusHandicapStats(stock, 0), stock);
  // laps: round(75 / PL) clamped 2..6
  const pl = M.refLaps('T6', 'B').PL3;
  assert.equal(cfg0.laps, Math.min(6, Math.max(2, Math.round(75 / pl))));
  assert.equal(M.versusConfig({ ...setup, laps: 6 }, 0).laps, 6);
  assert.deepEqual([M.versusAutoLaps('T1', 'C', 3, 10), M.versusAutoLaps('T1', 'C', 3, 75), M.versusAutoLaps('T1', 'C', 3, 25)], [6, 2, 3]);
  // fillers: from the roster, skills tier − 0.03 (k − 1) in rating order, class cars at the match level, slots 2 and up, the same all series
  const fill = cfg0.cars.slice(2);
  assert.equal(fill.length, 4);
  const pro = AI.SKILL_TIERS.find((t) => t.id === 'pro').skill;
  const ratings = fill.map((c) => AI.getDriver(c.id).rating);
  assert.deepEqual(ratings, ratings.slice().sort((a, b) => b - a));
  fill.forEach((c, k) => {
    assert.ok(Math.abs(c.ai.skill - (pro - 0.03 * k)) < 1e-9);
    assert.equal(c.ai.assist, 0);
    assert.equal(M.carDef(c.carId).classId, 'B');
    assert.deepEqual(c.stats, M.effectiveStatsFor(c.carId, 3));
    assert.ok(c.gridSlot >= 2);
  });
  assert.deepEqual(cfg1.cars.slice(2).map((c) => c.id), fill.map((c) => c.id), 'track, cars and fillers stay');
  assert.notEqual(cfg0.seed, cfg1.seed);
  assert.deepEqual(M.versusNext(series), cfg0, 'deterministic');
  assert.equal(M.versusConfig({ ...setup, slotKey: 'T9', fillers: 4 }, 0).cars.length, 4, 'two lanes: fillers limited to two');
  assert.equal(M.versusConfig({ ...setup, handicap: [{ gripAssist: true }, {}] }, 0).cars[0].stabDrainScale, 0.6);
  assert.equal(cfg0.cars[0].stabDrainScale, undefined);

  // the sim takes it: humans side by side on the front row in the outer lanes, AI behind
  for (const cfg of [cfg0, cfg1]) {
    const race = C.createRace(cfg);
    const cars = race.snapshot().cars;
    const [a, b] = cars;
    assert.equal(a.p, b.p, 'side by side');
    assert.deepEqual([a.lane, b.lane], cfg.cars.slice(0, 2).map((c) => c.lane));
    for (const c of cars.slice(2)) assert.ok(c.p < a.p, 'fillers start behind the humans');
    assert.equal(cars.length, 6);
  }
});

test('versus Power handicap: about 1.2 % of lap time per 5 % step (REF bot in both cars)', () => {
  const track = C.getTrack('lamp_loop');
  const stock = M.effectiveStatsFor('nib', 3);
  const base = AI.refLap(track, stock, { laps: 2 }).lap;
  const laps = [-5, -10, -15].map((p) => AI.refLap(track, M.versusHandicapStats(stock, p), { laps: 2 }).lap);
  const ratios = laps.map((t) => t / base);
  note(`versus Power handicap on Lamp Loop, Nib L3: ${base} s; −5 / −10 / −15 % → ${laps.join(' / ')} s = +${ratios.map((r) => ((r - 1) * 100).toFixed(2)).join(' / +')} % (design +1.1 / +2.3 / +3.6 %)`);
  let prev = 1;
  ratios.forEach((r, i) => {
    const step = r / prev;
    assert.ok(step > 1.006 && step < 1.018, `step ${i + 1}: lap-time ratio ${step.toFixed(4)} (design 1.012 ± 0.006)`);
    prev = r;
  });
});

test('versus series: first to 2 / 3 / 4, lanes swap, auto-balance, one commit per series, no coins', () => {
  const save = M.rollDay(saveWith({ L1E1: 1 }), TODAY, { hooks: false }).save;
  let st = M.versusSeriesStart(save, { series: 3 });
  assert.deepEqual([st.bestOf, st.target, st.raceIndex, st.score, st.done, st.winner, st.power], [3, 2, 0, [0, 0], false, null, [0, 0]]);
  assert.equal(M.versusCommit(st), null, 'nothing to commit while the series runs');
  const frozen = M.clone(st);
  // race 1: player 2 is classified ahead (results in the shape of race.results())
  let next = M.versusSeries(st, [{ id: 'p1', position: 2 }, { id: 'p2', position: 1 }]);
  assert.deepEqual(st, frozen, 'the state is not mutated');
  st = next;
  assert.deepEqual([st.score, st.raceIndex, st.done, st.races[0].winner, st.races[0].positions, st.races[0].laneSwap], [[0, 1], 1, false, 1, [2, 1], false]);
  assert.equal(M.versusNext(st).meta.versus.laneSwap, true);
  // race 2: positions with fillers in between; race 3: just the winner
  st = M.versusSeries(st, { positions: [1, 4] });
  assert.deepEqual([st.score, st.done], [[1, 1], false]);
  assert.equal(M.versusSeries(st, { positions: [3, 3] }), st, 'no winner, no change');
  assert.equal(M.versusSeries(st, {}), st);
  st = M.versusSeries(st, { winner: 0 });
  assert.deepEqual([st.score, st.done, st.winner, st.races.length, st.raceIndex], [[2, 1], true, 0, 3, 3]);
  assert.equal(M.versusSeries(st, { winner: 1 }), st, 'a finished series takes no more races');
  assert.equal(M.versusNext(st), null);
  // other lengths
  for (const [series, target] of [[1, 1], [3, 2], [5, 3], [7, 4]]) {
    let x = M.versusSeriesStart(save, { series });
    let races = 0;
    while (!x.done) { x = M.versusSeries(x, { p1: { position: 1 }, p2: { position: 2 } }); races++; }
    assert.deepEqual([x.target, races, x.winner, x.score], [target, target, 0, [target, 0]]);
  }
  // auto-balance: the winner one Power step down (to −15 % at most), the loser one step up (to 0 at most); reset on a rematch
  let ab = M.versusSeriesStart(save, { series: 7, autoBalance: true, handicap: [{ power: 0 }, { power: -5 }] });
  const trail = [];
  for (const w of [0, 0, 0, 0, 1, 1]) {
    if (ab.done) break;
    ab = M.versusSeries(ab, { winner: w });
    trail.push(ab.power.join('/'));
    if (!ab.done) assert.deepEqual(M.versusNext(ab).meta.versus.power, ab.power);
  }
  assert.deepEqual(trail, ['-5/0', '-10/0', '-15/0', '-15/0']);
  assert.deepEqual([ab.done, ab.winner], [true, 0]);
  const again = M.versusRematch(save, ab);
  assert.deepEqual([again.power, again.score, again.setup, again.seed !== ab.seed], [[0, -5], [0, 0], ab.setup, true]);
  const plainSeries = M.versusSeries(M.versusSeriesStart(save, { series: 3 }), { winner: 0 });
  assert.deepEqual(plainSeries.power, [0, 0], 'no auto-balance unless it is switched on');

  // one commit per completed series
  const commit = M.versusCommit(st);
  assert.deepEqual([commit.result.context, commit.result.finished, commit.extra.versus.winner, commit.extra.versus.score], ['versus', true, 0, [2, 1]]);
  const out = M.commitResult(save, commit.result, { ...HOOKS, extra: commit.extra });
  assert.equal(out.ok, true, out.reason);
  assert.deepEqual([out.save.versus.matches, out.save.versus.p1Wins, out.save.versus.p2Wins], [1, 1, 0]);
  assert.deepEqual(out.save.versus.last, st.setup);
  assert.deepEqual(out.breakdown.versus, { winner: 0, score: [2, 1] });
  assert.deepEqual([out.save.wallet.coins - save.wallet.coins - out.breakdown.total, out.breakdown.purseCoins, out.save.stats.events], [0, 0, save.stats.events], 'no purse, no stats');
  assert.equal(M.commitResult(out.save, commit.result, { ...HOOKS, extra: commit.extra }).reason, 'duplicate');
  // the remembered setup comes back as the default of the next series
  assert.deepEqual(M.versusOptions(out.save).last, st.setup);
  assert.deepEqual(M.versusSeriesStart(out.save).setup, st.setup);
  // player 2 wins a single race
  const one = M.versusSeries(M.versusSeriesStart(out.save, { series: 1 }), { winner: 1 });
  const c2 = M.versusCommit(one);
  const out2 = M.commitResult(out.save, c2.result, { ...HOOKS, extra: c2.extra });
  assert.deepEqual([out2.save.versus.matches, out2.save.versus.p1Wins, out2.save.versus.p2Wins, out2.save.versus.last.series], [2, 1, 1, 1]);
  assert.deepEqual(M.normaliseSave(out2.save, { today: TODAY }).fixes, []);
  // locked before L1E1
  assert.equal(M.commitResult(M.completeTutorial(M.defaultSave({ today: TODAY })).save, c2.result, { ...HOOKS, extra: c2.extra }).reason, 'locked');
});
