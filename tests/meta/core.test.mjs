// Core meta tests (02 §15.3 checks 1-4, 7 and 9): data tables, stats, objectives, commitResult, shop, unlocks, save.
// Run: node --test tests/meta/        (the scripted career playthrough is in career.test.mjs)
// Coin totals are compared with commitResult(..., { hooks: false }), so extension modules that register hooks
// cannot change the expected numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import { TODAY, NO_HOOKS, sum, range, newSave, saveWith, leaguePassed, run, commit } from './helpers.mjs';

// ----------------------------------------------------------------------------------------------- data tables
test('career data: 54 events, 162 stars, clause census, purses and league totals match 02', () => {
  assert.equal(M.EVENTS.length, 54);
  assert.equal(new Set(M.EVENT_IDS).size, 54);
  const census = {};
  for (const e of M.EVENTS) {
    assert.equal(e.stars.length, 3, e.id);
    assert.ok(M.parseSlotKey(e.slotKey) && M.CLASSES[e.classId], e.id);
    assert.equal(M.careerPurse(e.league, e.nominalS), e.purse, `purse literal ${e.id}`);
    e.stars.forEach((s, i) => {
      assert.ok(s.all.length >= 1 && s.all.length <= 3);
      assert.deepEqual(M.parseStar(M.starToText(s)), s, `round trip ${e.id} star ${i + 1}`);
      for (const c of s.all) census[c.k] = (census[c.k] || 0) + 1;
    });
    const cfg = M.eventConfig(e.id);
    assert.ok(cfg.ref.parTime > 0 && cfg.ref.parLap > 0 && cfg.ref.edgeTime > 0, `${e.id} ref`);
    assert.deepEqual(cfg.starPending, [false, false, false], `${e.id} has complete objective data`);
    assert.equal(cfg.thresholds !== null, e.mode === 'EDGE' || e.mode === 'RUSH');
    assert.equal(cfg.medals !== null, e.mode === 'TA');
    const recCar = e.isRival ? e.ai.rivalCar : M.CLASSES[e.classId].refCar;
    assert.equal(M.ratingFor(recCar, e.ai.level), e.recPR, `Rec. PR ${e.id}`);
  }
  assert.deepEqual(census, { pos: 78, passes: 20, score: 18, win: 18, deslots: 17, medal: 14, hitsGiven: 5, time: 5,
    boosts: 4, lapsUnder: 4, ledLaps: 4, margin: 4, edge: 3, bestLap: 2, draft: 2, laneChanges: 2, avoidLane: 1,
    laneShare: 1 });
  assert.deepEqual(Object.keys(census).sort(), M.CLAUSE_KINDS.slice().sort(), 'all 18 clause kinds are used');
  const purses = range(6).map((l) => sum(M.leagueEvents(l).map((e) => e.purse)));
  assert.deepEqual(purses, [1240, 1870, 2500, 3870, 4800, 6210]);
  assert.equal(sum(purses), 20490);
  const minutes = range(6).map((l) => (sum(M.leagueEvents(l).map((e) => e.nominalS)) / 60).toFixed(1));
  assert.deepEqual(minutes, ['13.8', '16.0', '16.4', '19.5', '19.1', '19.7']);
  assert.equal(sum(M.STAR_VALUE) * 27, 20250);
  assert.equal(sum(M.RIVAL_BONUS), 10600);
  assert.equal(sum(M.LEAGUE_MASTERY_BONUS), 12000);
  assert.deepEqual(M.RIVALS.map((r) => r.reward.coins), M.RIVAL_BONUS);
  assert.deepEqual(M.LEAGUES.map((l) => l.masteryCoins), M.LEAGUE_MASTERY_BONUS);
  assert.deepEqual(M.LEAGUES.map((l) => [l.mult, l.starValue]), M.LEAGUE_MULT.map((m, i) => [m, M.STAR_VALUE[i]]));
  assert.equal(M.eventConfig('L2E7').gridLane, 1, 'avoidLane(1) puts the grid slot in another lane');
  assert.deepEqual(M.eventConfig('L6E1').track, { id: 'sawhorse', reverse: true, mirror: false });
});

test('career data: gates are reachable and every class has a guaranteed car (02 §15.3 check 2)', () => {
  const gates = M.LEAGUES.map((l) => l.gate);
  assert.deepEqual(gates, [12, 30, 50, 72, 96, 122]);
  assert.deepEqual(range(6).map((n) => 24 + 27 * (n - 1)), [24, 51, 78, 105, 132, 159]);
  gates.forEach((g, i) => assert.ok(g <= 24 + 27 * i));
  for (const e of M.EVENTS) {
    const cls = M.CLASSES[e.classId];
    const guaranteed = e.classId === 'C' || M.CARS.some((c) => c.classId === e.classId && c.source.type === 'prize'
      && c.source.rival < e.league && c.source.rival === cls.licenceRival);
    assert.ok(guaranteed, `${e.id}: class ${e.classId} car guaranteed before league ${e.league}`);
  }
});

test('career data: the slot table agrees with the layouts that src/core ships', async (t) => {
  let core;
  try { core = await import('../../src/core/track/index.js'); } catch (e) { t.skip(`src/core/track not importable here: ${e.message}`); return; }
  for (const s of M.SLOTS) {
    assert.deepEqual(core.SLOT_MAP[s.slot], { trackId: s.trackId, venueId: s.venue, lanes: s.lanes }, s.slot);
    assert.equal(M.slotTrack(s.slot, (id) => !!core.LAYOUTS[id]).substituted, false, `${s.slot} needs no fallback`);
  }
  for (const key of M.CAREER_REVERSE_SLOTS) {
    const r = core.resolveSlot(key);
    assert.deepEqual([r.trackId, r.reverse], [M.slotTrack(key).id, M.slotTrack(key).reverse], key);
  }
  // fallback mapping of 02 §1.2 when a layout is cut (T4 -> T1, T7 -> T5 reversed, T9 -> T10 reversed)
  const cut = (id) => !['bonus_round', 'dry_wash', 'cold_snap'].includes(id);
  assert.deepEqual(['T4', 'T4R', 'T7', 'T9', 'T9R', 'T10'].map((k) => { const x = M.slotTrack(k, cut); return `${x.id}${x.reverse ? ':r' : ''}${x.substituted ? '*' : ''}`; }),
    ['lamp_loop*', 'lamp_loop:r*', 'fire_escape:r*', 'glacier_helix:r*', 'glacier_helix*', 'glacier_helix']);
});

test('cars: roster, PR table and prices match 02 §3', () => {
  const table = {
    nib: [200, 208, 217, 225, 234, 243, 251], thimble: [205, 214, 223, 231, 240, 249, 258],
    ratchet: [198, 206, 214, 223, 231, 240, 249], skitter: [234, 243, 253, 263, 273, 284, 294],
    filament: [229, 239, 248, 258, 268, 278, 288], anvil: [226, 235, 244, 254, 264, 274, 284],
    glint: [261, 272, 283, 294, 305, 317, 328], cathode: [266, 277, 288, 299, 311, 323, 334],
    arclight: [303, 315, 328, 341, 354, 367, 381], nullpoint: [302, 315, 327, 340, 353, 367, 380],
  };
  assert.deepEqual(M.CAR_IDS, Object.keys(table));
  for (const [id, row] of Object.entries(table)) assert.deepEqual(range(7, 0).map((l) => M.ratingFor(id, l)), row, id);
  assert.deepEqual(M.CLASS_IDS.map((c) => M.carsOfClass(c).length), [3, 3, 2, 2]);
  assert.equal(sum(M.CARS.map((c) => c.price)), 42900);
  assert.equal(M.CARS.filter((c) => c.source.type === 'prize').length, 4);
  assert.equal(M.CARS.filter((c) => c.source.type === 'dealer').length, 5);
  assert.deepEqual(M.CLASS_IDS.map((c) => M.CLASSES[c].refCar), ['nib', 'filament', 'glint', 'arclight']);
});

test('upgrades: price literals equal the integer formula; totals match 02 §4.3', () => {
  const classTotal = {};
  for (const cls of M.CLASS_IDS) {
    let total = 0;
    for (const t of M.UPGRADE_TRACKS) {
      for (let l = 1; l <= 6; l++) {
        assert.equal(M.upgradeCost(t, l, cls), M.upgradeCostFormula(t, l, cls), `${cls} ${t} L${l}`);
        total += M.upgradeCost(t, l, cls);
      }
    }
    classTotal[cls] = total;
  }
  assert.deepEqual(classTotal, { C: 11190, B: 26790, A: 55880, S: 133920 });
  assert.deepEqual(range(6).map((l) => sum(M.UPGRADE_TRACKS.map((t) => M.upgradeCost(t, l, 'C')))), [330, 560, 990, 1730, 2910, 4670]);
  assert.deepEqual(range(6).map((l) => M.costToUniform('S', l)), [3720, 10410, 22320, 43150, 78120, 133920]);
  assert.equal(sum(M.CARS.map((c) => classTotal[c.classId])), 493540);
  assert.equal(M.upgradeCost('motor', 6, 'S'), 11700);
  assert.ok(Number.isNaN(M.upgradeCost('motor', 7, 'C')));
});

test('stats: EffectiveStats example, uniform level 6, tuning tables, explicit levels, sim range', () => {
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);
  const ex = M.effectiveStatsFor('nib', { motor: 3, tires: 2, magnet: 2, brakes: 2, cap: 1, chassis: 2 });
  const want = { motor: 1.105, topSpeed: 1.05, grip: 1.05, stability: 1.12, stabilityRecovery: 1.10, braking: 1.10,
    boostCap: 1.06, boostCharge: 1.04, mass: 0.95, contactMass: 1.00 };
  for (const k of Object.keys(want)) near(ex[k], want[k], k);
  assert.deepEqual(Object.keys(ex), Object.keys(want));
  const l6 = M.effectiveStatsFor('nib', 6);
  assert.equal((l6.motor / l6.mass).toFixed(2), '1.42');
  assert.deepEqual([l6.topSpeed, l6.grip, l6.braking, l6.stability].map((x) => x.toFixed(2)), ['1.12', '1.15', '1.30', '1.36']);
  assert.deepEqual(M.effectiveStatsFor('glint', [2, 2, 2, 2, 2, 2]), M.effectiveStatsFor('glint', 2));
  assert.notDeepEqual(M.effectiveStatsFor('glint', [6, 0, 0, 0, 0, 0]), M.effectiveStatsFor('glint', 1));
  assert.equal(M.meanLevel([6, 6, 5, 4, 4, 5]), 5);
  // Gear: accel 1 - 0.040 g; top speed 1 + 0.010 g (SPEC §1 ruling, not 02's 0.025).
  for (let g = -4; g <= 4; g++) {
    const s = M.effectiveStatsFor('nib', 0, { gear: g, magnet: 0 });
    near(s.motor, 1 - 0.04 * g, `gear ${g} accel`);
    near(s.topSpeed, 1 + 0.01 * g, `gear ${g} top`);
  }
  const strong = M.effectiveStatsFor('nib', 0, { gear: 0, magnet: 4 });
  for (const [k, v] of [['grip', 1.06], ['topSpeed', 0.94], ['motor', 0.96], ['boostCharge', 0.88]]) near(strong[k], v, k);
  near(M.effectiveStatsFor('nib', 0, { gear: 4, magnet: -4 }).topSpeed, 1.04 * 1.06, 'factors multiply');
  assert.equal(M.performanceRating(M.effectiveStatsFor('nib', 0)), 200);
  assert.throws(() => M.effectiveStatsFor('nope', 0));
  // Everything the roster x levels x tuning can produce stays inside what the sim accepts (01 §2.1).
  const lim = { accel: [18, 85], vTop: [38, 95], grip: [20, 48], brake: [22, 55], stab: [0.8, 1.7], rec: [0.4, 0.8],
    boost: [1.0, 2.5], charge: [0.8, 1.5], mass: [0.8, 1.3] };
  for (const c of M.CARS) for (const lv of [0, 6]) for (const g of [-4, 4]) for (const m of [-4, 4]) {
    const s = M.effectiveStatsFor(c.id, lv, { gear: g, magnet: m });
    const v = { accel: 24 * s.motor / s.mass, vTop: 46 * s.topSpeed, grip: 24 * s.grip, brake: 26 * s.braking,
      stab: s.stability, rec: 0.5 * s.stabilityRecovery, boost: 1.2 * s.boostCap, charge: s.boostCharge, mass: s.contactMass };
    for (const k of Object.keys(lim)) assert.ok(v[k] >= lim[k][0] && v[k] <= lim[k][1], `${c.id} L${lv} g${g} m${m} ${k}=${v[k]}`);
  }
  // Player stats: locked sliders count as 0 whatever is stored.
  let s = newSave();
  s.garage.cars.nib.tune.def = { gear: 3, magnet: 2 };
  assert.deepEqual(M.tuneFor(s, 'nib', 'T1'), { gear: 0, magnet: 0 });
  s = saveWith(leaguePassed(1));
  s.garage.cars.nib.tune.def = { gear: 3, magnet: 2 };
  s.garage.cars.nib.tune.byTrack.T2 = { gear: -2, magnet: 1 };
  assert.deepEqual(M.tuneFor(s, 'nib', 'T1'), { gear: 3, magnet: 0 }, 'gear after rival 1, magnet still locked');
  assert.deepEqual(M.tuneFor(s, 'nib', 'T2R'), { gear: -2, magnet: 0 }, 'reverse variant shares the slot setup');
  near(M.effectiveStats(s, 'nib', 'T2').topSpeed, 0.98, 'effectiveStats applies the track tune');
  assert.equal(M.carRating(s, 'nib'), 200, 'tuning does not change PR');
  assert.deepEqual(M.effectiveStats(s, 'glint', 'T1'), M.effectiveStatsFor('glint', 0), 'unowned car = stock loaner');
});

test('objectives: every clause kind parses and evaluates; missing reference data is pending', () => {
  const ctx = { ref: { parTime: 100, parLap: 20, edgeTime: 30 }, thresholds: { bronze: 8, silver: 11, gold: 13 },
    medals: { bronze: 21.6, silver: 20.6, gold: 19, volt: 18 } };
  const base = { position: 2, totalTime: 105, bestLap: 20.2, medal: 2, lapsUnder: { bronze: 3, silver: 2, gold: 0 },
    edgeScore: 11, overtakes: 6, deslots: 1, edgeTime: 22, boostsFired: 3, draftTime: 10, laneChanges: 3,
    laneTime: [0, 40, 60], hitsGiven: 0, ledLaps: 3, marginToNext: -1 };
  const cases = [
    ['pos<=3', {}, true], ['pos<=3', { position: 4 }, false], ['pos=1', {}, false], ['pos≤2', {}, true],
    ['win', { position: 1 }, true], ['win', {}, false],
    ['time<=1.06P', {}, true], ['time<=1.04P', {}, false], ['time<=1.06P', { totalTime: 0 }, false],
    ['bestLap<=1.02PL', {}, true], ['bestLap<=1.00PL', {}, false],
    ['medal>=silver', {}, true], ['medal>=gold', {}, false],
    ['lapsUnder>=2@silver', {}, true], ['lapsUnder>=3@silver', {}, false],
    ['score>=silver', {}, true], ['score>=gold', {}, false],
    ['passes>=6', {}, true], ['passes>=8', {}, false], ['passes>=bronze', { overtakes: 8 }, true], ['passes>=silver', { overtakes: 8 }, false],
    ['deslots=0', {}, false], ['deslots<=1', {}, true], ['deslots=0', { deslots: 0 }, true],
    ['edge>=0.70RE', {}, true], ['edge>=0.80RE', {}, false],
    ['boosts>=3', {}, true], ['boosts<=2', {}, false], ['boosts=0', { boostsFired: 0 }, true],
    ['draft>=10s', {}, true], ['draft>=15s', {}, false],
    ['laneChanges<=3', {}, true], ['laneChanges<=2', {}, false],
    ['avoidLane(1)', {}, true], ['avoidLane(2)', {}, false], ['avoidLane(1)', { laneTime: [] }, false],
    ['laneShare(3)>=0.60', {}, true], ['laneShare(2)>=0.60', {}, false],
    ['hitsGiven=0', {}, true], ['hitsGiven=0', { hitsGiven: 2 }, false],
    ['ledLaps>=3', {}, true], ['ledLaps=5', {}, false],
    ['margin>=2.0s', { position: 1, marginToNext: 2.5 }, true], ['margin>=2.0s', { position: 1, marginToNext: 1.5 }, false],
    ['margin>=2.0s', { position: 2, marginToNext: 2.5 }, false],
    ['pos<=3 + boosts>=3', {}, true], ['pos=1 + deslots=0 + hitsGiven=0', { position: 1, deslots: 0 }, true],
    ['pos<=3 + boosts>=5', {}, false],
  ];
  const kinds = new Set();
  for (const [text, over, want] of cases) {
    const star = M.parseStar(text);
    star.all.forEach((c) => kinds.add(c.k));
    assert.equal(M.evalStar(star, { ...base, ...over }, ctx), want, text + JSON.stringify(over));
    assert.ok(M.describeStar(star, ctx).length > 2);
  }
  assert.equal(kinds.size, 18);
  assert.deepEqual(M.parseStar('pos<=3 + edge>=0.70RE'), { all: [{ k: 'pos', op: '<=', v: 3 }, { k: 'edge', op: '>=', v: 0.7, unit: 'RE' }] });
  for (const bad of ['', 'speed>=3', 'pos>=3', 'medal>=tin', 'pos<=3 + win + deslots=0 + boosts=0', 'time<=1.06', 'avoidLane', 'lapsUnder>=2'])
    assert.throws(() => M.parseStar(bad), /objective/, bad);
  // No ref / thresholds / medals: the star cannot be earned and reads "target pending".
  for (const text of ['time<=1.06P', 'bestLap<=1.02PL', 'edge>=0.70RE', 'medal>=bronze', 'lapsUnder>=1@bronze', 'score>=bronze', 'passes>=bronze']) {
    const star = M.parseStar(text);
    assert.equal(M.starPending(star, {}), true, text);
    assert.equal(M.evalStar(star, { ...base, totalTime: 1, bestLap: 1, edgeTime: 999, medal: 4, edgeScore: 1e9, overtakes: 999, lapsUnder: { bronze: 9 } }, {}), false, text);
    assert.match(M.describeStar(star, {}), /pending/);
  }
  assert.equal(M.starPending(M.parseStar('passes>=6'), {}), false);
});

test('reference data: estimates, medal tables, and preference for ref.generated.js entries', () => {
  assert.equal(M.REF_INFO.source === 'estimate' ? M.refProblems().length : 0, 0);
  assert.equal(M.estimateLap('T1', 'C', 0), 18.7);
  assert.ok(Math.abs(M.estimateLap('T1', 'C', 3) - 17.78) < 0.05 && Math.abs(M.estimateLap('T1', 'C', 6) - 16.92) < 0.05,
    'power law reproduces 01\'s Lamp Loop laps at L3 and L6');
  for (const s of M.SLOTS) for (const key of [s.slot, `${s.slot}R`]) for (const cls of M.CLASS_IDS) {
    const m = M.medalTimes(key, cls);
    assert.ok(m.bronze > m.silver && m.silver >= 1.005 * m.gold && m.gold >= 1.005 * m.volt, `${key}:${cls} medal order`);
  }
  // lapLimit (R1-META-02): factor × (REF lap + 0.5 ms) rounded UP to 0.01 s: 1.03 × 18.7105 = 19.2718 → 19.28; an
  // exact-hundredth REF lap moves up (17.780 may be a real 17.7804, which must earn gold under a plain compare)
  assert.deepEqual(M.medalTimesFromLaps({ PL0: 18.71, PL3: 17.78, PL6: 16.92 }), { bronze: 20.21, silver: 19.28, gold: 17.79, volt: 16.67 });
  for (const [pl0, pl3, pl6] of [[18.71, 17.525, 16.92], [22.4, 21.284, 20.1], [19.99, 18.96, 18.0], [25.1, 23.562, 22.3]]) {
    const m = M.medalTimesFromLaps({ PL0: pl0, PL3: pl3, PL6: pl6 });
    assert.equal(M.medalForLap(pl3, m), 3, `a lap equal to the L3 REF lap ${pl3} earns gold (gold time ${m.gold})`);
    assert.equal(M.medalForLap(pl0 * 1.03, m), 2, 'a lap equal to 1.03 × PL0 earns silver');
    assert.equal(M.medalForLap(pl6 * 0.985, m), 4, 'a lap equal to 0.985 × PL6 earns volt');
    for (const k of ['bronze', 'silver', 'gold', 'volt']) assert.ok(Math.abs(m[k] * 100 - Math.round(m[k] * 100)) < 1e-6, `${k} is a whole hundredth`);
  }
  assert.deepEqual([17.52, 17.525, 17.5201, 0.1 + 0.2].map(M.ceilLap2), [17.52, 17.53, 17.53, 0.3], 'float noise does not round up');
  assert.deepEqual(M.scoreThresholds('RUSH', { rushCount: 2 }), { bronze: 1, silver: 2, gold: 3 }, 'strictly increasing');
  assert.deepEqual(M.scoreThresholds('EDGE', { edgeScore: 20000 }), { bronze: 10000, silver: 14400, gold: 18400 });
  assert.equal(M.scoreThresholds('RACE', { edgeScore: 1 }), null);
  assert.deepEqual([21, 20.21, 19.27, 17.78, 16.67, 0].map((t) => M.medalForLap(t, M.medalTimesFromLaps({ PL0: 18.71, PL3: 17.78, PL6: 16.92 }))), [0, 1, 2, 3, 4, 0]);
  const gen = { simVersion: 3, generatedAt: 'x', events: {
    L1E1: { level: 0, parTime: 61.2, parLap: 19.1, edgeTime: 17.5, edgeScore: null, rushCount: null },
    L1E5: { level: 0, parTime: 60, parLap: 19.1, edgeTime: 20 },            // EDGE without edgeScore: rejected
    L1E8: { level: 5, parTime: 130, parLap: 21, edgeTime: 30 },             // wrong level: rejected
    L9E9: { level: 0, parTime: 1, parLap: 1, edgeTime: 1 } },
  laps: { 'T2:C': { PL0: 23.0, PL3: 21.9, PL6: 20.8 }, 'T2:Z': { PL0: 1, PL3: 1, PL6: 1 }, 'T3:C': { PL0: 28 } } };
  const t = M.buildRefTables(gen);
  assert.equal(t.info.source, 'mixed');
  assert.deepEqual([t.events.L1E1.source, t.events.L1E1.parTime], ['generated', 61.2]);
  assert.equal(t.events.L1E5.source, 'estimate');
  assert.equal(t.events.L1E8.source, 'estimate');
  assert.deepEqual([t.laps['T2:C'].source, t.laps['T2:C'].PL3, t.laps['T3:C'].source], ['generated', 21.9, 'estimate']);
  assert.equal(t.problems.length, 5);
  assert.equal(M.buildRefTables(null).info.source, 'estimate');
});

test('economy: round10, medal and mastery coin tables, purse formulas', () => {
  assert.deepEqual([0, 4, 14.9, 15, 85.5, 104.99999999999999, 210.00000000000003, NaN].map(M.round10), [10, 10, 10, 20, 90, 110, 210, 10]);
  assert.equal(M.round10Ratio(325, 1), 330);
  assert.deepEqual(M.CLASS_IDS.map((c) => range(4).map((t) => M.medalCoins(c, t))),
    [[30, 60, 120, 250], [50, 90, 180, 380], [70, 130, 260, 550], [90, 180, 360, 750]]);
  assert.equal(11 * sum(M.CLASS_IDS.flatMap((c) => range(4).map((t) => M.medalCoins(c, t)))), 39050);
  assert.equal(sum(M.CARS.flatMap((c) => range(5).map((l) => M.masteryCoins(c.classId, l)))), 17900);
  assert.deepEqual(range(5).map((l) => M.masteryCoins('A', l)), [220, 0, 660, 1320, 0]);
  assert.equal(sum(M.RANKED_PROMO), 9200);
  assert.equal(M.freePlayPurse('C', 22.9), 130);
  assert.equal(M.rankedPurse(3, 93), M.round10(150 * 2.8 * 93 / 100));
  assert.deepEqual([1.0, 1.3, 1.7, 2.2, 2.8, 3.5].map((em) => M.emCoins(100, em)), [100, 130, 170, 220, 280, 350]);
  assert.equal(M.purseCoins(200, 75, 30), 210);
  assert.equal(M.purseCoins(0, 100, 45), 0);
  assert.equal(M.masteryLevel(14999), 0);
  assert.deepEqual([15000, 40000, 90000, 180000, 320000].map(M.masteryLevel), [1, 2, 3, 4, 5]);
});

// ----------------------------------------------------------------------------------------------- commitResult
test('commitResult: the worked example of 02 §6.2.8 (L2E3) reproduces exactly', () => {
  const save = saveWith({ ...leaguePassed(1), L2E1: 1, L2E2: 1 });
  assert.equal(M.economyMultiplier(save), 1.3);
  assert.equal(M.eventState(save, 'L2E3'), 'open');
  assert.equal(M.eventState(save, 'L2E5'), 'locked');
  const result = run('L2E3', 'nib', { position: 2, positionAtLapEnd: [5, 4, 3, 2, 2], totalTime: 104.82,
    lapTimes: [23.9, 20.4, 20.1, 20.3, 20.1], bestLap: 20.1, marginToNext: -1.34, fastestLapOfRace: true, deslots: 1,
    nearSaves: 2, maxDeslotSpeedFrac: 0.81, edgeTime: 27.4, longestEdgeChain: 3.1, overtakes: 6, boostOvertakes: 2,
    draftOvertakes: 1, timesPassed: 2, boostsFired: 5, draftTime: 11.2, laneChanges: 7, laneTime: [12.0, 61.3, 31.5],
    hitsGiven: 1, cleanLaps: 3, distanceM: 4710 });
  const out = commit(save, result);
  assert.equal(out.ok, true);
  const b = out.breakdown;
  assert.deepEqual([b.purse, b.payoutFraction, b.purseCoins], [200, 0.75, 210]);
  assert.deepEqual(b.bonuses, [{ id: 'fastest_lap', pct: 10 }, { id: 'edge_rider', pct: 10 }, { id: 'hard_charger', pct: 10 }]);
  assert.deepEqual([b.newStars, b.starCoins], [[1, 2], 160]);
  assert.deepEqual([b.rivalBonus, b.leagueMastery, b.medalCoins, b.dailyTierCoins, b.streakCoins], [0, 0, 0, 0, 0]);
  assert.deepEqual([b.missions, b.achievements, b.carMastery], [[], [], []]);
  assert.equal(b.total, 370, 'core part of the example total (570 minus the mission and achievement lines)');
  assert.deepEqual(b.unlocks, ['event:L2E5']);
  assert.equal(out.save.wallet.coins - save.wallet.coins, 370);
  assert.equal(out.save.career.events.L2E3.stars, 3);
  assert.deepEqual(out.save.commits.slice(-1), [result.resultId]);
  assert.equal(save.career.events.L2E3, undefined, 'the input save is not mutated');
  assert.deepEqual(out.save.ui.toasts.slice(-out.notifications.length), out.notifications, 'notifications are kept as toasts');
});

test('commitResult: idempotent, unfinished commits nothing, typed refusals, sanitising', () => {
  const save = newSave();
  const r = run('L1E1', 'nib', { position: 1, marginToNext: 1 });
  const a = commit(save, r);
  const again = commit(a.save, r);
  assert.deepEqual([again.ok, again.reason, again.save === a.save], [false, 'duplicate', true]);
  const quit = commit(save, { ...run('L1E1', 'nib', { position: 1, deslots: 9 }), finished: false });
  assert.deepEqual([quit.ok, quit.reason, quit.save === save, quit.breakdown], [false, 'unfinished', true, null]);
  assert.equal(commit(save, { ...r, resultId: '' }).reason, 'bad_result');
  assert.equal(commit(save, { ...r, resultId: 'x1', context: 'career:L9E9' }).reason, 'unknown_event');
  assert.equal(commit(save, { ...r, resultId: 'x2', context: 'nonsense' }).reason, 'bad_context');
  assert.equal(commit(save, run('L1E3', 'nib')).reason, 'locked', 'E3 needs one regular event passed');
  assert.equal(commit(save, run('L2E1', 'nib')).reason, 'locked');
  assert.equal(commit(save, run('L1E1', 'thimble')).reason, 'invalid_car', 'car not owned');
  assert.equal(commit(newSave(false), run('L1E1', 'nib')).reason, 'locked', 'career opens after the shakedown');
  assert.equal(commit(save, { ...r, resultId: 'x3', context: 'ranked' }).reason, 'locked');
  // the 20-id memory: the 21st commit forgets the first id
  let s = a.save;
  for (let i = 0; i < 20; i++) s = commit(s, run('L1E1', 'nib')).save;
  assert.equal(s.commits.length, 20);
  assert.equal(s.commits.includes(r.resultId), false);
  // bad numbers: negatives and non-finite become 0, position out of range becomes fieldSize, field > 8 voids the purse
  const bad = commit(save, run('L1E1', 'nib', { position: 99, deslots: -3, overtakes: NaN, edgeTime: Infinity, distanceM: -5, totalTime: -1 }));
  assert.equal(bad.ok, true);
  assert.deepEqual([bad.breakdown.position, bad.breakdown.payoutFraction], [4, 0.40]);
  assert.deepEqual([bad.save.stats.deslots, bad.save.stats.overtakes, bad.save.stats.edgeTime, bad.save.stats.distanceM], [0, 0, 0, 0]);
  const voided = commit(save, run('L1E1', 'nib', { position: 1, fieldSize: 12 }));
  assert.deepEqual([voided.ok, voided.breakdown.purse, voided.breakdown.purseCoins], [true, 0, 0]);
  const s2 = M.sanitiseResult({ fieldSize: 6, position: 0, marginToNext: -2.5, positionAtLapEnd: [3, 1, 1], lapTimes: [20, 'x', 19], bestLap: 0 });
  assert.deepEqual([s2.position, s2.marginToNext, s2.ledLaps, s2.bestLap, s2.purseVoid], [6, -2.5, 2, 19, false]);
});

test('commitResult: lifetime stats follow the definitions of 02 §9', () => {
  let s = saveWith({ L1E1: 1 });
  const win = run('L1E2', 'nib', { position: 1, positionAtLapEnd: [6, 3, 1, 1, 1], marginToNext: 0.12, deslots: 0,
    boostsFired: 0, hitsGiven: 0, hitsTaken: 0, overtakes: 7, boostOvertakes: 2, draftOvertakes: 3, edgeTime: 30,
    longestEdgeChain: 4.5, nearSaves: 3, draftTime: 12, distanceM: 3300 });
  s = commit(s, win).save;
  const st = s.stats;
  assert.deepEqual([st.events, st.wins, st.podiums, st.comebackWins, st.photoFinishes, st.noBoostWins, st.noContactWins, st.lightsToFlag],
    [1, 1, 1, 1, 1, 1, 1, 0]);
  assert.deepEqual([st.overtakes, st.boostOvertakes, st.draftOvertakes, st.edgeTime, st.bestEdgeChain, st.nearSaves, st.draftTime, st.distanceM],
    [7, 2, 3, 30, 4.5, 3, 12, 3300]);
  assert.deepEqual([st.cleanEvents, st.cleanStreak, st.bestCleanStreak, st.underdogWins], [1, 1, 1, 0]);
  assert.deepEqual([s.garage.cars.nib.events, s.garage.cars.nib.wins, s.garage.cars.nib.odoM], [1, 1, 3300]);
  s = commit(s, run('L1E2', 'nib', { position: 1, positionAtLapEnd: [1, 1, 1, 1, 1], marginToNext: 3, deslots: 2, maxDeslotSpeedFrac: 0.97 })).save;
  assert.deepEqual([s.stats.lightsToFlag, s.stats.cleanStreak, s.stats.bestCleanStreak, s.stats.airMail, s.stats.deslots], [1, 0, 1, 1, 2]);
  s = commit(s, run('L1E4', 'nib', { position: 1, marginToNext: 1 })).save;   // Rec. PR 208 vs stock Nib 200
  assert.equal(s.stats.underdogWins, 1);
  s = commit(s, run('L1E3', 'nib')).save;                                     // solo run: no win, no podium
  assert.deepEqual([s.stats.wins, s.stats.podiums, s.stats.events], [3, 3, 4]);
  // RUSH passes feed rushPasses; ELIM wins feed elimWins
  let t = saveWith(leaguePassed(1));
  t = commit(t, run('L1E7', 'nib', { overtakes: 12 })).save;
  t = commit(t, run('L1E6', 'nib', { position: 1, marginToNext: 2 })).save;
  assert.deepEqual([t.stats.rushPasses, t.stats.overtakes, t.stats.elimWins], [12, 12, 1]);
  // Setup Artist: a win with non-neutral tuning records the slot
  t = M.setTuning(t, 'nib', 'T2', { gear: -2 }).save;
  t = commit(t, run('L1E8', 'nib', { position: 1, marginToNext: 1 })).save;
  assert.deepEqual(t.stats.tunedTracks, ['T2']);
});

test('commitResult: Time Attack medals (career and free play share the pair), personal best, reverse variants', () => {
  let s = saveWith({ L1E1: 1, L1E2: 1 });
  const m = M.eventConfig('L1E3').medals;
  const laps = (a) => ({ lapTimes: a, bestLap: 0, medal: 4, lapsUnder: { gold: 4 } });   // forged medal fields are ignored
  let out = commit(s, run('L1E3', 'nib', laps([m.bronze + 1, m.silver - 0.01, m.bronze - 0.01, m.silver - 0.02])));
  assert.deepEqual([out.breakdown.medal, out.breakdown.medalCoins, out.breakdown.payoutFraction], [2, 90, 0.70]);
  assert.deepEqual(out.breakdown.newStars, [1, 2, 3], 'bronze, silver, 2 laps under silver');
  assert.deepEqual(out.save.timeAttack['T2:C'], { bestLap: m.silver - 0.02, medal: 2, medalPaid: 2, carId: 'nib', sessions: 1, day: TODAY });
  s = out.save;
  // free play on the same pair: gold now pays only the gold tier; beating the best lap counts as a personal best
  const free = { ...run('L1E3', 'nib', laps([m.gold - 0.1, m.bronze, m.bronze])), context: 'ta:T2:C' };
  out = commit(s, free);
  assert.deepEqual([out.breakdown.purse, out.breakdown.medalCoins, out.breakdown.personalBest], [M.freePlayPurse('C', M.refLaps('T2', 'C').PL0), 120, true]);
  assert.ok(out.breakdown.bonuses.some((x) => x.id === 'personal_best'));
  assert.deepEqual([out.save.stats.pbImproved, out.save.timeAttack['T2:C'].medal, out.save.timeAttack['T2:C'].sessions], [1, 3, 2]);
  // a slower session changes nothing but the session count; medals never go down
  out = commit(out.save, { ...run('L1E3', 'nib', laps([m.bronze + 2])), context: 'ta:T2:C' });
  assert.deepEqual([out.breakdown.medalCoins, out.breakdown.payoutFraction, out.save.timeAttack['T2:C'].medal], [0, 0.25, 3]);
  assert.equal(commit(s, { ...free, resultId: 'z1', context: 'ta:T2:B' }).reason, 'invalid_car');
  assert.equal(commit(saveWith({ L1E1: 1 }), { ...free, resultId: 'z2' }).reason, 'locked', 'TA free play opens after L1E3');
  // reverse variants keep their own record and pay no medal coins (they are not among the 44 pairs)
  const end = saveWith(leaguePassed(5));
  const rm = M.eventConfig('L6E5').medals;
  for (let i = 1; i <= 4; i++) end.career.events[`L6E${i}`] = { ...M.newEventRecord(), stars: 1, plays: 1 };
  out = commit(end, run('L6E5', 'glint', laps([rm.gold - 0.1, rm.gold - 0.2, rm.bronze])));
  assert.deepEqual([out.breakdown.medalCoins, out.breakdown.newStars, out.save.timeAttack['T10R:A'].medal, out.save.timeAttack['T10R:A'].medalPaid],
    [0, [1, 2, 3], 3, 0]);
  assert.equal(M.timeAttackPair(out.save, 'T10R', 'A').paysMedals, false);
});

test('commitResult: rival bundles, league mastery and car mastery are granted once', () => {
  const stars = leaguePassed(1);
  delete stars.L1B;
  let s = saveWith({ ...stars, L1E1: 7, L1E2: 7, L1E3: 7, L1E4: 7 });       // 16 stars >= gate 12, 8 events passed
  assert.equal(M.eventState(s, 'L1B'), 'open');
  const loss = commit(s, run('L1B', 'nib'));
  assert.deepEqual([loss.breakdown.payoutFraction, loss.breakdown.purseCoins, loss.breakdown.rivalBonus], [0.35, 60, 0]);
  const winRun = () => run('L1B', 'nib', { position: 1, marginToNext: 2.5, deslots: 0, positionAtLapEnd: [1, 1, 1, 1, 1] });
  const won = commit(loss.save, winRun());
  assert.deepEqual([won.breakdown.newStars, won.breakdown.starCoins, won.breakdown.rivalBonus], [[1, 2, 3], 180, 500]);
  assert.equal(won.breakdown.purseCoins, M.purseCoins(170, 100, 15), 'win + clean run');
  assert.equal(won.breakdown.total, won.save.wallet.coins - loss.save.wallet.coins);
  assert.ok(['league:2', 'feature:ranked', 'feature:tuning.gear', 'event:L2E1', 'event:L2E2', 'dealer:ratchet'].every((u) => won.breakdown.unlocks.includes(u)));
  assert.ok(won.save.cosmetics.owned.includes('rail.lamp_amber'));
  assert.equal(won.save.career.rivalRewards, 1);
  const again = commit(won.save, winRun());
  assert.deepEqual([again.breakdown.rivalBonus, again.breakdown.starCoins, again.breakdown.unlocks], [0, 0, []]);
  // rival 2 gives the Skitter and the class B licence
  let t = saveWith({ ...leaguePassed(2), L2B: 0, L1E1: 7, L1E2: 7, L1E3: 7, L1E4: 7, L1E5: 7, L1E6: 7, L1E7: 7 });   // 31 stars >= gate 30
  const r2 = commit(t, run('L2B', 'nib', { position: 1, marginToNext: 1 }));
  assert.deepEqual([r2.breakdown.rivalBonus, !!r2.save.garage.cars.skitter, r2.save.garage.lastByClass.B], [800, true, 'skitter']);
  assert.ok(r2.notifications.some((n) => n.type === 'car' && n.carId === 'skitter'));
  assert.ok(r2.breakdown.unlocks.includes('feature:licence.B') && r2.breakdown.unlocks.includes('dealer:filament'));
  // league mastery: the 27th star of league 1 pays 800 and the paint, once
  const all = Object.fromEntries(M.leagueEvents(1).map((e) => [e.id, 7]));
  s = saveWith({ ...all, L1E1: 3 });
  const m = commit(s, run('L1E1', 'nib', { deslots: 0 }));
  assert.deepEqual([m.breakdown.newStars, m.breakdown.leagueMastery, m.save.career.masteryPaid[0]], [[3], 800, true]);
  assert.ok(m.save.cosmetics.owned.includes('paint.workbench_amber'));
  assert.equal(commit(m.save, run('L1E1', 'nib', { deslots: 0 })).breakdown.leagueMastery, 0);
  // car mastery: crossing 15 km, 40 km and 90 km in one run pays levels 1-3 together (coins, livery, coins)
  s = newSave();
  s.garage.cars.nib.odoM = 14000;
  const cm = commit(s, run('L1E1', 'nib', { distanceM: 80000 }));
  assert.deepEqual(cm.breakdown.carMastery, [{ carId: 'nib', level: 1, cosmetics: [], coins: 100 },
    { carId: 'nib', level: 2, cosmetics: ['livery.works.nib'], coins: 0 }, { carId: 'nib', level: 3, cosmetics: [], coins: 300 }]);
  assert.deepEqual([cm.save.garage.cars.nib.masteryPaid, cm.save.cosmetics.owned.includes('livery.works.nib')], [3, true]);
  assert.equal(M.equip(cm.save, { slot: 'livery', id: 'livery.works.nib', carId: 'nib' }).ok, true);
});

test('commitResult: ghost links, ranked purse and promotion, versus, daily', () => {
  let s = saveWith(leaguePassed(2));                                   // EM 1.7, ranked and ghost links unlocked
  const ghost = (hash, over = {}) => ({ ...run('L1E3', 'nib'), context: `ghost:${hash}`, ghostBeaten: true, verified: true, own: false, ...over });
  let out = commit(s, ghost('aaaa1111'));
  assert.deepEqual([out.breakdown.ghostCoins, out.breakdown.purseCoins, out.save.stats.ghostLinksBeaten], [170, 0, 1]);
  assert.equal(commit(out.save, ghost('aaaa1111')).breakdown.ghostCoins, 0, 'once per distinct link');
  assert.equal(commit(s, ghost('bbbb2222', { ghostBeaten: false })).breakdown.ghostCoins, 0);
  assert.equal(commit(s, ghost('bbbb2222', { own: true })).breakdown.ghostCoins, 0);
  assert.equal(commit(M.noteGhostLinkCreated(s, 'cccc3333'), ghost('cccc3333')).breakdown.ghostCoins, 0, 'own link never pays');
  assert.equal(commit(s, ghost('dddd4444', { verified: false })).breakdown.ghostCoins, 0);
  s = out.save;
  for (const h of ['l2', 'l3', 'l4']) { out = commit(s, ghost(h)); s = out.save; }
  assert.deepEqual([out.breakdown.ghostCoins, s.ghostLinks.paidCount, s.stats.ghostLinksBeaten], [0, 3, 4], 'at most 3 paid links per day');
  out = M.commitResult(s, ghost('l5'), { hooks: false, today: '2026-12-10' });
  assert.equal(out.breakdown.ghostCoins, 170, 'the cap resets the next day');
  assert.equal(M.commitResult(out.save, ghost('l6'), { hooks: false, today: '2026-12-08' }).breakdown.ghostCoins, 0, 'clock moved back: no dated reward');
  // ranked: purse by tier and nominal seconds, position fractions and style bonuses; promotions paid once
  s = saveWith(leaguePassed(2));
  s.ranked.tier = 2;
  const ranked = (over = {}) => ({ ...run('L1E2', 'nib', { position: 2, deslots: 0, ...over }), context: 'ranked', nominalS: 93 });
  out = commit(s, ranked());
  assert.deepEqual([out.breakdown.purse, out.breakdown.purseCoins], [M.rankedPurse(2, 93), M.purseCoins(M.rankedPurse(2, 93), 75, 15)]);
  const unhook = M.registerHook('commit:rewards', (ctx) => { if (ctx.kind === 'ranked') { ctx.save.ranked.tier = 3; ctx.save.ranked.peakTier = 3; } }, { id: 'test-ranked' });
  out = M.commitResult(s, ranked(), { today: TODAY });
  unhook();
  assert.deepEqual([out.breakdown.rankedPromoCoins, out.save.ranked.promoPaid], [400 + 800 + 1500, 3]);
  assert.equal(commit(out.save, ranked()).breakdown.rankedPromoCoins, 0);
  // versus: one match counted, no coins, no stats; daily: stats but no purse
  out = commit(s, { ...run('L1E1', 'nib', { position: 1, overtakes: 9 }), context: 'versus' });
  assert.deepEqual([out.ok, out.breakdown.total, out.save.versus.matches, out.save.stats.events, out.save.wallet.coins], [true, 0, 1, 0, s.wallet.coins]);
  out = commit(s, { ...run('L1E1', 'cathode', { position: 1, marginToNext: 1, overtakes: 4 }), context: `daily:${TODAY}` });
  assert.deepEqual([out.ok, out.breakdown.total, out.save.stats.wins, out.save.stats.overtakes, out.save.garage.cars.cathode], [true, 0, 1, 4, undefined]);
});

test('hooks: registry order, pay / grant / notify, hooks: false, purchase and rollDay points', () => {
  const calls = [];
  const off = [
    M.registerHook('commit:achievements', (ctx) => { calls.push('ach'); ctx.pay('achievements', 100, { id: 'winners_circle', tier: 1 }); }, { id: 't-ach' }),
    M.registerHook('commit:missions', (ctx) => { calls.push('mis'); ctx.pay('missions', 80, { tpl: 'finish_events' }); ctx.pay('streakCoins', 50); }, { id: 't-mis' }),
    M.registerHook('commit:rewards', () => calls.push('rew-b'), { id: 't-rew-b', order: 60 }),
    M.registerHook('commit:rewards', (ctx) => { calls.push('rew-a'); ctx.grant('paint.teal', 'test'); ctx.notify({ type: 'test' }); ctx.breakdown.ranked = { delta: ctx.extra.delta }; }, { id: 't-rew-a', order: 10 }),
    M.registerHook('commit:stats', (ctx) => { calls.push('stats'); assert.equal(ctx.save.stats.events, 1); assert.equal(ctx.breakdown.purseCoins, 0); }, { id: 't-stats' }),
    M.registerHook('purchase', (ctx) => { calls.push(`buy:${ctx.purchase.type}`); ctx.pay('achievements', 100, { id: 'wrench_time', tier: 1 }); }, { id: 't-buy' }),
    M.registerHook('rollDay', (ctx) => calls.push(`roll:${ctx.prevDay}>${ctx.today}:${ctx.monthChanged}:${ctx.daysSkipped}`), { id: 't-roll' }),
    M.registerHook('rollDay:after', (ctx) => calls.push(`after:${ctx.save.clock.day}`), { id: 't-after' }),
  ];
  try {
    assert.deepEqual(M.listHooks('commit:rewards').filter((id) => id.startsWith('t-')), ['t-rew-a', 't-rew-b']);
    assert.throws(() => M.registerHook('nope', () => {}));
    const save = newSave();
    const r = run('L1E1', 'nib', { position: 1, marginToNext: 1 });
    const out = M.commitResult(save, r, { today: TODAY, extra: { delta: 24 } });
    assert.deepEqual(out.breakdown.ranked, { delta: 24 }, 'opts.extra reaches the hooks; hooks may add breakdown keys');
    assert.deepEqual(calls, [`roll:null>${TODAY}:false:0`, `after:${TODAY}`, 'stats', 'rew-a', 'rew-b', 'mis', 'ach']);
    assert.deepEqual(out.breakdown.missions, [{ tpl: 'finish_events', coins: 80 }]);
    assert.deepEqual(out.breakdown.achievements[0], { id: 'winners_circle', tier: 1, coins: 100 });
    assert.equal(out.breakdown.streakCoins, 50);
    assert.equal(out.breakdown.total, out.breakdown.purseCoins + out.breakdown.starCoins + 230 + sum(out.breakdown.achievements.slice(1).map((a) => a.coins)));
    assert.equal(out.save.wallet.coins - save.wallet.coins, out.breakdown.total);
    assert.ok(out.save.cosmetics.owned.includes('paint.teal') && out.notifications.some((n) => n.type === 'test'));
    calls.length = 0;
    const core = commit(save, { ...r, resultId: 'core-only' });
    assert.deepEqual([calls, core.breakdown.missions, core.breakdown.total], [[], [], core.breakdown.purseCoins + core.breakdown.starCoins]);
    const buy = M.buyUpgrade(out.save, 'nib', 'motor');
    assert.deepEqual([buy.ok, calls, buy.rewards.achievements], [true, ['buy:upgrade'], [{ id: 'wrench_time', tier: 1, coins: 100 }]]);
    assert.equal(buy.save.wallet.coins, out.save.wallet.coins - 70 + 100);
  } finally { off.forEach((f) => f()); }
  assert.deepEqual(M.HOOK_POINTS.flatMap((p) => M.listHooks(p).filter((id) => id.startsWith('t-'))), []);
});

test('rollDay: clock rules of 02 §8.1 and pruning of daily records', () => {
  let s = newSave();
  assert.equal(s.clock.day, null);
  s.daily.records = { '2026-10-01': { tier: 1 }, '2026-10-11': { tier: 1 }, '2026-12-01': { tier: 2 } };
  let out = M.rollDay(s, '2026-12-09', { hooks: false });
  assert.deepEqual([out.rolled, out.save.clock.day, Object.keys(out.save.daily.records)], [true, '2026-12-09', ['2026-10-11', '2026-12-01']]);
  s = out.save;
  out = M.rollDay(s, '2026-12-09', { hooks: false });
  assert.deepEqual([out.rolled, out.clockBack, out.save === s], [false, false, true]);
  out = M.rollDay(s, '2026-12-01', { hooks: false });
  assert.deepEqual([out.rolled, out.clockBack, out.save === s, M.datedRewardsAllowed(s, '2026-12-01')], [false, true, true, false]);
  assert.equal(M.rollDay(s, 'tomorrow').ok, false);
  out = M.rollDay(s, '2027-01-02', { hooks: false });
  assert.deepEqual([out.save.clock.day, M.datedRewardsAllowed(out.save, '2027-01-02')], ['2027-01-02', true]);
  assert.deepEqual([M.dayDiff('2026-12-31', '2027-01-01'), M.dayDiff('2028-02-28', '2028-03-01'), M.dayKeyOf(new Date(2026, 0, 5))], [1, 2, '2026-01-05']);
});

// ----------------------------------------------------------------------------------------------- shop, unlocks
test('shop: buyUpgrade, buyCar, setTuning and equip with typed refusals', () => {
  let s = newSave();                                                    // 150 coins from the shakedown
  assert.equal(M.buyUpgrade(s, 'nib', 'motor').reason, 'locked', 'garage opens after the first finish of L1E1');
  s = commit(s, run('L1E1', 'nib')).save;
  assert.equal(M.buyUpgrade(s, 'thimble', 'motor').reason, 'not_owned');
  assert.equal(M.buyUpgrade(s, 'nib', 'turbo').reason, 'unknown');
  const offer = M.upgradeOffer(s, 'nib', 'motor');
  assert.deepEqual([offer.level, offer.nextLevel, offer.price, offer.affordable, offer.pr, offer.levelName], [0, 1, 70, true, 200, 'Street']);
  let out = M.buyUpgrade(s, 'nib', 'motor');
  assert.deepEqual([out.ok, out.level, out.price, out.save.wallet.coins, out.save.wallet.spent, out.save.stats.upgradesBought],
    [true, 1, 70, s.wallet.coins - 70, 70, 1]);
  assert.equal(s.garage.cars.nib.up.motor, 0, 'input save untouched');
  const poor = { ...out.save, wallet: { coins: 50, earned: 120, spent: 70 } };
  assert.deepEqual([M.buyUpgrade(poor, 'nib', 'motor').reason, M.buyUpgrade(poor, 'nib', 'motor').price], ['not_enough_coins', 120]);
  s = { ...out.save, wallet: { coins: 100000, earned: 100070, spent: 70 } };
  for (let l = 2; l <= 6; l++) s = M.buyUpgrade(s, 'nib', 'motor').save;
  assert.equal(M.buyUpgrade(s, 'nib', 'motor').reason, 'max_level');
  assert.equal(s.wallet.spent, 2350, 'Motor track total for class C');
  assert.equal(M.upgradeOffers(s, 'nib').length, 6);
  // cars
  assert.equal(M.buyCar(s, 'nib').reason, 'already_owned');
  assert.equal(M.buyCar(s, 'skitter').reason, 'locked', 'prize cars are never sold');
  assert.deepEqual([M.buyCar(s, 'ratchet').reason, M.buyCar(s, 'ratchet').needsRival], ['locked', 1]);
  assert.equal(M.buyCar(s, 'warp').reason, 'unknown');
  assert.equal(M.buyCar({ ...s, wallet: { coins: 1499, earned: 1499, spent: 0 } }, 'thimble').reason, 'not_enough_coins');
  out = M.buyCar(s, 'thimble', { today: TODAY });
  assert.deepEqual([out.ok, out.price, out.save.wallet.coins, out.save.garage.cars.thimble.up.motor, out.save.garage.cars.thimble.acquired],
    [true, 1500, s.wallet.coins - 1500, 0, TODAY]);
  assert.deepEqual(out.save.garage.cars.thimble.look, { paint: 'paint.leaf_green', paint2: 'paint.bone_white', finish: 'finish.gloss', livery: 'livery.solid' });
  assert.deepEqual(M.dealershipView(out.save).map((c) => c.state),
    ['owned', 'owned', 'locked', 'prize', 'locked', 'locked', 'prize', 'locked', 'prize', 'prize']);
  // tuning
  s = out.save;
  assert.equal(M.setTuning(s, 'nib', 'T1', { gear: 2 }).reason, 'locked');
  assert.equal(M.setTuning(s, 'nib', 'T1', { gear: 0, magnet: 0 }).ok, true);
  let t = saveWith(leaguePassed(1));
  assert.equal(M.setTuning(t, 'nib', 'T1', { gear: 5 }).reason, 'invalid');
  assert.equal(M.setTuning(t, 'nib', 'T1', { gear: 1.5 }).reason, 'invalid');
  assert.equal(M.setTuning(t, 'nib', 'T99', { gear: 1 }).reason, 'invalid');
  assert.equal(M.setTuning(t, 'nib', 'T1', { magnet: 1 }).reason, 'locked', 'magnet needs rival 3');
  assert.equal(M.setTuning(t, 'glint', 'T1', { gear: 1 }).reason, 'not_owned');
  t = M.setTuning(t, 'nib', 'T2R', { gear: -3 }).save;
  assert.deepEqual(t.garage.cars.nib.tune, { def: { gear: 0, magnet: 0 }, byTrack: { T2: { gear: -3, magnet: 0 } } });
  t = M.useTuningForAll(t, 'nib', 'T2').save;
  assert.deepEqual(t.garage.cars.nib.tune, { def: { gear: -3, magnet: 0 }, byTrack: {} });
  assert.deepEqual(M.resetTuning(t, 'nib', 'T1').save.garage.cars.nib.tune.byTrack, { T1: { gear: 0, magnet: 0 } });
  // equip
  assert.equal(M.equip(s, { slot: 'paint', id: 'paint.signal_red', carId: 'nib' }).save.garage.cars.nib.look.paint, 'paint.signal_red');
  assert.equal(M.equip(s, { slot: 'paint', id: 'paint.teal', carId: 'nib' }).reason, 'locked');
  assert.equal(M.equip(s, { slot: 'paint', id: 'rail.cyan', carId: 'nib' }).reason, 'invalid');
  assert.equal(M.equip(s, { slot: 'paint', id: 'paint.cobalt', carId: 'glint' }).reason, 'not_owned');
  assert.equal(M.equip(s, { slot: 'rail', id: 'rail.magenta' }).save.cosmetics.equipped.rail, 'rail.magenta');
  assert.equal(M.equip(s, { slot: 'rail', id: 'rail.lamp_amber' }).reason, 'locked');
  assert.equal(M.equip(saveWith(leaguePassed(1)), { slot: 'rail', id: 'rail.lamp_amber' }).ok, true, 'rival 1 cosmetic');
  assert.equal(M.equip(s, { slot: 'trail', id: null }).ok, true);
  assert.equal(M.equip(s, { slot: 'title', id: null }).reason, 'invalid');
  const owned = { ...s, cosmetics: { ...s.cosmetics, owned: ['livery.works.nib', 'title.master.nib'] } };
  assert.equal(M.equip(owned, { slot: 'livery', id: 'livery.works.nib', carId: 'thimble' }).reason, 'locked', 'Works livery fits its own car only');
  assert.equal(M.equip(owned, { slot: 'title', id: 'title.master.nib' }).save.profile.title, 'title.master.nib');
  assert.equal(M.selectCar(s, 'thimble').save.garage.current, 'thimble');
  assert.equal(M.selectCar(s, 'glint').reason, 'not_owned');
  assert.equal(M.setProfileName(s, '  Josie ').save.profile.name, 'Josie');
  assert.equal(M.setProfileName(s, 'x'.repeat(13)).reason, 'invalid');
});

test('first session (02 §12): coins, stars, purchases and unlock moments line by line', () => {
  let s = newSave(false);
  assert.deepEqual([M.isUnlocked(s, 'career'), M.eventState(s, 'L1E1'), M.careerView(s).nextGoal.type], [false, 'locked', 'tutorial']);
  const tut = M.completeTutorial(s);
  assert.deepEqual([tut.coins, tut.save.wallet.coins, M.completeTutorial(tut.save).reason], [150, 150, 'already_done']);
  s = tut.save;
  assert.deepEqual(range(8).map((k) => M.eventState(s, `L1E${k}`)), ['open', 'open', ...Array(6).fill('locked')]);
  const feats = (x) => Object.entries(M.unlocks(x).features).filter(([, v]) => v).map(([k]) => k);
  assert.deepEqual(feats(s), ['career']);
  // L1E1: a win with one bonus pays round10(80 x 1.10) = 90 plus stars 1 and 2 (120)
  let out = commit(s, run('L1E1', 'nib', { position: 1, marginToNext: 1.2, fastestLapOfRace: true, overtakes: 2, distanceM: 1950 }));
  assert.deepEqual([out.breakdown.purseCoins, out.breakdown.newStars, out.breakdown.starCoins, out.breakdown.total], [90, [1, 2], 120, 210]);
  assert.ok(out.breakdown.unlocks.includes('feature:garage') && out.breakdown.unlocks.includes('feature:versus') && out.breakdown.unlocks.includes('event:L1E3'));
  s = M.buyUpgrade(M.buyUpgrade(out.save, 'nib', 'motor', NO_HOOKS).save, 'nib', 'tires', NO_HOOKS).save;
  assert.deepEqual([s.wallet.spent, M.carRating(s, 'nib')], [130, 204]);
  // L1E2: P3 with 3 boosts pays 70 and stars 1 and 3; daily missions unlock
  out = commit(s, run('L1E2', 'nib', { position: 3, boostsFired: 3, overtakes: 3, distanceM: 3250 }));
  assert.deepEqual([out.breakdown.purseCoins, out.breakdown.newStars, out.breakdown.total], [70, [1, 3], 190]);
  assert.ok(out.breakdown.unlocks.includes('feature:missions'));
  // L1E3: bronze pays 80, star 1 (60) and the T2 class C bronze medal (30); TA, Daily Challenge and streak unlock
  const m = M.eventConfig('L1E3').medals;
  out = commit(out.save, run('L1E3', 'nib', { lapTimes: [m.bronze + 1, m.bronze - 0.1, m.bronze + 0.5, m.bronze + 0.3], bestLap: 0 }));
  assert.deepEqual([out.breakdown.purseCoins, out.breakdown.starCoins, out.breakdown.medalCoins, out.breakdown.total], [80, 60, 30, 170]);
  for (const f of ['timeAttack', 'ghostLinks', 'dailyChallenge', 'streak']) assert.ok(out.breakdown.unlocks.includes(`feature:${f}`), f);
  // L1E4: P3 pays 80 and star 1; then five upgrades for 320 take the Nib from PR 204 to 210
  out = commit(out.save, run('L1E4', 'nib', { position: 3, overtakes: 3, distanceM: 2730 }));
  assert.deepEqual([out.breakdown.purseCoins, out.breakdown.starCoins], [80, 60]);
  s = out.save;
  for (const t of ['magnet', 'brakes', 'cap', 'chassis', 'motor']) s = M.buyUpgrade(s, 'nib', t, NO_HOOKS).save;
  assert.deepEqual([s.wallet.spent, M.carRating(s, 'nib'), s.stats.upgradesBought], [450, 210, 7]);
  // L1E5: bronze with the edge-rider bonus pays 50 and star 1
  const th = M.eventConfig('L1E5').thresholds;
  out = commit(s, run('L1E5', 'nib', { edgeScore: th.bronze + 20, edgeTime: 24, distanceM: 2000 }));
  assert.deepEqual([out.breakdown.purseCoins, out.breakdown.starCoins, out.breakdown.bonuses], [50, 60, [{ id: 'edge_rider', pct: 10 }]]);
  s = out.save;
  assert.deepEqual([s.wallet.earned, s.wallet.spent, s.wallet.coins, M.totalStars(s)], [970, 450, 520, 7]);
  assert.deepEqual(feats(s), ['career', 'garage', 'versus', 'missions', 'timeAttack', 'ghostLinks', 'dailyChallenge', 'streak']);
  const view = M.careerView(s);
  assert.deepEqual([view.totalStars, view.leagues[0].rival.starsMissing, view.leagues[0].rival.passesMissing, view.nextGoal.type], [7, 5, 1, 'rival_gate']);
  assert.deepEqual(view.leagues[0].events.map((e) => e.state), ['passed', 'passed', 'passed', 'passed', 'passed', 'open', 'open', 'locked', 'locked']);
  assert.deepEqual([view.leagues[1].unlocked, view.leagues[1].next], [false, { type: 'rival', rival: 1 }]);
  // tutorial flags
  const tip = M.markTipSeen(s, 'boost');
  assert.deepEqual([tip.first, M.markTipSeen(tip.save, 'boost').first, M.setTutorialStep(s, 3) === s, M.markSeen(s, 'car.nib').ui.seen], [true, false, true, ['car.nib']]);
  assert.equal(M.clearToasts(s).ui.toasts.length, 0);
  assert.equal(M.skipTutorial(newSave(false)).reason, 'locked');
});

test('unlock schedule (02 §1.7) and derived views across the career', () => {
  const at = (n) => saveWith(leaguePassed(n));
  const f = (s, id) => M.isUnlocked(s, id);
  assert.deepEqual([f(at(0), 'ranked'), f(at(1), 'ranked'), f(at(1), 'tuning.gear'), f(at(2), 'tuning.magnet'), f(at(3), 'tuning.magnet')], [false, true, true, false, true]);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => M.CLASS_IDS.filter((c) => M.unlocks(at(n)).licences[c]).join('')), ['C', 'CB', 'CB', 'CBA', 'CBAS']);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((n) => M.unlocks(at(n)).dealership), [['thimble'], ['thimble', 'ratchet'], ['thimble', 'ratchet', 'filament'],
    ['thimble', 'ratchet', 'filament', 'anvil'], ['thimble', 'ratchet', 'filament', 'anvil', 'cathode'], ['thimble', 'ratchet', 'filament', 'anvil', 'cathode'],
    ['thimble', 'ratchet', 'filament', 'anvil', 'cathode']]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((n) => M.economyMultiplier(at(n))), [1.0, 1.3, 1.7, 2.2, 2.8, 3.5, 3.5]);
  assert.deepEqual(Object.keys(at(6).garage.cars).sort(), ['arclight', 'glint', 'nib', 'nullpoint', 'skitter']);
  assert.ok(at(6).cosmetics.owned.includes('title.voltline_champion') && f(at(6), 'credits') && M.careerView(at(6)).champion);
  assert.equal(M.canEnterEvent(at(2), 'L3E1', 'nib').reason, 'wrong_class');
  assert.equal(M.canEnterEvent(at(2), 'L3E1', 'skitter').ok, true);
  assert.equal(M.canEnterEvent(at(2), 'L4E1', 'skitter').reason, 'locked');
  // the rival duel needs both the star gate and 6 passed regular events
  const five = Object.fromEntries(range(5).map((k) => [`L1E${k}`, 7]));
  assert.deepEqual(M.eventStatus(saveWith(five), 'L1B'), { state: 'locked', missing: { type: 'gate', stars: 0, passes: 1 } });
  assert.deepEqual(M.eventStatus(newSave(), 'L1E5').missing, { type: 'passes', count: 3 });
  const six = Object.fromEntries(range(6).map((k) => [`L1E${k}`, 1]));
  assert.deepEqual(M.eventStatus(saveWith(six), 'L1B').missing, { type: 'gate', stars: 6, passes: 0 });
  // Time Attack pairs and completion
  const pairs = M.timeAttackView(at(3));
  assert.equal(pairs.length, 44);
  assert.deepEqual(pairs.filter((p) => p.available).map((p) => p.key), ['T1:C', 'T1:B', 'T2:C', 'T2:B', 'T3:C', 'T3:B', 'T4:C', 'T4:B', 'T5:C', 'T5:B', 'T6:C', 'T6:B', 'T7:C', 'T7:B', 'T8:C', 'T8:B']);
  assert.deepEqual(M.completion(at(6)).parts, { stars: 54, medals: 0, achievementTiers: 0, upgradeLevels: 0, cars: 5 });
  // debug grant (SPEC §6): unlock everything / reach a star count / add coins without racing
  const g = M.debugGrant(newSave(false), { unlockAll: true, coins: 5000 }, TODAY);
  assert.deepEqual([M.totalStars(g), M.rivalsBeaten(g), Object.keys(g.garage.cars).length, g.wallet.coins, M.repairSave(M.clone(g)).fixes], [54, 6, 5, 15600, []]);
  const g2 = M.debugGrant(newSave(), { stars: 31 });
  assert.deepEqual([M.totalStars(g2), M.highestLeague(g2), M.starMask(g2, 'L2E2'), M.starMask(g2, 'L2E3'), g2.career.events.L2E3], [31, 2, 1, 0, undefined]);
  // the "stuck" hint appears after three failed attempts when an upgrade is affordable
  let s = commit(newSave(), run('L1E1', 'nib', { position: 3 })).save;
  for (let i = 0; i < 3; i++) s = commit(s, run('L1E2', 'nib')).save;
  const hint = M.upgradeHint(s, 'L1E2', 'nib');
  assert.deepEqual([s.career.events.L1E2.failStreak, hint.track, hint.price, hint.recPR, hint.yourPR], [3, 'brakes', 40, 200, 200]);
  assert.equal(M.upgradeHint(s, 'L1E1', 'nib'), null);
});

// ----------------------------------------------------------------------------------------------- save
const clockOpts = () => { let n = 0; return { now: () => `2026-12-09T10:00:${String(n++ % 60).padStart(2, '0')}Z`, today: () => TODAY, random: () => 0.25 }; };

test('save: round trip through two alternating checksummed slots', () => {
  const st = M.memoryStorage();
  const store = M.createStore(st, clockOpts());
  const first = store.load();
  assert.deepEqual([first.status, first.source, first.notice, first.save.rev, first.save.seed], ['ok', 'fresh', null, 0, 1073741824]);
  let save = saveWith({ ...leaguePassed(2), L1E1: 7 }, 4321);
  save = M.buyCar(save, 'thimble').save;
  save.profile.name = 'Zoë ✓🚗';
  save.futureKey = { kept: true };                                      // unknown keys are preserved
  const slots = [];
  for (let i = 0; i < 4; i++) {
    const w = store.write(save);
    assert.equal(w.ok, true);
    slots.push(w.slot);
    save = w.save;
    assert.deepEqual(store.load().save, save, 'load(write(save)) is identical');
  }
  assert.deepEqual([slots, save.rev], [['a', 'b', 'a', 'b'], 4]);
  const a = JSON.parse(st.getItem(M.SAVE_KEYS.a));
  assert.deepEqual([Object.keys(a), a.rev, a.sum, a.sum.length], [['rev', 'sum', 'save'], 3, M.fnv1aHex(JSON.stringify(a.save)), 8]);
  assert.deepEqual([M.fnv1aHex(''), M.fnv1aHex('a'), M.fnv1aHex('foobar')], ['811c9dc5', 'e40c292c', 'bf9cf968']);
  assert.deepEqual(st.keys().sort(), [M.SAVE_KEYS.a, M.SAVE_KEYS.b]);
  assert.ok(st.getItem(M.SAVE_KEYS.b).length < 40000, 'inside the 40 KB budget');
});

test('save: corruption recovery (other slot, then backup, then fresh), stale tab, quota', () => {
  const st = M.memoryStorage();
  const store = M.createStore(st, clockOpts());
  let save = store.write(saveWith(leaguePassed(1), 500)).save;          // rev 1 in a
  const older = save;
  save = store.write(M.buyUpgrade(save, 'nib', 'motor').save).save;      // rev 2 in b
  // newest slot damaged (truncated / bit flip / wrong sum): fall back to the other slot
  for (const damage of [(t) => t.slice(0, t.length - 20), (t) => t.replace('"coins":', '"coins":1'), (t) => t.replace(/"sum":"[0-9a-f]{8}"/, '"sum":"00000000"'), () => 'not json']) {
    const good = st.getItem(M.SAVE_KEYS.b);
    st.setItem(M.SAVE_KEYS.b, damage(good));
    const l = store.load();
    assert.deepEqual([l.source, l.notice, l.corrupt, l.save.rev], ['a', 'slot_recovered', ['b'], 1]);
    assert.deepEqual(l.save, older);
    st.setItem(M.SAVE_KEYS.b, good);
  }
  // the next write lands on the damaged slot and repairs the pair
  st.setItem(M.SAVE_KEYS.b, '{broken');
  const w = store.write(older);
  assert.deepEqual([w.ok, w.slot, w.save.rev, store.load().source], [true, 'b', 2, 'b']);
  // both slots damaged: the backup is used; nothing at all: fresh save with a one-time notice
  st.setItem(M.SAVE_KEYS.backup, st.getItem(M.SAVE_KEYS.a));
  st.setItem(M.SAVE_KEYS.a, 'x');
  st.setItem(M.SAVE_KEYS.b, 'y');
  let l = store.load();
  assert.deepEqual([l.source, l.notice, l.save.wallet.coins, l.corrupt], ['backup', 'restored_backup', older.wallet.coins, ['a', 'b']]);
  st.setItem(M.SAVE_KEYS.backup, 'z');
  l = store.load();
  assert.deepEqual([l.source, l.notice, l.save.wallet.coins, M.totalStars(l.save)], ['fresh', 'save_lost', 0, 0]);
  // stale tab: another tab wrote a higher rev; the in-memory mutation is discarded and the stored save returned
  const st2 = M.memoryStorage();
  const tabA = M.createStore(st2, clockOpts());
  const tabB = M.createStore(st2, clockOpts());
  const base = tabA.write(saveWith(leaguePassed(1), 300)).save;
  const fromB = tabB.write(M.buyUpgrade(tabB.load().save, 'nib', 'tires').save).save;
  assert.deepEqual([tabA.isStale(base), tabB.isStale(fromB)], [true, false]);
  const stale = tabA.write(M.buyUpgrade(base, 'nib', 'motor').save);
  assert.deepEqual([stale.ok, stale.reason, stale.save], [false, 'stale', fromB]);
  // quota: received ghosts, then the daily ghost, are deleted and the write retried; settings are never touched
  const size = (o) => sum(Object.entries(o).map(([k, v]) => k.length + v.length));
  const st3 = M.memoryStorage({ 'voltline.settings': '{"vol":1}', 'voltline.ghost.rx.aa': 'g'.repeat(3000), 'voltline.ghost.daily': 'd'.repeat(3000), 'voltline.ghost.T1.C': 'p'.repeat(100) });
  const s3 = M.createStore(st3, clockOpts());
  let cur = s3.write(saveWith(leaguePassed(1))).save;
  cur = s3.write(cur).save;
  st3.quotaBytes = size(st3.dump()) + 200;                              // full: a rewrite of a slot no longer fits
  cur.profile.name = 'LongerName12';
  cur.ui.seen = range(40).map((i) => `seen.${i}`);
  let q = s3.write(cur);
  assert.deepEqual([q.ok, q.freed, st3.getItem('voltline.ghost.rx.aa'), st3.getItem('voltline.ghost.daily') !== null], [true, ['voltline.ghost.rx.aa'], null, true]);
  st3.quotaBytes = 10;
  q = s3.write(q.save);
  assert.deepEqual([q.ok, q.reason, q.save.rev, st3.getItem('voltline.ghost.daily'), st3.getItem('voltline.settings'), st3.getItem('voltline.ghost.T1.C').length],
    [false, 'quota', 4, null, '{"vol":1}', 100]);
});

test('save: deep merge, repair, migration, newer schema, export / import / reset', () => {
  // merge: missing keys get defaults, wrong types are replaced, unknown keys survive
  const partial = { schema: 1, rev: 7, wallet: { coins: 90 }, career: { events: { L1E1: { stars: 3 } } }, garage: 'oops', mystery: [1, 2] };
  let n = M.normaliseSave(partial, { today: TODAY });
  assert.equal(n.status, 'ok');
  assert.deepEqual([n.save.wallet, n.save.career.events.L1E1, n.save.mystery, n.save.garage.current, n.save.streak.shields],
    [{ coins: 90, earned: 90, spent: 0 }, { ...M.newEventRecord(), stars: 3, plays: 1 }, [1, 2], 'nib', 1]);
  assert.deepEqual(Object.keys(n.save).filter((k) => k !== 'mystery'), Object.keys(M.defaultSave()));
  // repair: clamps, drops unknown ids, resets unowned equipment, re-grants rival bundles
  const broken = newSave();
  Object.assign(broken.wallet, { coins: 5e9, earned: 12, spent: -4 });
  broken.career.events = { L1E1: { stars: 99, plays: 2 }, L9E1: { stars: 7 }, L1B: { stars: 1, plays: 1 }, L2B: { stars: 1, plays: 1 } };
  broken.garage.cars.nib.up = { motor: 9, tires: -2, magnet: 2.7, brakes: 'x', cap: 6, chassis: 0 };
  broken.garage.cars.nib.tune = { def: { gear: 11, magnet: -9 }, byTrack: { T1: { gear: 1.4 }, T77: { gear: 1 } } };
  broken.garage.cars.nib.look.paint = 'paint.unobtainium';
  broken.garage.cars.warpcar = M.newCarRecord('nib');
  broken.garage.current = 'warpcar';
  broken.cosmetics.owned = ['paint.teal', 'paint.teal', 'bogus', 7];
  broken.cosmetics.equipped.rail = 'rail.gold';
  broken.profile.title = 'title.emperor';
  broken.profile.name = 'A very long player name';
  broken.commits = range(30).map((i) => `r${i}`);
  const rep = M.repairSave(M.mergeDefaults(broken, M.defaultSave()), { today: TODAY });
  const r = rep.save;
  assert.deepEqual([r.wallet.coins, r.wallet.earned - r.wallet.spent, r.career.events.L1E1.stars, r.career.events.L9E1], [M.COIN_MAX, M.COIN_MAX, 7, undefined]);
  assert.deepEqual(r.garage.cars.nib.up, { motor: 6, tires: 0, magnet: 2, brakes: 0, cap: 6, chassis: 0 });
  assert.deepEqual(r.garage.cars.nib.tune, { def: { gear: 4, magnet: -4 }, byTrack: { T1: { gear: 1, magnet: 0 } } });
  assert.deepEqual([r.garage.cars.nib.look.paint, r.garage.cars.warpcar, r.garage.current, r.cosmetics.equipped.rail, r.profile.title, r.profile.name],
    ['paint.volt_yellow', undefined, 'nib', 'rail.cyan', 'title.rookie', 'A very long']);   // cut to 12, trimmed (R2-META-05)
  assert.deepEqual([r.career.rivalRewards, !!r.garage.cars.skitter, r.commits.length, r.commits[19]], [2, true, 20, 'r30']);
  assert.deepEqual(r.cosmetics.owned, ['paint.teal', 'rail.lamp_amber', 'spark.arcade_magenta']);
  assert.ok(rep.fixes.length >= 10);
  assert.deepEqual(M.repairSave(M.clone(r), { today: TODAY }), { save: r, fixes: [] }, 'repair is idempotent');
  assert.equal(M.normaliseSave({ nope: 1 }).status, 'invalid');
  assert.equal(M.normaliseSave([1]).status, 'invalid');
  // migration mechanism: a fixture from a (hypothetical) schema 0 is carried to schema 1 by an injected migration
  const fixture0 = { schema: 0, rev: 3, money: 250, career: { events: {} } };
  const migrations = { 0: (s) => ({ ...s, schema: 1, wallet: { coins: s.money, earned: s.money, spent: 0 }, money: undefined }) };
  assert.equal(M.normaliseSave(fixture0, { migrations }).status, 'invalid', 'schema below 1 is not a save');
  const mig = M.migrateSave(fixture0, migrations, 1);
  assert.deepEqual([mig.ok, mig.save.schema, mig.save.wallet.coins, fixture0.schema], [true, 1, 250, 0]);
  assert.equal(M.migrateSave({ schema: 0 }, {}, 1).ok, false);
  assert.equal(M.migrateSave({ schema: 0 }, { 0: (s) => s }, 1).ok, false, 'a migration must raise the schema');
  // a save from a newer app is never modified: export offered, data parked in the backup, fresh start on request
  const st = M.memoryStorage();
  const store = M.createStore(st, clockOpts());
  const future = { ...saveWith(leaguePassed(1), 777), schema: 2, rev: 40, newThing: { x: 1 } };
  st.setItem(M.SAVE_KEYS.a, M.encodeSlot(future));
  const before = st.getItem(M.SAVE_KEYS.a);
  let l = store.load();
  assert.deepEqual([l.status, l.save, st.getItem(M.SAVE_KEYS.a) === before, st.getItem(M.SAVE_KEYS.backup) === before], ['newer_schema', null, true, true]);
  assert.deepEqual(M.parseExport(l.exportText).raw, future);
  assert.deepEqual([store.write(store.fresh()).reason, store.importPreview(l.exportText).reason], ['newer_schema', 'schema_newer']);
  const started = store.startFresh();
  assert.deepEqual([started.ok, store.load().status, st.getItem(M.SAVE_KEYS.backup) === before], [true, 'ok', true]);
  // export / import: checksum and schema validated, summary shown, current save kept in the backup
  const st2 = M.memoryStorage({ 'voltline.settings': '{"q":"low"}', 'voltline.ghost.T1.C': 'ghost', 'voltline.ghost.rx.zz': 'rx' });
  const s2 = M.createStore(st2, clockOpts());
  const mine = s2.write(saveWith({ ...leaguePassed(3), L1E1: 7 }, 9000)).save;
  const text = s2.exportText(mine);
  assert.match(text, /^VL1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
  assert.equal(s2.importPreview(text.slice(0, 40) + 'A' + text.slice(41)).reason, 'checksum');
  assert.equal(s2.importPreview('VL2.abc.00000000').reason, 'format');
  assert.equal(s2.importPreview('hello').reason, 'format');
  const other = M.createStore(M.memoryStorage(), clockOpts());
  const theirs = other.write(saveWith(leaguePassed(1), 123)).save;
  const preview = s2.importPreview(other.exportText(theirs));
  assert.deepEqual([preview.ok, preview.summary.coins, preview.summary.stars, preview.summary.cars], [true, theirs.wallet.coins, 9, 1]);
  const imp = s2.importApply(other.exportText(theirs));
  assert.deepEqual([imp.ok, imp.save.rev, s2.load().save.wallet.coins, M.decodeSlot(st2.getItem(M.SAVE_KEYS.backup)).save], [true, 2, theirs.wallet.coins, mine]);
  // reset: slots and ghosts cleared, settings and a backup kept, shakedown skippable on the new save
  const res = s2.reset();
  assert.deepEqual([res.ok, res.save.wallet.coins, res.save.tutorial.done, res.save.tutorial.skippable, res.save.rev], [true, 0, false, true, 1]);
  assert.deepEqual([st2.getItem('voltline.settings'), st2.getItem('voltline.ghost.T1.C'), st2.getItem('voltline.ghost.rx.zz')], ['{"q":"low"}', null, null]);
  assert.equal(M.decodeSlot(st2.getItem(M.SAVE_KEYS.backup)).save.wallet.coins, theirs.wallet.coins);
  const skipped = M.skipTutorial(res.save);
  assert.deepEqual([skipped.ok, skipped.save.tutorial.done, skipped.save.wallet.coins, M.eventState(skipped.save, 'L1E1')], [true, true, 0, 'open']);
  // extension points: other modules add defaults and repairs without touching save.js
  M.registerSaveDefaults((d) => { d.ranked.recent = []; });
  M.registerRepair((s, fixes) => { if (s.ranked.recent.length > 2) { s.ranked.recent = s.ranked.recent.slice(-2); fixes.push('ranked.recent trimmed'); } });
  n = M.normaliseSave({ ...M.clone(mine), ranked: { ...mine.ranked, recent: ['T1', 'T2', 'T3'] } });
  assert.deepEqual([M.defaultSave().ranked.recent, M.normaliseSave(M.clone(mine)).save.ranked.recent, n.save.ranked.recent, n.fixes], [[], [], ['T2', 'T3'], ['ranked.recent trimmed']]);
});
