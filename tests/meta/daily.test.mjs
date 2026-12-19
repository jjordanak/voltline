// Tests for the daily systems of src/meta (02 §8; §15.3 check 6): daily missions, streak, Daily Challenge, seasons,
// the first session of 02 §12 with every hook on, and a fuzz over all of it.
// Run: node --test tests/meta/daily.test.mjs      (about 3 s; catalog, achievements and mastery: daily-rewards.test.mjs)
// Everything goes through commitResult / rollDay / the purchase functions with the real hooks registered.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import { TODAY, sum, range, newSave, saveWith, leaguePassed, run } from './helpers.mjs';
import { HOOKS, REF, addDays, withCoins, dailySave, play, dailyRun, playDaily } from './daily-helpers.mjs';

// ------------------------------------------------------------------------------------------------- first session
test('first session of 02 §12 with every hook on: missions, achievements and streak land where the design says', () => {
  let s = newSave(false);
  s = M.completeTutorial(s).save;
  const earned = () => s.wallet.earned;
  let out = play(s, run('L1E1', 'nib', { position: 1, positionAtLapEnd: [2, 1, 1], marginToNext: 1.2, fastestLapOfRace: true, overtakes: 2, boostsFired: 1, edgeTime: 2, distanceM: 1950 }));
  s = out.save;
  assert.deepEqual([out.breakdown.purseCoins, out.breakdown.starCoins, out.breakdown.achievements], [90, 120, [{ id: 'winners_circle', tier: 1, name: 'Winner\'s Circle', coins: 100 }]]);
  assert.equal(earned(), 460, '150 + 310');
  s = M.buyUpgrade(M.buyUpgrade(s, 'nib', 'motor').save, 'nib', 'tires').save;
  assert.equal(M.missionsView(s, TODAY).unlocked, false);
  out = play(s, run('L1E2', 'nib', { position: 3, boostsFired: 3, overtakes: 3, edgeTime: 5, distanceM: 3250 }));
  s = out.save;
  assert.equal(earned(), 650);
  assert.deepEqual(s.missions.slots.map((m) => [m.tpl, m.diff, m.target, m.progress, m.reward]),
    [['finish_events', 'E', 3, 0, 80], ['boosts_fired', 'M', 10, 0, 120], ['edge_time', 'H', 100, 0, 180]], 'the fixed first-day set appears; L1E2 itself does not count');
  assert.ok(out.notifications.some((n) => n.type === 'missionsDrawn' && n.first === true));
  const m = M.eventConfig('L1E3').medals;
  out = play(s, run('L1E3', 'nib', { lapTimes: [m.bronze + 1, m.bronze - 0.1, m.bronze + 0.5, m.bronze + 0.3], bestLap: 0, boostsFired: 2, edgeTime: 14 }));
  s = out.save;
  assert.deepEqual([out.breakdown.total, earned()], [170, 820]);
  out = play(s, run('L1E4', 'nib', { position: 3, overtakes: 3, boostsFired: 3, edgeTime: 14, distanceM: 2730 }));
  s = out.save;
  assert.deepEqual([out.breakdown.achievements.map((a) => a.id), earned()], [['podium_regular'], 1060]);
  const bought = ['magnet', 'brakes', 'cap', 'chassis', 'motor'].map((t) => { const b = M.buyUpgrade(s, 'nib', t); s = b.save; return b.rewards.achievements.map((a) => `${a.id}:${a.tier}`); });
  // 02 §12 lists four achievement tiers; its own §9 also awards Wrench Time I for the 6th upgrade level bought.
  assert.deepEqual(bought, [[], [], [], ['wrench_time:1'], []]);
  assert.deepEqual([s.wallet.spent, earned()], [450, 1160]);
  const th = M.eventConfig('L1E5').thresholds;
  out = play(s, run('L1E5', 'nib', { edgeScore: th.bronze + 20, edgeTime: 34, boostsFired: 5, distanceM: 2000 }));
  s = out.save;
  assert.deepEqual(out.breakdown.missions, [{ tpl: 'finish_events', diff: 'E', index: 0, coins: 80 }, { tpl: 'boosts_fired', diff: 'M', index: 1, coins: 120 }]);
  assert.deepEqual(out.breakdown.achievements.map((a) => a.id).sort(), ['edge_dweller', 'full_send']);
  assert.deepEqual([out.breakdown.streakCoins, out.breakdown.streak.cycleDay, out.breakdown.streak.cause], [50, 1, 'mission']);
  assert.equal(out.breakdown.total, 50 + 60 + 200 + 200 + 50, '02 §12: +560');
  assert.equal(earned(), 1720, '02 §12 says 1,620; + Wrench Time I');
  assert.equal(s.wallet.coins, s.wallet.earned - s.wallet.spent);
  const view = M.missionsView(s, TODAY);
  assert.deepEqual([view.completed, view.slots[2].shown, view.slots[2].target, view.rerollAvailable], [2, 62, 100, true], 'hard mission: 62 / 100 s on the edge');
  assert.deepEqual([s.streak.current, s.stats.missionsCompleted, M.achievementsView(s).tiersPaid], [1, 2, 5]);
  // the Daily Challenge in a loaner, bronze: +100, no purse; the streak was already ticked today
  out = playDaily(s, TODAY, 1);
  assert.deepEqual([out.breakdown.dailyTierCoins, out.breakdown.purseCoins, out.breakdown.streakCoins, out.save.daily.completedTotal], [100, 0, 0, 1]);
  assert.deepEqual(M.normaliseSave(out.save, { today: TODAY }).fixes, [], 'what the hooks write needs no repair');
});

// ------------------------------------------------------------------------------------------------- missions
test('missions: progress rules of all 33 templates from synthetic RaceResults', () => {
  let base = dailySave(TODAY, leaguePassed(3));
  base = withCoins(base, 5000);
  base.timeAttack['T1:C'] = { ...M.newTimeAttackRecord(), bestLap: 25, carId: 'nib', sessions: 1, day: TODAY };
  const elim = M.EVENTS.find((e) => e.mode === 'ELIM').id;
  const rush = M.EVENTS.find((e) => e.mode === 'RUSH').id;
  const th = M.eventConfig('L1E5').thresholds;
  const race = (over = {}) => run('L1E2', 'nib', { position: 4, positionAtLapEnd: [5, 4, 4, 4, 4], ...over });
  const ta = (over = {}) => ({ ...run('L1E3', 'nib', over), context: 'ta:T1:C' });
  const ranked = (over = {}) => ({ ...race(over), context: 'ranked', nominalS: 90 });
  /** Progress of one mission after committing the given results (or running `act`) on a save that holds only it. */
  const after = (tpl, diff, results, opts = {}) => {
    let s = M.clone(opts.save || base);
    const t = M.missionTemplate(tpl);
    s.missions = { day: TODAY, em: 1, slots: [{ tpl, diff, target: opts.target || t.targets[diff], param: opts.param || null, progress: 0, reward: 80, done: false }],
      rerolled: false, bonusPaid: false, prevTpls: [], scratch: { cars: [] } };
    const seen = [];
    for (const r of results) {
      const out = typeof r === 'function' ? r(s) : play(s, r, TODAY, { dailyRef: REF });
      assert.equal(out.ok, true, `${tpl}: ${out.reason}`);
      s = out.save;
      seen.push(s.missions.slots[0].progress);
    }
    return seen;
  };
  const cases = [
    ['finish_events', 'H', [race(), ta(), ranked()], [1, 2, 3]],
    ['drive_km', 'H', [race({ distanceM: 4500 }), race({ distanceM: 1250 })], [4.5, 5.75]],
    ['win_events', 'H', [race({ position: 1 }), ta(), run('L1B', 'nib', { position: 1 })], [1, 1, 2]],
    ['podiums', 'H', [race({ position: 3 }), race({ position: 4 }), run('L1B', 'nib', { position: 1 }), run('L1E1', 'nib', { position: 2 })], [1, 1, 1, 2]],
    ['lead_laps', 'H', [race({ positionAtLapEnd: [1, 1, 3, 2, 1] }), ta({ positionAtLapEnd: [1, 1, 1] })], [3, 3]],
    ['comeback', 'M', [race({ position: 4, positionAtLapEnd: [6, 5, 4] }), race({ position: 3, positionAtLapEnd: [5, 4, 3] }), race({ position: 3, positionAtLapEnd: [6, 4, 3] })], [0, 0, 1]],
    ['comeback', 'H', [race({ position: 2, positionAtLapEnd: [6, 3, 2] }), race({ position: 1, positionAtLapEnd: [6, 3, 1] })], [0, 1]],
    ['overtakes_total', 'H', [race({ overtakes: 7 }), run(rush, 'nib', { overtakes: 30 }), race({ overtakes: 2 })], [7, 7, 9]],
    ['overtakes_single', 'H', [race({ overtakes: 5 }), race({ overtakes: 3 }), run(rush, 'nib', { overtakes: 30 })], [5, 5, 5]],
    ['boost_passes', 'H', [race({ boostOvertakes: 2 }), run(rush, 'nib', { overtakes: 9, boostOvertakes: 4 })], [2, 2]],
    ['rush_passes', 'H', [race({ overtakes: 6 }), run(rush, 'nib', { overtakes: 30 })], [0, 30]],
    ['edge_time', 'H', [race({ edgeTime: 12.5 }), ta({ edgeTime: 3.25 })], [12.5, 15.75]],
    ['edge_share', 'H', [race({ totalTime: 100, edgeTime: 20 }), race({ totalTime: 100, edgeTime: 12 })], [20, 20]],
    ['edge_chain', 'H', [race({ longestEdgeChain: 3.2 }), race({ longestEdgeChain: 1.1 })], [3.2, 3.2]],
    ['edge_medal', 'H', [run('L1E5', 'nib', { edgeScore: th.bronze }), run('L1E5', 'nib', { edgeScore: th.silver }), race()], [0, 1, 1]],
    ['clean_events', 'H', [race({ deslots: 0 }), race({ deslots: 1 })], [1, 1]],
    ['clean_laps', 'H', [race({ cleanLaps: 3 }), ta({ cleanLaps: 2 })], [3, 5]],
    ['no_contact', 'H', [race({ hitsGiven: 0, hitsTaken: 2 }), race({ hitsGiven: 1 }), ta({ hitsGiven: 0 })], [1, 1, 1]],
    ['near_saves', 'H', [race({ nearSaves: 2 })], [2]],
    ['boosts_fired', 'H', [race({ boostsFired: 4 }), ta({ boostsFired: 3 })], [4, 7]],
    ['no_boost_win', 'H', [race({ position: 1, boostsFired: 2 }), race({ position: 1, boostsFired: 0 }), race({ position: 2, boostsFired: 0 })], [0, 1, 1]],
    ['draft_time', 'H', [race({ draftTime: 7.5 })], [7.5]],
    ['slingshots', 'H', [race({ draftOvertakes: 2 })], [2]],
    ['fastest_laps', 'H', [race({ fastestLapOfRace: true }), race(), ta({ fastestLapOfRace: true })], [1, 1, 1]],
    ['pb_laps', 'H', [ta({ lapTimes: [26, 26.5, 27], bestLap: 26 }), ta({ lapTimes: [24.5, 26, 27], bestLap: 24.5 }), ta({ lapTimes: [24.9, 26, 27] })], [0, 1, 1]],
    ['daily_tier', 'E', [dailyRun(TODAY, 0)], [1]],
    ['daily_tier', 'M', [dailyRun(TODAY, 1), dailyRun(TODAY, 2)], [0, 1]],
    ['daily_tier', 'H', [dailyRun(TODAY, 2), dailyRun(TODAY, 3)], [0, 1]],
    ['ranked_finish', 'H', [race(), ranked({ position: 5 })], [0, 1]],
    ['ranked_top2', 'H', [ranked({ position: 3 }), ranked({ position: 2 }), race({ position: 1 })], [0, 1, 1]],
    ['elim_final', 'H', [run(elim, 'nib', { position: 3 }), run(elim, 'nib', { position: 2 }), race({ position: 1 })], [0, 1, 1]],
    ['class_events', 'H', [race(), run('L3E1', 'skitter', {}), dailyRun(TODAY, 0)], [0, 1, M.dailySpec(TODAY).classId === 'B' ? 2 : 1], { param: 'B' }],
    ['car_variety', 'H', [race(), race(), run('L3E1', 'skitter', {})], [1, 1, 2]],
    ['buy_upgrades', 'M', [race(), (s) => M.buyUpgrade(s, 'nib', 'motor'), (s) => M.buyCosmetic(s, 'paint.teal'), (s) => M.buyUpgrade(s, 'skitter', 'tires')], [0, 1, 1, 2]],
    // the setup is per track: T2 is tuned, so a win on T1 (L1E2) does not count and a win on T2 (L1E4) does
    ['tuned_win', 'M', [race({ position: 1 }), (s) => M.setTuning(s, 'nib', 'T2', { gear: -2 }), race({ position: 1 }), run('L1E4', 'nib', { position: 1 }), run('L1E4', 'nib', { position: 2 })], [0, 0, 0, 1, 1], { target: 5 }],
  ];
  const covered = new Set(cases.map((c) => c[0]));
  covered.add('earn_stars');
  assert.deepEqual(M.MISSION_TEMPLATES.map((t) => t.id).filter((id) => !covered.has(id)), [], 'every template has a case');
  for (const [tpl, diff, results, want, opts] of cases) assert.deepEqual(after(tpl, diff, results, { target: 999, ...(opts || {}) }), want, `${tpl} ${diff}`);
  // earn_stars counts the stars this commit newly earned
  let s = M.clone(base);
  s.missions = { day: TODAY, em: 1, slots: [{ tpl: 'earn_stars', diff: 'H', target: 3, param: null, progress: 0, reward: 180, done: false }], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} };
  const out = play(s, run('L4E1', 'skitter', { position: 1, deslots: 0, marginToNext: 2 }));
  assert.ok(out.breakdown.newStars.length >= 1);
  assert.equal(out.save.missions.slots[0].progress, out.breakdown.newStars.length);
  // versus never counts; a set that is not today's is replaced, not advanced
  s = M.clone(base);
  s.missions = { day: TODAY, em: 1, slots: [{ tpl: 'finish_events', diff: 'E', target: 3, param: null, progress: 0, reward: 80, done: false }], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} };
  assert.equal(play(s, { ...race(), context: 'versus' }).save.missions.slots[0].progress, 0);
});

test('missions: rewards are stored with EM, paid once at completion, with the all-three bonus; clock-back freezes them', () => {
  let s = dailySave(TODAY, leaguePassed(2));               // League 3 unlocked: EM 1.7
  assert.equal(M.economyMultiplier(s), 1.7);
  s.missions = { day: null, em: 1, slots: [], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} };
  s = M.ensureMissions(s, TODAY).save;
  assert.deepEqual(s.missions.slots.map((m) => [m.tpl, m.reward]), [['finish_events', 140], ['boosts_fired', 200], ['edge_time', 310]], '02 §11.2: 140 / 200 / 310 at EM 1.7');
  assert.deepEqual([M.ensureMissions(s, TODAY).drawn, M.ensureMissions(s, addDays(TODAY, 1)).reason, M.ensureMissions(newSave(), TODAY).reason], [false, 'stale', 'locked']);
  const before = s.wallet.coins;
  const big = (over = {}) => run('L1E2', 'nib', { position: 6, boostsFired: 10, edgeTime: 100, totalTime: 400, ...over });
  let out = play(s, big());
  assert.deepEqual(out.breakdown.missions.map((m) => [m.tpl, m.coins]), [['boosts_fired', 200], ['edge_time', 310]]);
  assert.deepEqual(out.breakdown.missionProgress.map((p) => [p.before, p.after, p.completedNow]), [[0, 1, false], [0, 10, true], [0, 100, true]]);
  assert.equal(out.save.missions.bonusPaid, false);
  out = play(out.save, big());
  assert.deepEqual(out.breakdown.missions, [], 'completed missions do not pay again');
  out = play(out.save, big());
  assert.deepEqual(out.breakdown.missions.map((m) => [m.tpl, m.coins, m.bonus === true]), [['finish_events', 140, false], ['all_three', 200, true]]);
  assert.deepEqual([out.save.missions.bonusPaid, out.save.stats.missionsCompleted], [true, 3]);
  const paid = 140 + 200 + 310 + 200;
  assert.equal(paid, M.emCoins(500, 1.7), '500 x EM per day (02 §6.2.7)');
  assert.equal(sum([80, 120, 180, 120].map((x) => M.emCoins(x, 3.5))) + sum(M.dailyRewards(3.5).map((x) => x.coins)), 1750 + 1230, 'missions and Daily at EM 3.5 (02 §6.2.7)');
  assert.ok(out.save.wallet.coins - before >= paid);
  out = play(out.save, big());
  assert.deepEqual([out.breakdown.missions, out.save.stats.missionsCompleted], [[], 3]);
  const view = M.missionsView(out.save, TODAY);
  assert.deepEqual([view.completed, view.rerollAvailable, view.bonus, view.earned, view.available], [3, false, { coins: 200, paid: true }, paid, 0]);
  // device clock behind clock.day: no progress and no payout until the date catches up (02 §8.1)
  const yesterday = addDays(TODAY, -1);
  out = M.commitResult(s, big(), { today: yesterday });
  assert.deepEqual([out.ok, out.breakdown.missions, out.save.missions.slots.map((m) => m.progress), out.breakdown.purseCoins > 0], [true, [], [0, 0, 0], true]);
  assert.deepEqual(out.save.missions, s.missions, 'the set is neither advanced nor redrawn for the earlier date');
  assert.deepEqual([M.missionsView(s, yesterday).current, M.rerollMission(s, 0, { today: yesterday }).reason], [false, 'stale']);
});

test('missions: the draw gives three missions of three categories for 1,000 consecutive days (02 §15.3 check 6)', () => {
  const fresh = dailySave(TODAY, { L1E1: 1, L1E2: 1 });
  const mid = withCoins(dailySave(TODAY, leaguePassed(3)), 4000);
  ['T1:C', 'T2:C', 'T3:C'].forEach((k) => { mid.timeAttack[k] = { ...M.newTimeAttackRecord(), bestLap: 30, carId: 'nib', sessions: 1 }; });
  const done = dailySave(TODAY, Object.fromEntries(M.EVENT_IDS.map((id) => [id, 7])));
  for (const [name, save, never] of [['fresh', fresh, ['rush_passes', 'edge_medal', 'elim_final', 'ranked_finish', 'ranked_top2', 'tuned_win', 'pb_laps', 'daily_tier', 'car_variety']],
    ['mid', mid, []], ['complete', done, ['earn_stars', 'pb_laps']]]) {
    const facts = M.missionFacts(save, TODAY);
    const drawn = new Set();
    let prev = [];
    let day = TODAY;
    for (let i = 0; i < 1000; i++) {
      const slots = M.drawMissionSet(save, day, { prevTpls: prev });
      assert.deepEqual(slots.map((x) => x.diff), ['E', 'M', 'H'], `${name} ${day}`);
      const tpls = slots.map((x) => M.missionTemplate(x.tpl));
      assert.equal(new Set(tpls.map((t) => t.category)).size, 3, `${name} ${day}: three categories`);
      slots.forEach((x, k) => {
        assert.equal(x.target, tpls[k].targets[x.diff]);
        assert.ok(M.missionEligible(tpls[k], x.diff, facts), `${name} ${day}: ${x.tpl} is eligible`);
        assert.ok(!prev.includes(x.tpl), `${name} ${day}: ${x.tpl} was not among yesterday's three`);
        assert.deepEqual([x.progress, x.done, x.reward], [0, false, M.emCoins(M.MISSION_REWARD_BASE[x.diff], M.economyMultiplier(save))]);
        if (x.tpl === 'class_events') assert.ok(facts.ownedClasses.includes(x.param)); else assert.equal(x.param, null);
        drawn.add(x.tpl);
      });
      if (i < 3) assert.deepEqual(M.drawMissionSet(save, day, { prevTpls: prev }), slots, 'same save and day: same set');
      prev = slots.map((x) => x.tpl);
      day = addDays(day, 1);
    }
    const eligible = M.MISSION_TEMPLATES.filter((t) => M.MISSION_DIFFS.some((d) => M.missionEligible(t, d, facts))).map((t) => t.id);
    assert.deepEqual(eligible.filter((id) => !drawn.has(id)), [], `${name}: every eligible template comes up`);
    for (const id of never) assert.ok(!drawn.has(id), `${name}: ${id} is never offered`);
  }
  assert.notDeepEqual(M.drawMissionSet(mid, TODAY).map((x) => x.tpl), M.drawMissionSet({ ...mid, seed: 99 }, TODAY).map((x) => x.tpl), 'the draw depends on save.seed');
  // eligibility facts
  assert.deepEqual([M.missionFacts(fresh).openStars >= 6, M.missionFacts(done).openStars, M.missionFacts(mid).pbs, M.missionFacts(mid).ownedClasses], [true, 0, 3, ['C', 'B']]);
  assert.deepEqual([M.affordableUpgradeLevels(mid, 2), M.affordableUpgradeLevels({ ...mid, wallet: { ...mid.wallet, coins: 60 } }, 2), M.affordableUpgradeLevels(newSave(), 2)], [2, 1, 0]);
});

test('missions: the free reroll replaces one uncompleted mission once per day', () => {
  let s = withCoins(dailySave(TODAY, leaguePassed(3)), 3000);
  const firstDay = M.rollDay(s, addDays(TODAY, 1)).save;               // the first roll ever gives the fixed set
  const day = addDays(TODAY, 2);
  s = M.rollDay(firstDay, day).save;                                   // the next one is a seeded draw
  assert.deepEqual([s.missions.day, s.missions.slots.length, s.missions.rerolled, s.missions.prevTpls], [day, 3, false, ['finish_events', 'boosts_fired', 'edge_time']]);
  assert.deepEqual(s.missions.slots, M.drawMissionSet(firstDay, day, { prevTpls: firstDay.missions.slots.map((m) => m.tpl) }), 'the roll stores exactly the pure draw');
  const shown = s.missions.slots.map((m) => m.tpl);
  const r = M.rerollMission(s, 1);
  assert.equal(r.ok, true);
  assert.deepEqual([r.slot.diff, r.slot.progress, r.slot.done, r.replaced, r.save.missions.rerolled], ['M', 0, false, shown[1], true]);
  assert.ok(!shown.includes(r.slot.tpl), 'never one of the three currently shown');
  const cats = r.save.missions.slots.map((m) => M.missionTemplate(m.tpl).category);
  assert.equal(new Set(cats).size, 3, 'still three categories');
  assert.deepEqual(M.rerollMission(s, 1).slot, r.slot, 'deterministic');
  assert.deepEqual([r.save.missions.slots[0], r.save.missions.slots[2]], [s.missions.slots[0], s.missions.slots[2]]);
  assert.equal(M.rerollMission(r.save, 0).reason, 'already_rerolled');
  assert.deepEqual([M.rerollMission(s, 3).reason, M.rerollMission(s, -1).reason, M.rerollMission(s, 1.5).reason], ['invalid', 'invalid', 'invalid']);
  assert.equal(M.rerollMission(newSave(), 0).reason, 'locked');
  assert.equal(M.rerollMission(s, 0, { today: addDays(day, 1) }).reason, 'stale');
  const doneSave = M.clone(s);
  doneSave.missions.slots[0].done = true;
  assert.equal(M.rerollMission(doneSave, 0).reason, 'already_done');
  assert.equal(M.rerollMission(doneSave, 2).ok, true);
  // progress on the rerolled mission starts at 0 and earlier events do not count
  const out = play(r.save, run('L1E2', 'nib', { position: 6 }), day);
  assert.equal(out.save.missions.rerolled, true);
  assert.equal(M.rollDay(out.save, addDays(day, 1)).save.missions.rerolled, false, 'a new day brings a new reroll');
  // 300 rerolls over 100 days: same difficulty, never a shown template, never a category of the other two
  let cur = s;
  for (let i = 3; i < 103; i++) {
    cur = M.rollDay(cur, addDays(TODAY, i)).save;
    for (const index of [0, 1, 2]) {
      const rr = M.rerollMission(cur, index);
      assert.equal(rr.ok, true);
      assert.ok(!cur.missions.slots.map((m) => m.tpl).includes(rr.slot.tpl), `day ${i} slot ${index}: ${rr.slot.tpl} was already shown`);
      assert.equal(rr.slot.diff, cur.missions.slots[index].diff);
      assert.equal(new Set(rr.save.missions.slots.map((m) => M.missionTemplate(m.tpl).category)).size, 3);
      assert.ok(M.missionEligible(M.missionTemplate(rr.slot.tpl), rr.slot.diff, M.missionFacts(cur, cur.clock.day)));
    }
  }
});

// ------------------------------------------------------------------------------------------------- day roll, streak
test('rollDay across simulated dates: new missions every day, unfinished ones vanish, nothing rolls backwards', () => {
  let s = dailySave(TODAY, leaguePassed(1));
  s.missions = { day: null, em: 1, slots: [], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} };
  let out = M.rollDay(s, addDays(TODAY, 1));
  assert.deepEqual(out.save.missions.slots.map((m) => m.tpl), ['finish_events', 'boosts_fired', 'edge_time'], 'first ever roll: the fixed set');
  assert.deepEqual(out.notifications.filter((n) => n.type === 'missionsDrawn').map((n) => [n.day, n.first]), [[addDays(TODAY, 1), true]]);
  s = play(out.save, run('L1E2', 'nib', { boostsFired: 4 }), addDays(TODAY, 1)).save;
  assert.deepEqual(s.missions.slots.map((m) => m.progress), [1, 4, s.missions.slots[2].progress]);
  let prev = s.missions.slots.map((m) => m.tpl);
  for (let i = 2; i <= 40; i++) {
    const day = addDays(TODAY, i);
    out = M.rollDay(s, day);
    const m = out.save.missions;
    assert.deepEqual([out.rolled, m.day, m.slots.length, m.prevTpls, m.rerolled, m.bonusPaid], [true, day, 3, prev, false, false]);
    assert.ok(m.slots.every((x) => x.progress === 0 && !x.done && !prev.includes(x.tpl)), `${day}: fresh, and none of yesterday's`);
    assert.equal(M.rollDay(out.save, day).save, out.save, 'same day: nothing happens');
    const back = M.rollDay(out.save, addDays(day, -3));
    assert.deepEqual([back.rolled, back.clockBack, back.save === out.save], [false, true, true]);
    assert.deepEqual(M.normaliseSave(out.save, { today: day }).fixes, []);
    prev = m.slots.map((x) => x.tpl);
    s = out.save;
  }
  assert.equal(M.rollDay(newSave(), TODAY).save.missions.day, null, 'missions stay empty until L1E2 is finished');
});

test('streak: 7-day cycle, shields cover a missed day, without a shield the count restarts (02 §8.4)', () => {
  let s = dailySave();
  assert.deepEqual([M.streakView(newSave(), TODAY).state, M.streakView(s, TODAY).state, M.streakView(s, TODAY).next.coins], ['locked', 'new', 50]);
  const coins = [];
  let day = TODAY;
  let out;
  for (let i = 1; i <= 7; i++) {
    out = playDaily(s, day);
    coins.push(out.breakdown.streakCoins);
    assert.deepEqual([out.save.streak.current, out.save.streak.lastDay, out.breakdown.streak.cycleDay, out.breakdown.streak.cause], [i, day, i, 'daily']);
    assert.equal(playDaily(out.save, day).breakdown.streakCoins, 0, 'once per day');
    s = out.save;
    if (i < 7) {
      assert.deepEqual([s.streak.shields, s.streak.cycles], [1, 0]);
      const tomorrow = M.streakView(s, addDays(day, 1));
      assert.deepEqual([tomorrow.state, tomorrow.next.cycleDay, tomorrow.effective], ['due', i + 1, i]);
      day = addDays(day, 1);
    }
  }
  assert.deepEqual(coins, [50, 70, 100, 130, 150, 200, 400]);
  assert.deepEqual([s.streak.shields, s.streak.cycles, s.streak.best, s.cosmetics.owned.includes('spark.ember_orange')], [2, 1, 7, true]);
  assert.ok(out.notifications.some((n) => n.type === 'cosmetic' && n.id === 'spark.ember_orange' && n.source === 'streak'));
  assert.deepEqual([out.breakdown.streak.item, out.breakdown.streak.shieldGained, out.breakdown.streak.cycleCompleted], ['spark.ember_orange', true, true]);
  let view = M.streakView(s, day);
  assert.deepEqual([view.state, view.tickedToday, view.week.every((w) => w.done), view.nextItem.id, view.track[0].earned, view.track[1].earned], ['ticked', true, true, 'paint.sunrise_coral', true, false]);

  // one missed day with a shield: the streak continues and the shield is gone
  const d9 = addDays(day, 2);
  view = M.streakView(s, d9);
  assert.deepEqual([view.state, view.shieldsNeeded, view.next.cycleDay, view.week.filter((w) => w.done).length], ['shield', 1, 1, 0]);
  out = playDaily(s, d9);
  assert.deepEqual([out.save.streak.current, out.save.streak.shields, out.breakdown.streak.shieldsUsed, out.breakdown.streak.broken, out.breakdown.streakCoins], [8, 1, 1, false, 50]);
  // two missed days with one shield: not covered. Nothing is lost except the position in the cycle.
  const d12 = addDays(d9, 3);
  assert.deepEqual([M.streakView(out.save, d12).state, M.streakView(out.save, d12).effective], ['broken', 0]);
  const broken = playDaily(out.save, d12);
  assert.deepEqual([broken.save.streak.current, broken.save.streak.shields, broken.save.streak.best, broken.save.streak.cycles, broken.breakdown.streak.broken, broken.breakdown.streakCoins],
    [1, 1, 8, 1, true, 50]);
  // the same two missed days with two shields are covered (a weekend away)
  const two = M.clone(out.save);
  two.streak.shields = 2;
  const kept = playDaily(two, d12);
  assert.deepEqual([kept.save.streak.current, kept.save.streak.shields, kept.breakdown.streak.shieldsUsed], [9, 0, 2]);
  // a missed day without any shield
  const none = M.clone(out.save);
  none.streak.shields = 0;
  const lost = playDaily(none, addDays(d9, 2));
  assert.deepEqual([lost.save.streak.current, lost.save.streak.shields, lost.breakdown.streak.broken], [1, 0, true]);
  assert.equal(playDaily(none, addDays(d9, 1)).save.streak.current, 9, 'the next day needs no shield');
});

test('streak: EM scaling, mission completions tick it, streak track then coins, never while the clock is back', () => {
  // completing a mission is a streak day too, and the reward scales with EM
  let s = dailySave(TODAY, leaguePassed(2));
  s.missions = { day: TODAY, em: 1.7, slots: [{ tpl: 'finish_events', diff: 'E', target: 1, param: null, progress: 0, reward: 140, done: false }], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} };
  let out = play(s, run('L1E2', 'nib', {}));
  assert.deepEqual([out.breakdown.streakCoins, out.breakdown.streak.cause, out.save.streak.current], [M.emCoins(50, 1.7), 'mission', 1]);
  assert.equal(M.emCoins(50, 1.7), 90);
  // before the streak unlocks (first finish of L1E3) a completed mission does not start one
  s = dailySave(TODAY, { L1E1: 1, L1E2: 1 });
  s.missions = { day: TODAY, em: 1, slots: [{ tpl: 'finish_events', diff: 'E', target: 1, param: null, progress: 0, reward: 80, done: false }], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} };
  out = play(s, run('L1E1', 'nib', {}));
  assert.deepEqual([out.breakdown.missions.length, out.breakdown.streakCoins, out.save.streak.current], [1, 0, 0]);
  // a purchase that completes `buy_upgrades` also ticks the streak
  s = withCoins(dailySave(), 500);
  s.missions = { day: TODAY, em: 1, slots: [{ tpl: 'buy_upgrades', diff: 'E', target: 1, param: null, progress: 0, reward: 80, done: false }], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} };
  const buy = M.buyUpgrade(s, 'nib', 'motor', HOOKS);
  assert.deepEqual([buy.rewards.missions.map((m) => m.coins), buy.rewards.streakCoins, buy.save.streak.current, buy.save.stats.missionsCompleted], [[80], 50, 1, 1]);
  assert.equal(buy.save.wallet.coins, s.wallet.coins - 70 + 80 + 50);
  const stale = M.clone(s);
  stale.missions.day = addDays(TODAY, -1);                            // yesterday's set: a purchase today does not advance it
  const late = M.buyUpgrade(stale, 'nib', 'motor', HOOKS);
  assert.deepEqual([late.ok, late.rewards.missions, late.save.missions.slots[0].progress, late.save.streak.current], [true, [], 0, 0]);
  // all twelve streak-track items in order, then 1,000 x EM coins per cycle; `cycles` never decreases
  s = dailySave();
  const items = [];
  for (let k = 1; k <= 14; k++) {
    const day = addDays(TODAY, k * 10);
    s = M.rollDay(s, day, { hooks: false }).save;
    s.streak = { ...s.streak, current: 6, lastDay: addDays(day, -1) };
    out = playDaily(s, day);
    assert.deepEqual([out.save.streak.cycles, out.breakdown.streak.cycleDay], [k, 7]);
    items.push(out.breakdown.streak.item);
    assert.equal(out.breakdown.streakCoins, k <= 12 ? 400 : 1400, `cycle ${k}`);
    s = out.save;
  }
  assert.deepEqual(items, [...M.STREAK_TRACK, null, null]);
  assert.ok(M.STREAK_TRACK.every((id) => s.cosmetics.owned.includes(id)));
  assert.deepEqual([s.streak.shields, M.streakView(s, s.clock.day).nextItem, M.streakView(s, addDays(s.clock.day, 1)).week[6].overflowCoins], [2, null, 1000]);
  // clock moved back: a finished Daily neither ticks the streak nor pays a tier
  const back = M.commitResult(s, dailyRun(addDays(s.clock.day, -2), 3), { today: addDays(s.clock.day, -2), extra: { dailyRef: REF } });
  assert.deepEqual([back.ok, back.breakdown.streakCoins, back.breakdown.dailyTierCoins, back.breakdown.daily.skipped, back.save.streak.lastDay], [true, 0, 0, 'clock_back', s.streak.lastDay]);
  assert.equal(M.streakView(s, addDays(s.clock.day, -2)).state, 'clock_back');
  const older = M.clone(s);
  older.streak.lastDay = addDays(s.clock.day, -5);                    // even if a hook asks for a tick on the earlier date
  const off = M.registerHook('commit:rewards', (ctx) => M.qualifyStreak(ctx, 'mission'), { id: 'test-qualify' });
  try {
    const forced = M.commitResult(older, run('L1E1', 'nib', {}), { today: addDays(s.clock.day, -2) });
    assert.deepEqual([forced.breakdown.streakCoins, forced.save.streak], [0, older.streak]);
    assert.ok(M.commitResult(older, run('L1E1', 'nib', {}), { today: s.clock.day }).breakdown.streakCoins > 0, 'the same hook ticks it on the real date');
  } finally { off(); }
  // repair
  const bad = M.clone(s);
  bad.streak = { current: -3, best: 1, lastDay: 'soon', shields: 9, cycles: 2.7 };
  const fixed = M.normaliseSave(bad, { today: TODAY });
  assert.deepEqual([fixed.save.streak, fixed.fixes.includes('streak repaired')], [{ current: 0, best: 1, lastDay: null, shields: 2, cycles: 2 }, true]);
});

// ------------------------------------------------------------------------------------------------- Daily Challenge
test('dailySpec: deterministic per date, mode by weekday, class weights, the documented draw order', () => {
  // golden values: any change to the stream changes everybody's Daily
  const golden = { '2026-12-09': ['wed', 'EDGE', 'C', 'nib', 3272563997, 2473849023], '2026-12-12': ['sat', 'RACE', 'B', 'anvil', 1541424945, 1530075250],
    '2026-12-14': ['mon', 'TA', 'A', 'cathode', 2015821658, 562833333] };
  for (const [day, want] of Object.entries(golden)) {
    const d = M.dailySpec(day);
    assert.deepEqual([d.weekday, d.mode, d.classId, d.carId, d.trackSeed, d.raceSeed], want, day);
  }
  assert.deepEqual(range(7, 0).map((i) => M.dailySpec(addDays('2026-12-14', i)).mode), ['TA', 'RACE', 'EDGE', 'RUSH', 'ELIM', 'RACE', 'TA'], 'Monday first');
  const a = M.dailySpec('2027-03-01');
  assert.equal(M.dailySpec('2027-03-01'), a, 'cached: the same frozen object');
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.loaner.stats));
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(M.dailySpec('2027-03-01'))));
  assert.equal(a.seed, M.fnv1a('voltline-daily-2027-03-01'));
  assert.deepEqual([a.context, a.loaner.level, a.loaner.tune, a.loaner.tuningLocked, a.rewardBase, a.rules.purse, JSON.parse(JSON.stringify(a.conditions))],
    ['daily:2027-03-01', 3, { gear: 0, magnet: 0 }, true, [100, 100, 150], false, M.dailyConditions ? M.dailyConditions('2027-03-01') : null]);
  assert.deepEqual(a.loaner.stats, M.effectiveStatsFor(a.carId, 3, M.NEUTRAL_TUNE));
  assert.deepEqual([M.dailySpec('2026-02-30'), M.dailySpec('today'), M.dailySpec(null), M.dailyWeekday('2026-13-01')], [null, null, null, -1]);
  const classes = { C: 0, B: 0, A: 0, S: 0 };
  const cars = {};
  const seeds = new Set();
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const d = M.dailySpec(addDays('2027-01-01', i));
    classes[d.classId]++;
    cars[d.carId] = (cars[d.carId] || 0) + 1;
    seeds.add(d.trackSeed);
    assert.equal(M.carDef(d.carId).classId, d.classId);
    assert.equal(d.track.tier, { C: 3, B: 5, A: 7, S: 9 }[d.classId]);
    assert.ok(M.parseSlotKey(d.track.fallbackSlotKey), d.track.fallbackSlotKey);
    assert.equal(d.ai === null, !['RACE', 'ELIM'].includes(d.mode));
  }
  assert.ok(seeds.size > N - 3, 'track seeds do not repeat');
  const share = (k) => classes[k] / N;
  for (const [k, p] of [['C', 0.25], ['B', 0.30], ['A', 0.30], ['S', 0.15]]) assert.ok(Math.abs(share(k) - p) < 0.025, `class ${k}: ${share(k).toFixed(3)} vs ${p}`);
  for (const c of M.CARS) {
    const expected = N * { C: 0.25, B: 0.30, A: 0.30, S: 0.15 }[c.classId] / M.carsOfClass(c.classId).length;
    assert.ok(Math.abs(cars[c.id] - expected) < 0.2 * expected, `${c.id}: ${cars[c.id]} of about ${expected.toFixed(0)}`);
  }
  // seam for dailyx.js: the conditions ride on the spec, and its own draws are untouched
  M.registerDailyConditions((day) => ({ venue: 'icecave', trackGrip: 0.86, label: 'Frost', day }));
  try {
    const c = M.dailySpec('2026-12-09');
    assert.deepEqual(c.conditions, { venue: 'icecave', trackGrip: 0.86, label: 'Frost', day: '2026-12-09' });
    assert.deepEqual([c.trackSeed, c.carId, c.raceSeed], [3272563997, 'nib', 2473849023]);
    M.registerDailyConditions(() => { throw new Error('boom'); });
    assert.deepEqual([M.dailySpec('2026-12-09').conditions, M.dailySpec('2026-12-09').carId], [null, 'nib'], 'a failing provider does not break the Daily');
  } finally { M.registerDailyConditions(M.dailyConditions || null); }
  assert.deepEqual(JSON.parse(JSON.stringify(M.dailySpec('2026-12-09').conditions)), M.dailyConditions ? M.dailyConditions('2026-12-09') : null);
});

test('Daily Challenge: event shape, targets and tier boundaries per mode (02 §8.3)', () => {
  const spec = (mode) => M.dailySpec(addDays('2026-12-14', { TA: 0, RACE: 1, EDGE: 2, RUSH: 3, ELIM: 4 }[mode]));
  assert.deepEqual(M.dailyEventShape(spec('RACE'), { lanes: 3, parLap: 30 }), { mode: 'RACE', fieldSize: 6, gridPos: 6, laps: 3, seconds: null, pending: false });
  assert.deepEqual([18, 55, 9, 100 / 2.5].map((pl) => M.dailyEventShape(spec('RACE'), { lanes: 4, parLap: pl }).laps), [6, 2, 8, 3], 'round(100 / PL) clamped to 2..8');
  assert.deepEqual(M.dailyEventShape(spec('RACE'), { lanes: 2 }), { mode: 'RACE', fieldSize: 4, gridPos: 4, laps: null, seconds: null, pending: true });
  assert.deepEqual([M.dailyEventShape(spec('ELIM'), { lanes: 3 }).laps, M.dailyEventShape(spec('ELIM'), { lanes: 2 }).laps], [5, 3], 'fieldSize - 1');
  assert.deepEqual([M.dailyEventShape(spec('TA')).laps, M.dailyEventShape(spec('EDGE')).seconds, M.dailyEventShape(spec('RUSH')).seconds, M.dailyEventShape(spec('TA')).fieldSize], [3, 75, 80, 1]);
  const t = (mode, ref = REF, opts) => { const x = M.dailyTargets(spec(mode), ref, opts); return [x.bronze, x.silver, x.gold, x.pending]; };
  // 1.08 / 1.05 / 1.03 x PL (R2-META-04), from the top of the REF lap's millisecond, rounded UP to 0.01 s (lapLimit,
  // R1-META-02): 1.03 x 25.0005 = 25.7505 → 25.76
  assert.deepEqual(t('TA', { parLap: 27.412 }), [29.61, 28.79, 28.24, false]);
  assert.deepEqual(t('TA', { parLap: 25 }), [27.01, 26.26, 25.76, false]);
  for (const pl of [23.562, 18.96, 25.424, 25.623, 23.851, 17.525, 21.284]) {
    const x = M.dailyTargets(spec('TA'), { parLap: pl });
    assert.equal(x.gold, M.lapLimit(1.03, pl));
    assert.equal(M.dailyTierOf(x, 1.03 * (pl + 0.0005)), 3, `1.03 x the REF's real lap (up to ${pl} + 0.5 ms) earns gold`);
    assert.equal(M.dailyTierOf(x, pl), 3, `REF lap ${pl} earns Daily gold (target ${x.gold})`);
    assert.equal(M.dailyTierOf(x, x.gold), 3, `the gold time itself ${x.gold} earns gold`);
    assert.equal(M.dailyTierOf(x, x.gold + 0.001), 2, `${x.gold} + 0.001 s is silver`);
  }
  assert.deepEqual(t('EDGE'), [5000, 7200, 9200, false]);
  assert.deepEqual(t('RUSH'), [32, 36, 40, false], 'Daily Rush: 0.80 / 0.90 / 1.00 x the REF count (R2-META-04, final round)');
  assert.deepEqual(t('RUSH', { rushCount: 2 }), [2, 3, 4, false], 'strictly increasing');
  assert.deepEqual([t('RACE', null, { fieldSize: 6 }), t('RACE', null, { fieldSize: 4 }), t('ELIM', null)], [[4, 2, 1, false], [3, 2, 1, false], [4, 2, 1, false]]);
  assert.deepEqual([t('TA', null), t('EDGE', { parLap: 30 }), t('RUSH', {})], [[null, null, null, true], [null, null, null, true], [null, null, null, true]]);
  const tiers = (mode, values, opts) => values.map((v) => M.dailyTierOf(M.dailyTargets(spec(mode), REF, opts), v));
  // PL 30: 1.08 / 1.05 / 1.03 x 30.0005 → 32.41 / 31.51 / 30.91 (lapLimit), laps compare plainly (lap <= limit)
  assert.deepEqual(tiers('TA', [32.42, 32.41, 31.52, 31.51, 30.92, 30.91, 25, 0]), [0, 1, 1, 2, 2, 3, 3, 0]);
  assert.deepEqual(tiers('RACE', [6, 5, 4, 3, 2, 1], { fieldSize: 6 }), [0, 0, 1, 1, 2, 3]);
  assert.deepEqual(tiers('RACE', [4, 3, 2, 1], { fieldSize: 4 }), [0, 1, 2, 3]);
  assert.deepEqual(tiers('EDGE', [4990, 5000, 7190, 7200, 9190, 9200]), [0, 1, 1, 2, 2, 3]);
  assert.deepEqual(tiers('RUSH', [31, 32, 35, 36, 39, 40, 0]), [0, 1, 1, 2, 2, 3, 0]);
  assert.deepEqual([M.dailyRewards(1).map((x) => x.coins), M.dailyRewards(3.5).map((x) => x.coins), sum(M.dailyRewards(3.5).map((x) => x.coins))], [[100, 100, 150], [350, 350, 530], 1230]);
});

test('Daily Challenge commit: tiers pay once per date, gold pays all three, best result, attempts, totals', () => {
  for (const offset of range(7, 0)) {                                 // one day of every mode
    const day = addDays('2026-12-14', offset);
    let s = dailySave(day, leaguePassed(1));                          // EM 1.3
    assert.equal(M.economyMultiplier(s), 1.3);
    const mode = M.dailySpec(day).mode;
    assert.deepEqual([M.dailyView(s, day).rewards.map((r) => [r.coins, r.paid]), M.dailyView(s, day).coinsLeft], [[[130, false], [130, false], [200, false]], 460]);
    const start = M.dailyAttemptStart(s, day);
    assert.deepEqual([start.ok, start.attempt, start.save.daily.records[day]], [true, 1, { mode, best: 0, bestTime: 0, tier: 0, paidTier: 0, attempts: 1, finishes: 0, open: true }]);
    let out = playDaily(start.save, day, 1);
    let rec = out.save.daily.records[day];
    assert.deepEqual([out.breakdown.dailyTierCoins, out.breakdown.purseCoins, rec.tier, rec.paidTier, rec.attempts, rec.finishes, rec.open], [130, 0, 1, 1, 1, 1, false], `${mode} bronze`);
    assert.deepEqual([out.breakdown.daily.tier, out.breakdown.daily.firstFinish, out.breakdown.daily.attempt, out.breakdown.daily.newTiers], [1, true, 1, [1]]);
    assert.deepEqual([out.save.daily.completedTotal, out.save.daily.goldTotal, out.save.streak.current], [1, 0, 1]);
    const bronzeBest = rec.best;
    out = playDaily(out.save, day, 0);                                // a worse run without Start: counted here, nothing paid
    rec = out.save.daily.records[day];
    assert.deepEqual([out.breakdown.dailyTierCoins, rec.tier, rec.best, rec.attempts, rec.finishes, out.breakdown.daily.improved], [0, 1, bronzeBest, 2, 2, false]);
    out = playDaily(out.save, day, 3);                                // straight to gold: silver + gold
    rec = out.save.daily.records[day];
    assert.deepEqual([out.breakdown.dailyTierCoins, rec.tier, rec.paidTier, out.breakdown.daily.newTiers, out.save.daily.goldTotal, out.save.daily.completedTotal], [330, 3, 3, [2, 3], 1, 1], `${mode} gold`);
    assert.notEqual(rec.best, bronzeBest);
    assert.deepEqual(out.notifications.filter((n) => n.type === 'dailyTier').map((n) => [n.tier, n.name, n.coins]), [[2, 'Silver', 130], [3, 'Gold', 200]]);
    out = playDaily(out.save, day, 3);
    assert.deepEqual([out.breakdown.dailyTierCoins, out.save.daily.goldTotal, out.save.daily.records[day].attempts], [0, 1, 4], 'each tier pays once per date');
    assert.deepEqual([M.dailyView(out.save, day).coinsLeft, M.dailyView(out.save, day).tierName, M.dailyView(out.save, day).streakPending], [0, 'Gold', false]);
    // gold on the first finished run pays all three
    out = playDaily(s, day, 3);
    assert.deepEqual([out.breakdown.dailyTierCoins, out.breakdown.daily.newTiers, out.save.daily.goldTotal], [460, [1, 2, 3], 1]);
    assert.deepEqual(M.normaliseSave(out.save, { today: day }).fixes, []);
  }
  // better results replace the best: lower lap, better position then lower time, higher score
  const ta = '2026-12-14';
  let s = dailySave(ta);
  let out = playDaily(s, ta, 1, { lapTimes: [32.2, 33], bestLap: 32.2 });
  out = playDaily(out.save, ta, 1, { lapTimes: [32.3, 33], bestLap: 32.3 });
  assert.equal(out.save.daily.records[ta].best, 32.2);
  out = playDaily(out.save, ta, 1, { lapTimes: [31.9, 33], bestLap: 31.9 });
  assert.equal(out.save.daily.records[ta].best, 31.9);
  const race = '2026-12-15';
  out = playDaily(dailySave(race), race, 2, { totalTime: 95 });
  out = playDaily(out.save, race, 2, { totalTime: 97 });
  assert.deepEqual([out.save.daily.records[race].best, out.save.daily.records[race].bestTime, out.breakdown.daily.improved], [2, 95, false]);
  out = playDaily(out.save, race, 2, { totalTime: 93 });
  assert.deepEqual([out.save.daily.records[race].best, out.save.daily.records[race].bestTime, out.breakdown.daily.improved], [2, 93, true]);
  // refusals and edge cases
  assert.deepEqual([M.dailyAttemptStart(newSave(), TODAY).reason, M.dailyAttemptStart(s, addDays(ta, 1)).reason, M.dailyAttemptStart(s, addDays(ta, -1)).reason, M.dailyAttemptStart(s, 'x').reason],
    ['locked', 'stale', 'clock_back', 'invalid']);
  assert.equal(play(newSave(), dailyRun(TODAY, 3)).reason, 'locked', 'the core refuses a Daily before it unlocks');
  // yesterday's challenge finished after midnight still counts for its own date; older ones do not
  s = dailySave(ta);
  out = play(s, dailyRun(ta, 2), addDays(ta, 1), { dailyRef: REF });
  assert.deepEqual([out.breakdown.dailyTierCoins, out.save.daily.records[ta].tier, out.save.streak.lastDay, out.breakdown.daily.skipped], [200, 2, addDays(ta, 1), null]);
  out = play(s, dailyRun(ta, 3), addDays(ta, 2), { dailyRef: REF });
  assert.deepEqual([out.breakdown.dailyTierCoins, out.breakdown.daily.skipped, out.save.daily.records[ta], out.save.daily.completedTotal, out.save.stats.events], [0, 'stale', undefined, 0, s.stats.events + 1]);
  // no REF block: position days still work; time and score days fall back to the controller's medal, capped at gold
  out = play(dailySave(race), dailyRun(race, 3), race);
  assert.deepEqual([out.breakdown.dailyTierCoins, out.breakdown.daily.refMissing], [350, false]);
  out = play(dailySave(ta), dailyRun(ta, 3, { medal: 4 }), ta);
  assert.deepEqual([out.breakdown.dailyTierCoins, out.breakdown.daily.refMissing, out.breakdown.daily.tier], [350, true, 3]);
  out = play(dailySave(ta), { ...dailyRun(ta, 3), dailyRef: REF }, ta);
  assert.deepEqual([out.breakdown.daily.tier, out.breakdown.daily.refMissing], [3, false], 'the ref may also ride on the result');
  // history and repair of records
  s = playDaily(playDaily(dailySave(ta), ta, 2).save, addDays(ta, 1), 1).save;
  assert.deepEqual(M.dailyHistory(s).map((h) => [h.day, h.weekday, h.mode, h.tierName]), [[addDays(ta, 1), 'tue', 'RACE', 'Bronze'], [ta, 'mon', 'TA', 'Silver']]);
  const bad = M.clone(s);
  bad.daily = { records: { nope: { tier: 1 }, '2026-12-01': 7, '2026-12-02': { mode: 'SOCCER', best: -1, tier: 9, paidTier: 2, attempts: 2 } }, completedTotal: -4, goldTotal: 1.5 };
  const fixed = M.normaliseSave(bad, { today: ta }).save.daily;
  assert.deepEqual(fixed, { records: { '2026-12-02': { mode: 'EDGE', best: 0, tier: 3, paidTier: 2, attempts: 2, finishes: 1 } }, completedTotal: 0, goldTotal: 1 });
});

// ------------------------------------------------------------------------------------------------- seasons
test('seasons: the month roll pays the closing season, grants its paint, resets the rating, starts a new one (02 §8.5)', () => {
  const at = (day, season, rating = 1820, tier = 5) => {
    const s = M.rollDay(saveWith(leaguePassed(1)), day, { hooks: false }).save;
    s.ranked = { ...s.ranked, rating, peak: rating, tier, peakTier: tier, promoPaid: tier, races: season.races, season };
    return s;
  };
  let s = at('2026-11-30', { id: '2026-11', races: 6, peakTier: 2 });
  assert.deepEqual([M.seasonView(s, '2026-11-30').qualifies, M.seasonView(s, '2026-11-30').reward, M.seasonView(s, '2026-11-30').paint.id, M.seasonView(s, '2026-11-30').daysLeft], [true, 800, 'paint.nov_slate', 0]);
  let out = M.rollDay(s, '2026-12-01');
  assert.deepEqual([out.breakdown.seasonCoins, out.save.ranked.seasonsPlayed, out.save.cosmetics.owned.includes('paint.nov_slate')], [800, 1, true]);
  assert.deepEqual([out.save.ranked.rating, out.save.ranked.tier, out.save.ranked.season], [1640, 4, { id: '2026-12', races: 0, peakTier: 4 }], '03 §3.6: 1820 -> 1640');
  assert.deepEqual([out.save.ranked.peak, out.save.ranked.peakTier], [1820, 5], 'lifetime peaks do not reset');
  assert.deepEqual(out.breakdown.achievements.map((a) => `${a.id}:${a.tier}`).filter((x) => x.startsWith('season')), ['season_ticket:1']);
  const note = out.notifications.find((n) => n.type === 'season');
  assert.deepEqual([note.id, note.races, note.coins, note.paint, note.ratingBefore, note.ratingAfter, note.next], ['2026-11', 6, 800, 'paint.nov_slate', 1820, 1640, '2026-12']);
  assert.equal(out.save.wallet.coins - s.wallet.coins, out.breakdown.total);
  assert.deepEqual(M.rollDay(out.save, '2026-12-02').breakdown.season, undefined, 'the same month settles nothing');
  assert.deepEqual([1600, 1400, 1250, 1090, 1100].map((r) => M.defaultSeasonReset({ rating: r }).rating), [1475, 1325, 1213, 1090, 1100]);
  // fewer than 5 races: no coins, no paint, no season counted; the reset and the new season still happen
  out = M.rollDay(at('2026-11-30', { id: '2026-11', races: 4, peakTier: 3 }, 1300, 2), '2026-12-01');
  assert.deepEqual([out.breakdown.seasonCoins, out.save.ranked.seasonsPlayed, out.save.cosmetics.owned.includes('paint.nov_slate'), out.save.ranked.rating, out.save.ranked.season],
    [undefined, 0, false, 1250, { id: '2026-12', races: 0, peakTier: 2 }]);
  // every peak tier pays its row
  assert.deepEqual(range(6, 0).map((t) => M.rollDay(at('2026-11-30', { id: '2026-11', races: 5, peakTier: t }), '2026-12-01').breakdown.seasonCoins), [200, 400, 800, 1400, 2200, 3200]);
  // several months skipped: only the stored season is settled; the same month's paint is granted once
  out = M.rollDay(at('2026-09-15', { id: '2026-09', races: 9, peakTier: 1 }, 1150, 1), '2026-12-02');
  assert.deepEqual([out.breakdown.seasonCoins, out.save.ranked.seasonsPlayed, out.save.ranked.season.id, out.save.cosmetics.owned.filter((id) => M.SEASON_PAINTS.includes(id))], [400, 1, '2026-12', ['paint.sep_harvest']]);
  const again = M.clone(out.save);
  again.ranked.season = { id: '2026-12', races: 5, peakTier: 0 };
  const sep = M.rollDay(M.rollDay(again, '2027-01-03').save, '2027-09-30', { hooks: false }).save;
  sep.ranked.season = { id: '2027-09', races: 5, peakTier: 0 };
  const next = M.rollDay(sep, '2027-10-01');
  assert.deepEqual([next.breakdown.seasonCoins, next.save.ranked.seasonsPlayed, next.breakdown.season.paintGranted], [200, 3, false], 'September paint again: already owned, still counted');
  // a first roll gives the running season its id; a save that never raced gets no season toast
  out = M.rollDay(newSave(), TODAY);
  assert.deepEqual(out.save.ranked.season, { id: '2026-12', races: 0, peakTier: 0 });
  out = M.rollDay(out.save, '2027-01-01');
  assert.deepEqual([out.save.ranked.season.id, out.notifications.filter((n) => n.type === 'season').length, out.save.ranked.rating], ['2027-01', 0, 1000]);
  // seam 1: ranked.js registers its reset (mutating the draft, or returning a save)
  s = at('2026-11-30', { id: '2026-11', races: 6, peakTier: 2 });
  M.registerSeasonReset((draft, info) => { draft.ranked.rating = 1234; draft.ranked.tier = 1; assert.equal(info.closing.id, '2026-11'); });
  try {
    out = M.rollDay(s, '2026-12-01');
    assert.deepEqual([out.save.ranked.rating, out.save.ranked.season], [1234, { id: '2026-12', races: 0, peakTier: 1 }]);
    M.registerSeasonReset((draft) => ({ ...draft, ranked: { ...draft.ranked, rating: 1500, tier: 3 } }));
    assert.deepEqual([M.rollDay(s, '2026-12-01').save.ranked.rating, M.rollDay(s, '2026-12-01').save.ranked.season.peakTier], [1500, 3]);
  } finally { M.registerSeasonReset(null); }
  // seam 2: a ranked.js that resets in its own rollDay hook is not reset a second time
  // (even one that runs before the settle hook and opens the new season itself: the closing season is still paid)
  for (const order of [1, 50]) {
    const off = M.registerHook('rollDay', (ctx) => {
      if (!ctx.monthChanged) return;
      ctx.save.ranked.rating = 1640;
      ctx.save.ranked.tier = 4;
      ctx.save.ranked.season = { id: '2026-12', races: 0, peakTier: 4 };
    }, { id: 'test-ranked-reset', order });
    try {
      out = M.rollDay(s, '2026-12-01');
      assert.deepEqual([out.save.ranked.rating, out.save.ranked.season, out.breakdown.seasonCoins, out.save.ranked.seasonsPlayed], [1640, { id: '2026-12', races: 0, peakTier: 4 }, 800, 1], `order ${order}`);
    } finally { off(); }
  }
});

test('seasons: a ranked result counts once for the running season, whoever adds it', () => {
  let s = M.rollDay(saveWith(leaguePassed(1)), TODAY).save;
  const ranked = () => ({ ...run('L1E2', 'nib', { position: 2 }), context: 'ranked', nominalS: 90 });
  let out = play(s, ranked());
  assert.deepEqual(out.save.ranked.season, { id: '2026-12', races: 1, peakTier: 0 });
  out = play(out.save, ranked());
  assert.equal(out.save.ranked.season.races, 2);
  assert.equal(play(out.save, run('L1E2', 'nib', {})).save.ranked.season.races, 2, 'only ranked results count');
  // a ranked.js that counts the race itself (and moves the tier) is not doubled
  const off = M.registerHook('commit:rewards', (ctx) => { if (ctx.kind === 'ranked') { ctx.save.ranked.season.races += 1; ctx.save.ranked.tier = 2; ctx.save.ranked.peakTier = 2; } }, { id: 'test-ranked-count' });
  try {
    out = play(out.save, ranked());
    assert.deepEqual(out.save.ranked.season, { id: '2026-12', races: 3, peakTier: 2 });
    assert.equal(out.breakdown.rankedPromoCoins, 400 + 800, 'the core still pays the promotions');
  } finally { off(); }
  // the first result after a month roll starts the new season at 1
  out.save.ranked.season.races = 7;
  out = play(out.save, ranked(), '2027-01-02');
  assert.deepEqual([out.save.ranked.season.id, out.save.ranked.season.races, out.save.ranked.seasonsPlayed, out.rolled.breakdown.seasonCoins], ['2027-01', 1, 1, 800]);
});

// ------------------------------------------------------------------------------------------------- everything together
test('no date at all: a save that was never rolled, committed without `today`, pays nothing dated and does not throw', () => {
  let s = saveWith(leaguePassed(1));
  assert.equal(s.clock.day, null);
  for (const r of [run('L1E2', 'nib', { position: 1, boostsFired: 12, edgeTime: 120 }), dailyRun(TODAY, 3), { ...run('L1E2', 'nib', {}), context: 'ranked', nominalS: 90 },
    { ...run('L1E1', 'nib', {}), context: 'versus' }]) {
    const out = M.commitResult(s, r);
    assert.equal(out.ok, true, r.context);
    assert.deepEqual([out.breakdown.missions, out.breakdown.streakCoins, out.breakdown.dailyTierCoins, out.save.missions.day, out.save.streak.current, out.save.clock.day], [[], 0, 0, null, 0, null]);
    s = out.save;
  }
  assert.ok(s.achievements.paid.winners_circle >= 1, 'undated rewards (achievements) are still paid');
  assert.deepEqual([M.missionsView(s).current, M.streakView(s).state, M.seasonView(s).current, M.dailyView(s, TODAY).finished], [false, 'new', false, false]);
  const b = M.buyUpgrade(withCoins(s, 500), 'nib', 'motor');
  assert.deepEqual([b.ok, b.rewards.missions, b.rewards.streakCoins], [true, [], 0]);
  // the first roll then starts everything
  const rolled = M.rollDay(s, TODAY);
  assert.deepEqual([rolled.save.missions.slots.length, rolled.save.ranked.season.id, M.streakView(rolled.save, TODAY).state], [3, '2026-12', 'new']);
  assert.deepEqual(M.normaliseSave(rolled.save, { today: TODAY }).fixes, []);
});

test('fuzz with every hook on: 600 random results over 120 days never throw, never lose coins, and need no repair', () => {
  let seed = 20261210;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  let s = withCoins(saveWith(leaguePassed(4)), 3000);
  let day = TODAY;
  s = M.rollDay(s, day).save;
  let commits = 0;
  const lines = { missions: 0, achievements: 0, streak: 0, daily: 0, season: 0 };
  for (let i = 0; i < 600; i++) {
    if (rnd() < 0.2) { day = addDays(day, 1 + Math.floor(rnd() * rnd() * 5)); const r = M.rollDay(s, day); lines.season += r.breakdown.seasonCoins || 0; s = r.save; }
    const kind = pick(['career', 'career', 'ta', 'ranked', 'daily', 'daily', 'versus', 'ghost']);
    let r;
    const open = M.EVENTS.filter((e) => M.eventState(s, e.id) !== 'locked' && M.ownedCarsOfClass(s, e.classId).length > 0);
    const e = pick(open);
    const car = pick(M.ownedCarsOfClass(s, e.classId));
    const noise = { position: 1 + Math.floor(rnd() * e.fieldSize), deslots: Math.floor(rnd() * 3), overtakes: Math.floor(rnd() * 12), boostOvertakes: Math.floor(rnd() * 3),
      draftOvertakes: Math.floor(rnd() * 3), boostsFired: Math.floor(rnd() * 8), edgeTime: rnd() * 40, longestEdgeChain: rnd() * 5, draftTime: rnd() * 20, nearSaves: Math.floor(rnd() * 3),
      cleanLaps: Math.floor(rnd() * 4), hitsGiven: Math.floor(rnd() * 2), distanceM: 1500 + rnd() * 6000, edgeScore: Math.floor(rnd() * 20000), fastestLapOfRace: rnd() < 0.3,
      maxDeslotSpeedFrac: rnd(), marginToNext: rnd() * 3 };
    if (kind === 'daily') r = dailyRun(day, Math.floor(rnd() * 4), rnd() < 0.5 ? {} : { distanceM: noise.distanceM, boostsFired: noise.boostsFired });
    else {
      r = run(e.id, car, noise);
      if (kind === 'ta') r = { ...run('L1E3', 'nib', noise), context: 'ta:T1:C', lapTimes: [20 + rnd() * 8, 20 + rnd() * 8, 20 + rnd() * 8], bestLap: 0 };
      if (kind === 'ranked') r = { ...r, context: 'ranked', nominalS: 90 };
      if (kind === 'versus') r = { ...r, context: 'versus' };
      if (kind === 'ghost') r = { ...run('L1E3', 'nib', noise), context: `ghost:h${i}`, ghostBeaten: rnd() < 0.5, own: false, verified: true };
    }
    const before = s;
    const out = M.commitResult(s, r, { today: rnd() < 0.05 ? addDays(day, -1) : day, extra: { dailyRef: REF } });
    if (!out.ok) continue;
    commits++;
    s = out.save;
    assert.ok(s.wallet.coins >= before.wallet.coins && s.wallet.coins - before.wallet.coins === out.breakdown.total, `coins follow the breakdown (${r.context})`);
    for (const k of ['missionsCompleted', 'events', 'wins']) assert.ok(s.stats[k] >= before.stats[k]);
    assert.ok(s.streak.cycles >= before.streak.cycles && s.streak.best >= before.streak.best && s.daily.completedTotal >= before.daily.completedTotal);
    for (const [id, t] of Object.entries(before.achievements.paid)) assert.ok(s.achievements.paid[id] >= t);
    lines.missions += sum(out.breakdown.missions.map((m) => m.coins));
    lines.achievements += sum(out.breakdown.achievements.map((m) => m.coins));
    lines.streak += out.breakdown.streakCoins;
    lines.daily += out.breakdown.dailyTierCoins;
    if (i % 7 === 0 && s.missions.slots.length === 3 && !s.missions.rerolled && s.missions.day === s.clock.day) { const rr = M.rerollMission(s, Math.floor(rnd() * 3)); if (rr.ok) s = rr.save; }
    if (i % 5 === 0) { const b = M.buyUpgrade(s, car, pick(M.UPGRADE_TRACKS)); if (b.ok) s = b.save; }
    if (i % 40 === 0) {
      const norm = M.normaliseSave(JSON.parse(JSON.stringify(s)), { today: day });
      assert.deepEqual(norm.fixes, [], `no repair needed after ${commits} commits`);
      assert.deepEqual(norm.save, s, 'repair leaves a valid save exactly as it is');
    }
  }
  assert.ok(commits > 500, `${commits} commits`);
  for (const [k, v] of Object.entries(lines)) if (k !== 'season') assert.ok(v > 0, `${k} paid something (${v})`);
  assert.ok(lines.season > 0, 'at least one season was settled with 5 ranked races');
  assert.deepEqual(M.normaliseSave(s, { today: day }).fixes, []);
  assert.ok(M.dayDiff(TODAY, day) > 100);
});
