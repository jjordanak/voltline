// Scripted full-career playthrough (02 §6.4 pacing model, §15.3 checks 7 and 8) for the meta core.
// Run: node --test tests/meta/career.test.mjs     The measured numbers are printed as TAP diagnostics (# lines).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import { NO_HOOKS, sum, range, newSave, run, commit, nextId } from './helpers.mjs';

// A synthetic player driven by the knobs of 02 §6.4 (attempts per event, stars per event) plays the whole career
// through commitResult. Runs are synthesised by searching a small grid of RaceResults for one whose star mask,
// judged by the real objective evaluator, is the wanted one.
const TIERS = ['bronze', 'silver', 'gold'];
const cartesian = (lists) => lists.reduce((acc, l) => acc.flatMap((a) => l.map((x) => [...a, x])), [[]]);
const prefer = (pref, all) => [...pref.filter((x) => all.includes(x)), ...all.filter((x) => !pref.includes(x))];
const maskOf = (flags) => flags.reduce((m, f, i) => m | (f ? 1 << i : 0), 0);
const dither = () => { let acc = 0; return (x, lo = 0, hi = 99) => { acc += x; const n = Math.min(hi, Math.max(lo, Math.round(acc))); acc -= n; return n; }; };

function knobsFor(cfg, style) {
  const kinds = new Set(cfg.stars.flatMap((s) => s.all.map((c) => (c.unit === 'tier' ? `${c.k}:tier` : c.k))));
  const solo = cfg.fieldSize === 1;
  const laps = cfg.laps || Math.max(2, Math.round(cfg.durationS / cfg.ref.parLap));
  const pick = (kind, all) => (kinds.has(kind) ? all : [all[0]]);
  return { laps, knobs: {
    pos: solo ? [1] : prefer(style.pos || [], range(cfg.fieldSize)),
    tier: solo ? prefer(style.tier || [], [0, 1, 2, 3]) : [0],
    lapsAt: pick('lapsUnder', [1, 2, laps]),
    deslots: kinds.has('deslots') ? (style.clean ? [0, 1, 2] : [1, 0, 2]) : [style.clean ? 0 : 1],
    boosts: pick('boosts', [3, 2, 6, 0]),
    passes: pick('passes', [3, 6, 9]),
    time: pick('time', [1.08, 1.0]),
    bestLap: pick('bestLap', [1.05, 0.99]),
    edge: kinds.has('edge') ? (style.edge ? ['rider', 'ref', 'low'] : ['low', 'ref']) : [style.edge ? 'rider' : 'low'],
    draft: pick('draft', [4, 20]),
    laneChanges: pick('laneChanges', [5, 1]),
    lanes: (kinds.has('avoidLane') || kinds.has('laneShare')) ? ['spread', 'avoid1', 'lane3'] : ['spread'],
    hits: pick('hitsGiven', [0, 1]),
    led: pick('ledLaps', [1, 3, 4, laps]),
    margin: pick('margin', [0.8, 3.5]),
  } };
}

function buildRun(cfg, carId, k, style, laps) {
  const solo = cfg.fieldSize === 1;
  const win = !solo && k.pos === 1;
  let total; let lapTimes; let bestLap; let edgeScore = 0;
  let overtakes = solo ? 0 : Math.max(k.passes, cfg.gridPos - k.pos);
  if (cfg.mode === 'TA') {
    const slow = cfg.medals.bronze + 0.6;
    const fast = k.tier === 0 ? slow : cfg.medals[TIERS[k.tier - 1]] - 0.05;
    const n = k.tier === 0 ? 0 : Math.min(k.lapsAt, laps);
    lapTimes = range(laps).map((i) => (i <= n ? fast : slow));
    total = sum(lapTimes);
    bestLap = Math.min(...lapTimes);
  } else {
    total = cfg.durationS || k.time * cfg.ref.parTime - (k.time === 1.0 ? 0.5 : 0);
    bestLap = k.bestLap * cfg.ref.parLap;
    lapTimes = Array(laps).fill(cfg.durationS ? cfg.ref.parLap * 1.05 : Math.max(bestLap, (total - 3) / laps));
    lapTimes[laps - 1] = bestLap;
    if (cfg.mode === 'EDGE') edgeScore = k.tier === 0 ? cfg.thresholds.bronze - 100 : cfg.thresholds[TIERS[k.tier - 1]] + 10;
    if (cfg.mode === 'RUSH') overtakes = k.tier === 0 ? cfg.thresholds.bronze - 1 : cfg.thresholds[TIERS[k.tier - 1]];
  }
  const edgeShare = cfg.mode === 'EDGE' ? 0.4 : (k.edge === 'rider' ? 0.18 : 0.06);
  const edgeTime = k.edge === 'ref' ? 0.95 * cfg.ref.edgeTime : edgeShare * total;
  let pal = Array(laps).fill(solo ? 1 : k.pos);
  if (win) { const led = Math.min(k.led, laps); pal = range(laps).map((i) => (i > laps - led ? 1 : Math.max(2, cfg.gridPos - i + 1))); }
  const share = k.lanes === 'avoid1' ? [0, 0.5, 0.5, 0] : (k.lanes === 'lane3' ? [0.1, 0.2, 0.7, 0] : Array(cfg.lanes).fill(1 / cfg.lanes));
  return {
    resultId: nextId('p'), context: `career:${cfg.id}`, mode: cfg.mode, trackId: cfg.track.id, trackSlot: cfg.trackSlot,
    classId: cfg.classId, carId, finished: true, fieldSize: cfg.fieldSize, gridPos: cfg.gridPos, position: k.pos,
    positionAtLapEnd: pal, totalTime: total, lapTimes, bestLap, marginToNext: solo ? 0 : (win ? k.margin : -(1 + k.pos)),
    fastestLapOfRace: !solo && !!style.fl, deslots: k.deslots, nearSaves: 1, maxDeslotSpeedFrac: k.deslots ? 0.7 : 0,
    edgeTime, longestEdgeChain: 2.5, edgeScore, overtakes, boostOvertakes: 1, draftOvertakes: 1, timesPassed: 1,
    boostsFired: k.boosts, draftTime: solo ? 0 : k.draft, laneChanges: k.laneChanges,
    laneTime: range(cfg.lanes, 0).map((i) => (share[i] || 0) * total), hitsGiven: k.hits, hitsTaken: 0,
    cleanLaps: k.deslots ? 1 : laps, ledLaps: pal.filter((p) => p === 1).length,
    medal: 0, lapsUnder: { bronze: 0, silver: 0, gold: 0 },             // left for meta to recompute
    distanceM: Math.round(total * 33 * Math.pow(cfg.recPR / 200, 0.44)),
  };
}

/** First run (in knob preference order) whose star mask is the earliest possible entry of `masks`. */
function synth(cfg, carId, masks, style = {}) {
  const { laps, knobs } = knobsFor(cfg, style);
  const names = Object.keys(knobs);
  const found = new Map();
  for (const combo of cartesian(names.map((n) => knobs[n]))) {
    const result = buildRun(cfg, carId, Object.fromEntries(names.map((n, i) => [n, combo[i]])), style, laps);
    const prep = M.sanitiseResult(result);
    if (cfg.mode === 'TA') {
      prep.medal = M.medalForLap(prep.bestLap, cfg.medals);
      for (const t of [...TIERS, 'volt']) prep.lapsUnder[t] = prep.lapTimes.filter((x) => x <= cfg.medals[t]).length;
    }
    const mask = maskOf(M.evalStars(cfg, prep));
    if (!found.has(mask)) found.set(mask, result);
    if (mask === masks[0]) break;
  }
  for (const m of masks) if (found.has(m)) return { result: found.get(m), mask: m };
  return null;
}

/** 02 §15.3 check 7: nothing a commit does can reduce coins, stars, medals, unlocks or stats (except cleanStreak). */
function assertMonotonic(a, b, what) {
  assert.ok(b.wallet.earned >= a.wallet.earned && b.wallet.coins >= a.wallet.coins, `${what}: coins`);
  assert.equal(b.wallet.coins, b.wallet.earned - b.wallet.spent, `${what}: wallet invariant`);
  for (const [id, rec] of Object.entries(a.career.events)) assert.equal(b.career.events[id].stars & rec.stars, rec.stars, `${what}: stars ${id}`);
  for (const [k, v] of Object.entries(a.stats)) {
    if (k === 'cleanStreak') continue;
    if (Array.isArray(v)) assert.ok(v.every((x) => b.stats[k].includes(x)), `${what}: stats.${k}`);
    else assert.ok(b.stats[k] >= v, `${what}: stats.${k}`);
  }
  for (const [k, rec] of Object.entries(a.timeAttack)) {
    assert.ok(b.timeAttack[k].medal >= rec.medal && b.timeAttack[k].medalPaid >= rec.medalPaid && b.timeAttack[k].bestLap <= rec.bestLap, `${what}: medal ${k}`);
  }
  for (const [id, rec] of Object.entries(a.garage.cars)) assert.ok(b.garage.cars[id].odoM >= rec.odoM && b.garage.cars[id].masteryPaid >= rec.masteryPaid, `${what}: car ${id}`);
  assert.ok(a.cosmetics.owned.every((x) => b.cosmetics.owned.includes(x)), `${what}: cosmetics`);
  const ub = new Set(M.unlockIds(b));
  assert.ok(M.unlockIds(a).every((x) => ub.has(x)), `${what}: unlocks`);
}

const STYLES = [{ clean: true, fl: true }, {}, { edge: true }, { clean: true }];
const CAR = { C: 'nib', B: 'skitter', A: 'glint', S: 'arclight' };
const PARITY = [{ nib: 2 }, { nib: 5 }, { skitter: 3 }, { skitter: 5 }, { glint: 4 }, { nib: 6, skitter: 5, glint: 5, arclight: 3 }];
const FAIL = { pos: [4, 5, 6, 3, 2], tier: [0] };
const PASS = { 1: { masks: [1, 3, 5, 7], pos: [3, 2, 1], tier: [1, 2, 3] }, 2: { masks: [3, 5, 7, 1], pos: [1, 2, 3], tier: [2, 3, 1] },
  3: { masks: [7, 3, 5, 1], pos: [1, 2, 3], tier: [3, 2, 1] } };

function playCareer(profile) {
  let save = newSave();
  let attemptNo = 0;
  const log = range(6).map((league) => ({ league, attempts: 0, raceS: 0, purse: 0, side: 0, stars: 0, rival: 0, medals: 0, mastery: 0,
    leagueMastery: 0, topUps: 0, payout: 0, bonus: 0, spent: 0, starsAtDuel: 0, parity: false }));
  const dA = dither(); const dS = dither(); const dT = dither(); const dSide = dither();

  const buyParity = (L) => {
    for (;;) {
      let best = null;
      for (const [carId, target] of Object.entries(PARITY[L - 1])) {
        const rec = save.garage.cars[carId];
        if (!rec) continue;
        for (const t of M.UPGRADE_TRACKS) {
          const price = rec.up[t] < target ? M.upgradeCost(t, rec.up[t] + 1, M.carDef(carId).classId) : Infinity;
          if (price <= save.wallet.coins && (!best || price < best.price)) best = { carId, t, price };
        }
      }
      if (!best) break;
      const out = M.buyUpgrade(save, best.carId, best.t, NO_HOOKS);
      assert.equal(out.ok, true);
      log[L - 1].spent += out.price;
      save = out.save;
    }
    log[L - 1].parity = Object.entries(PARITY[L - 1]).every(([c, t]) => M.UPGRADE_TRACKS.every((u) => save.garage.cars[c].up[u] >= t));
  };

  const attempt = (L, cfg, masks, stylePos) => {
    const pickRun = synth(cfg, CAR[cfg.classId], masks, { ...STYLES[attemptNo++ % STYLES.length], ...stylePos });
    assert.ok(pickRun, `${cfg.id}: no synthetic run for masks ${masks}`);
    const out = commit(save, pickRun.result);
    assert.equal(out.ok, true, `${cfg.id}: ${out.reason}`);
    assert.equal(maskOf(out.breakdown.stars), pickRun.mask, `${cfg.id}: commit and evaluator agree on the stars`);
    assertMonotonic(save, out.save, cfg.id);
    const b = out.breakdown;
    assert.equal(b.total, out.save.wallet.earned - save.wallet.earned, `${cfg.id}: breakdown total is what was paid`);
    save = out.save;
    const row = log[L - 1];
    row.attempts += 1; row.raceS += cfg.nominalS + 40; row.purse += b.purseCoins; row.stars += b.starCoins; row.rival += b.rivalBonus;
    row.medals += b.medalCoins; row.leagueMastery += b.leagueMastery; row.mastery += sum(b.carMastery.map((x) => x.coins));
    row.payout += b.payoutFraction; row.bonus += sum(b.bonuses.map((x) => x.pct));
    buyParity(L);
    return out;
  };

  // One more star from an event that still has one to give, newest league first (1.6 attempts per star).
  const topUp = (L) => {
    for (let l = L; l >= 1; l--) {
      for (const e of M.leagueEvents(l)) {
        const cur = M.starMask(save, e.id);
        if (cur === 7 || M.eventState(save, e.id) === 'locked' || (e.isRival && !(cur & 1))) continue;
        const cfg = M.eventConfig(e.id);
        const gain = range(8, 0).filter((m) => { const add = m & ~cur; return add === 1 || add === 2 || add === 4; })
          .sort((x, y) => ((y | cur) === y) - ((x | cur) === x));
        if (!synth(cfg, CAR[cfg.classId], gain, PASS[2])) continue;
        const same = range(8, 0).filter((m) => (m & ~cur) === 0).sort((x, y) => y - x);
        for (let i = dT(profile.topUpAttempts, 1); i > 1; i--) attempt(L, cfg, same, PASS[1]);
        const before = M.totalStars(save);
        attempt(L, cfg, gain, PASS[2]);
        assert.equal(M.totalStars(save), before + 1);
        log[L - 1].topUps += 1;
        return;
      }
    }
    assert.fail('no event left to top up from');
  };

  for (let L = 1; L <= 6; L++) {
    assert.deepEqual([M.leagueUnlocked(save, L), M.highestLeague(save)], [true, L], `league ${L} is the frontier`);
    if (L < 6) assert.equal(commit(save, run(`L${L + 1}E1`, CAR[M.eventDef(`L${L + 1}E1`).classId])).ok, false, 'next league is closed');
    for (const e of M.leagueEvents(L)) {
      const cfg = M.eventConfig(e.id);
      if (e.isRival) {
        const gate = M.LEAGUES[L - 1].gate;
        log[L - 1].starsAtDuel = M.totalStars(save);
        if (M.totalStars(save) < gate) {
          assert.equal(M.eventState(save, e.id), 'locked');
          assert.equal(commit(save, run(e.id, CAR[cfg.classId], { position: 1 })).reason, 'locked', 'duel refused below the star gate');
        }
        while (M.totalStars(save) < gate) topUp(L);
        assert.equal(M.eventState(save, e.id), 'open', `${e.id} opens at ${gate} stars`);
      }
      assert.notEqual(M.eventState(save, e.id), 'locked', e.id);
      for (let i = dA(profile.attempts[L - 1] * (e.isRival ? 1.5 : 1), 1); i > 1; i--) attempt(L, cfg, [0, 2, 4, 6], FAIL);
      const want = PASS[dS(profile.stars[L - 1], 1, 3)];
      attempt(L, cfg, want.masks, want);
      assert.equal(M.starMask(save, e.id) & 1, 1, `${e.id} passed`);
    }
    assert.deepEqual([M.rivalBeaten(save, L), save.career.rivalRewards], [true, L]);
    // Side modes: Time Attack free play on the league's own slot, about 15 % of the league's race time.
    const slot = M.SLOTS.filter((s) => s.league === L).pop();
    const cls = slot.classId;
    const pl0 = M.refLaps(slot.slot, cls).PL0;
    const medals = M.medalTimes(slot.slot, cls);
    assert.equal(M.timeAttackPair(save, slot.slot, cls).available, true);
    for (let i = 0, n = dSide(0.15 * log[L - 1].raceS / (3.8 * pl0 + 40)); i < n; i++) {
      const best = medals[TIERS[[0, 1, 1, 2][i % 4]]] - 0.05 - 0.01 * i;
      const out = commit(save, { ...run('L1E3', CAR[cls], { lapTimes: [best, medals.bronze + 1, medals.bronze + 1], bestLap: 0, deslots: i % 2,
        distanceM: Math.round(4 * pl0 * 33) }), context: `ta:${slot.slot}:${cls}`, classId: cls });
      assert.equal(out.ok, true, out.reason);
      assertMonotonic(save, out.save, 'free play');
      save = out.save;
      log[L - 1].side += out.breakdown.purseCoins;
      log[L - 1].medals += out.breakdown.medalCoins;
      log[L - 1].mastery += sum(out.breakdown.carMastery.map((x) => x.coins));
      buyParity(L);
    }
  }
  return { save, log };
}

const lerp6 = (a, b) => range(6, 0).map((i) => a + (b - a) * i / 5);
const PROFILES = {
  median: { attempts: M.PACING_MODEL.median.attempts, stars: M.PACING_MODEL.median.stars, topUpAttempts: 1.6 },
  expert: { attempts: lerp6(1.05, 1.4), stars: lerp6(2.7, 2.4), topUpAttempts: 1.2 },
  struggling: { attempts: lerp6(1.8, 3.8), stars: lerp6(1.7, 1.3), topUpAttempts: 2.4 },
};
const hoursOf = (log) => sum(log.map((r) => r.raceS)) * (1 + (M.PACING_MODEL.garagePct + M.PACING_MODEL.sidePct) / 100) / 3600;

test('scripted full career (median player of 02 §6.4): gates open in order, the champion falls, coins land near the model', (t) => {
  const { save, log } = playCareer(PROFILES.median);
  const model = M.PACING_MODEL.expected;
  // reached and beat the final rival, with everything that comes with it
  assert.deepEqual([M.rivalsBeaten(save), save.career.rivalRewards, M.careerView(save).champion], [6, 6, true]);
  assert.deepEqual(['skitter', 'glint', 'arclight', 'nullpoint'].map((c) => !!save.garage.cars[c]), [true, true, true, true]);
  assert.ok(['rail.lamp_amber', 'spark.arcade_magenta', 'rail.rooftop_ultraviolet', 'livery.mesa_bands', 'spark.glacier_ice',
    'paint.champion_black', 'title.voltline_champion'].every((c) => save.cosmetics.owned.includes(c)));
  assert.equal(M.EVENTS.every((e) => M.starMask(save, e.id) & 1), true, 'all 54 events passed');
  assert.equal(save.wallet.coins, save.wallet.earned - save.wallet.spent);
  const core = (r) => r.purse + r.side + r.stars + r.rival + r.medals + r.mastery + r.leagueMastery;
  assert.equal(save.wallet.earned, M.TUTORIAL_REWARD + sum(log.map(core)), 'every coin is accounted for by a breakdown line');
  // stars: the gate of each rival was met when the duel was played; totals near the model's 124 at the end
  log.forEach((r, i) => assert.ok(r.starsAtDuel + r.topUps >= M.LEAGUES[i].gate, `gate ${i + 1}`));
  assert.deepEqual(log.map((r) => r.starsAtDuel), [18, 37, 55, 72, 89, 112], 'stars held at each rival duel as in 02 §6.4');
  assert.deepEqual(log.map((r) => r.topUps), [0, 0, 0, 0, 7, 10], 'top-up stars needed as in 02 §6.4');
  const stars = M.totalStars(save);
  assert.ok(stars >= 122 && stars <= 127, `stars at the end: ${stars}`);
  // coins against the model, league by league
  const hours = hoursOf(log);
  t.diagnostic('league | attempts | minutes (model) | career purse + side = purses (model) | stars+rival (model) | payout | bonus | parity met');
  log.forEach((r, i) => {
    const minutes = r.raceS * 1.27 / 60;
    t.diagnostic(`L${r.league} | ${r.attempts} | ${minutes.toFixed(0)} (${model[i].minutes}) | ${r.purse} + ${r.side} = ${r.purse + r.side} (${model[i].purses})`
      + ` | ${r.stars + r.rival} (${model[i].starsRival}) | ${(r.payout / r.attempts).toFixed(2)} | +${(r.bonus / r.attempts).toFixed(0)}% | ${r.parity} (spent ${r.spent})`);
    assert.ok(Math.abs(minutes / model[i].minutes - 1) <= 0.10, `league ${i + 1} play time within 10 %: ${minutes.toFixed(1)} vs ${model[i].minutes}`);
    assert.ok(Math.abs((r.stars + r.rival) / model[i].starsRival - 1) <= 0.05, `league ${i + 1} stars + rival within 5 %`);
    assert.ok(Math.abs((r.purse + r.side) / model[i].purses - 1) <= 0.15, `league ${i + 1} purses within 15 %: ${r.purse + r.side} vs ${model[i].purses}`);
  });
  const tot = (k) => sum(log.map((r) => r[k]));
  const purses = tot('purse') + tot('side');
  const starsRival = tot('stars') + tot('rival');
  const mPurses = sum(model.map((m) => m.purses));
  const mStars = sum(model.map((m) => m.starsRival));
  t.diagnostic(`hours to beat rival 6: ${hours.toFixed(2)} (model 7.4) | stars ${stars} (model ~124) | attempts ${tot('attempts')}`);
  t.diagnostic(`purses ${purses} (model ${mPurses}) | stars + rival ${starsRival} (model ${mStars}) | medals ${tot('medals')} | car mastery ${tot('mastery')}`
    + ` | league mastery ${tot('leagueMastery')} | tutorial 150`);
  t.diagnostic(`core coins earned ${save.wallet.earned}; model total ${M.PACING_MODEL.expectedCoins} of which purses + stars + rival ${mPurses + mStars}`
    + ` (the other ${M.PACING_MODEL.expectedCoins - mPurses - mStars} are dailies and achievements, not core)`);
  t.diagnostic(`spent on parity upgrades ${save.wallet.spent} of the model's parity cost ${model[5].parity}; coins left ${save.wallet.coins}`);
  // parity (02 §6.4): core income alone keeps one main car per class at the AI's level; the cumulative price of
  // that plan equals the model's parity column exactly, which also cross-checks the price lists
  let spent = 0;
  log.forEach((r, i) => {
    spent += r.spent;
    assert.deepEqual([r.parity, spent], [true, model[i].parity], `league ${i + 1} parity`);
  });
  assert.ok(Math.abs(hours / M.PACING_MODEL.expectedHours - 1) <= 0.10, `career within 10 % of 7.4 h: ${hours.toFixed(2)}`);
  assert.ok(Math.abs(purses / mPurses - 1) <= 0.10, `purses within 10 % of the model: ${purses} vs ${mPurses}`);
  assert.ok(Math.abs(starsRival / mStars - 1) <= 0.03, `stars + rival within 3 % of the model: ${starsRival} vs ${mStars}`);
  assert.ok(Math.abs((purses + starsRival) / (mPurses + mStars) - 1) <= 0.10, 'purses + stars + rival within 10 % of the model');
});

test('scripted full career: expert and struggling profiles also reach and beat the champion', (t) => {
  for (const [name, hoursModel] of [['expert', 3.9], ['struggling', 13.2]]) {
    const { save, log } = playCareer(PROFILES[name]);
    assert.equal(M.careerView(save).champion, true, name);
    assert.ok(M.totalStars(save) >= 122);
    const hours = hoursOf(log);
    t.diagnostic(`${name}: ${hours.toFixed(2)} h (model ${hoursModel}) | stars ${M.totalStars(save)} | top-ups ${log.map((r) => r.topUps).join('/')}`
      + ` | core coins ${save.wallet.earned} | purses ${sum(log.map((r) => r.purse + r.side))} | stars + rival ${sum(log.map((r) => r.stars + r.rival))}`);
    assert.ok(Math.abs(hours / hoursModel - 1) <= 0.25, `${name}: ${hours.toFixed(2)} h vs ${hoursModel} h`);
  }
});

test('fuzz: 3,000 random results never throw, never decrease anything, and stay idempotent (02 §15.3 check 7)', (t) => {
  let seed = 20261209;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pickOf = (list) => list[Math.floor(rnd() * list.length)];
  const junk = () => pickOf([NaN, -5, Infinity, -Infinity, 'x', null, undefined, 1e12, 0.5, 3, 7, 40, 250]);
  const cars = [...M.CAR_IDS, 'ghostcar'];
  const contexts = [...M.EVENT_IDS.map((id) => `career:${id}`), 'ranked', 'versus', 'daily:2026-12-09', 'ghost:abc123', 'ghost:own1',
    'ta:T1:C', 'ta:T2:C', 'ta:T5:B', 'ta:T10R:A', 'ta:T11:S', 'ta:T99:C', 'career:L7E1', 'bogus', ''];
  let save = playCareer(PROFILES.expert).save;                         // everything unlocked, four classes owned
  save = M.noteGhostLinkCreated(save, 'own1');
  let committed = 0;
  const reasons = {};
  for (let i = 0; i < 3000; i++) {
    const context = pickOf(contexts);
    const m = /^career:(L\d(?:E\d|B))$/.exec(context);
    const base = m && M.eventDef(m[1]) && rnd() < 0.8 ? run(m[1], CAR[M.eventDef(m[1]).classId]) : run('L1E1', pickOf(cars));
    const r = { ...base, context, resultId: nextId('f'), finished: rnd() < 0.9, mode: pickOf(['RACE', 'TA', 'ELIM', 'DUEL', 'EDGE', 'RUSH', 'WAT']),
      ghostBeaten: rnd() < 0.7, own: rnd() < 0.2, verified: rnd() < 0.8, nominalS: junk() };
    for (const k of Object.keys(base)) if (!['resultId', 'context', 'carId', 'finished'].includes(k) && rnd() < 0.25) r[k] = rnd() < 0.5 ? junk() : [junk(), junk(), 12.5];
    if (rnd() < 0.6) { r.position = 1 + Math.floor(rnd() * 3); r.totalTime = 40 + rnd() * 150; r.overtakes = Math.floor(rnd() * 20); r.edgeScore = Math.floor(rnd() * 60000); }
    if (rnd() < 0.3) r.lapTimes = range(4).map(() => 12 + rnd() * 30);
    const out = M.commitResult(save, r, { hooks: false, today: pickOf(['2026-12-09', '2026-12-10', '2026-12-08', undefined]) });
    reasons[out.ok ? 'ok' : out.reason] = (reasons[out.ok ? 'ok' : out.reason] || 0) + 1;
    if (!out.ok) { assert.equal(out.save, save, 'a refusal returns the same save'); continue; }
    committed += 1;
    assertMonotonic(save, out.save, context);
    assert.ok(Number.isInteger(out.save.wallet.coins) && out.breakdown.total >= 0 && out.breakdown.total % 10 === 0, `${context}: coins stay whole tens`);
    assert.deepEqual(M.repairSave(M.clone(out.save), { today: '2026-12-09' }).fixes, [], `${context}: the committed save needs no repair`);
    assert.equal(M.commitResult(out.save, r, NO_HOOKS).reason, 'duplicate');
    save = out.save;
  }
  t.diagnostic(`fuzz outcomes: ${JSON.stringify(reasons)}; coins ${save.wallet.coins}; stars ${M.totalStars(save)}`);
  assert.ok(committed > 1500 && reasons.unfinished > 100 && reasons.bad_context > 50 && reasons.invalid_car > 20, JSON.stringify(reasons));
  assert.ok(M.totalStars(save) <= 162 && save.wallet.coins <= M.COIN_MAX);
});
