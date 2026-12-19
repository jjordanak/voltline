// Tests for the reward tables of the meta-daily modules (02 §7, §9, §3.5; §15.3 check 5): data tables, the cosmetics
// catalog and purchase rules, achievements, car mastery. Missions, streak, Daily Challenge and seasons are in
// daily.test.mjs.
// Run: node --test tests/meta/daily-rewards.test.mjs      (about 1 s)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../../src/meta/index.js';
import { TODAY, sum, range, newSave, saveWith, leaguePassed, run } from './helpers.mjs';
import { addDays, withCoins, dailySave, play } from './daily-helpers.mjs';

// ------------------------------------------------------------------------------------------------- data tables
test('data: 33 mission templates, 45 achievements (143 tiers, 78,550 coins), 131 cosmetics (32,400 coins)', () => {
  assert.equal(M.MISSION_TEMPLATES.length, 33);
  assert.equal(new Set(M.MISSION_TEMPLATES.map((t) => t.id)).size, 33);
  assert.deepEqual(M.MISSION_TEMPLATES.map((t) => t.n), range(33));
  const perCat = {};
  for (const t of M.MISSION_TEMPLATES) perCat[t.category] = (perCat[t.category] || 0) + 1;
  assert.deepEqual(perCat, { volume: 2, results: 5, overtaking: 4, edge: 4, clean: 4, boost: 2, draft: 2, pace: 2, modes: 4, garage: 4 });
  assert.deepEqual(Object.keys(perCat), M.MISSION_CATEGORIES);
  const row = (id) => { const t = M.missionTemplate(id); return [t.targets.E, t.targets.M, t.targets.H, t.scope]; };
  assert.deepEqual(row('finish_events'), [3, 5, 8, 'day']);
  assert.deepEqual(row('comeback'), [null, 1, 1, 'single']);
  assert.deepEqual(row('edge_chain'), [2, 3, 4, 'single']);
  assert.deepEqual(row('rush_passes'), [15, 30, 50, 'day']);
  assert.deepEqual(row('buy_upgrades'), [1, 2, null, 'day']);
  assert.deepEqual(row('tuned_win'), [1, 2, null, 'day']);
  assert.deepEqual(M.MISSION_TEMPLATES.filter((t) => t.scope === 'single').map((t) => t.id), ['comeback', 'overtakes_single', 'edge_share', 'edge_chain']);
  assert.deepEqual(['E', 'M', 'H'].map((d) => M.MISSION_TEMPLATES.filter((t) => t.targets[d] !== null).length), [31, 33, 31]);
  assert.deepEqual(M.FIRST_DAY_MISSIONS.map((f) => [f.tpl, f.diff, M.missionTemplate(f.tpl).targets[f.diff]]),
    [['finish_events', 'E', 3], ['boosts_fired', 'M', 10], ['edge_time', 'H', 100]]);
  assert.equal(M.missionText('class_events', 'M', 4, 'B'), 'Finish 4 events in a Class B car');
  assert.equal(M.missionText('win_events', 'E', 1), 'Win an event against opponents');
  assert.equal(M.missionText('daily_tier', 'H', 1), 'Reach Gold in the Daily Challenge');
  for (const t of M.MISSION_TEMPLATES) for (const d of M.MISSION_DIFFS) assert.ok(!/[{}]/.test(M.missionText(t.id, d, t.targets[d] || 1, 'C')), t.id);
  assert.deepEqual([sum(M.STREAK_COINS), M.STREAK_TRACK.length, sum(M.DAILY_TIER_BASE)], [1100, 12, 350]);

  assert.deepEqual([M.ACHIEVEMENTS.length, M.ACHIEVEMENT_TIER_TOTAL, M.ACHIEVEMENT_COIN_TOTAL], [45, 143, 78550]);
  assert.equal(new Set(M.ACHIEVEMENT_IDS).size, 45);
  for (const a of M.ACHIEVEMENTS) {
    assert.equal(a.thresholds.length, a.coins.length, a.id);
    assert.ok(a.thresholds.every((t, i) => i === 0 || t > a.thresholds[i - 1]), `${a.id} ascending`);
    for (const t of range(a.thresholds.length)) assert.ok(M.achievementGoal(a.id, t).length > 5 && !/[{}]/.test(M.achievementGoal(a.id, t)), a.id);
  }
  assert.deepEqual(M.ACHIEVEMENTS.filter((a) => a.hidden).map((a) => a.id), ['air_mail']);
  // the whole table of 02 §9, literally: [stat key, thresholds, coins (S4 / S3 = the standard rows)]
  const S4 = [100, 300, 800, 2000];
  const S3 = [100, 300, 800];
  const table = {
    star_collector: ['career.stars', [20, 60, 110, 162], S4], rival_slayer: ['career.rivalsBeaten', [1, 3, 6], S3],
    clean_sweep: ['career.leaguesMastered', [1, 3, 6], S3], podium_regular: ['stats.podiums', [3, 30, 100, 250], S4],
    winners_circle: ['stats.wins', [1, 15, 60, 150], S4], underdog: ['stats.underdogWins', [1, 5, 20], S3],
    edge_dweller: ['stats.edgeTime', [60, 1000, 4000, 12000], S4], tightrope: ['stats.bestEdgeChain', [2, 4, 6], S3],
    clean_sheet: ['stats.cleanEvents', [3, 30, 120, 250], S4], untouchable: ['stats.bestCleanStreak', [3, 8, 15], S3],
    flying_lessons: ['stats.deslots', [10, 100, 500], [50, 100, 200]], saved_it: ['stats.nearSaves', [10, 100, 500], S3],
    full_send: ['stats.boostsFired', [10, 250, 1500], S3], battery_saver: ['stats.noBoostWins', [1, 10, 30], S3],
    air_mail: ['stats.airMail', [1], [200]], overtaker: ['stats.overtakes', [25, 300, 1500, 4000], S4],
    slipstreamer: ['stats.draftTime', [60, 600, 3000], S3], slingshot: ['stats.draftOvertakes', [5, 50, 250], S3],
    comeback_kid: ['stats.comebackWins', [1, 5, 20], S3], photo_finish: ['stats.photoFinishes', [1, 5, 15], S3],
    lights_to_flag: ['stats.lightsToFlag', [1, 8, 25], S3], paint_intact: ['stats.noContactWins', [3, 20, 60], S3],
    last_one_standing: ['stats.elimWins', [1, 8, 25], S3], rush_royalty: ['stats.rushPasses', [50, 500, 2000], S3],
    medal_cabinet: ['ta.medals>=1', [5, 20, 44], S3], gold_standard: ['ta.medals>=3', [3, 15, 44], S3],
    volt_hunter: ['ta.medals>=4', [1, 11, 44], [300, 1200, 4000]], ghostbuster: ['stats.pbImproved', [5, 40, 120], S3],
    challenger: ['stats.ghostLinksBeaten', [1, 5, 20], S3], gauntlet_thrown: ['stats.ghostLinksCreated', [1, 10], [100, 300]],
    garage_builder: ['garage.owned', [3, 6, 10], S3], wrench_time: ['stats.upgradesBought', [6, 60, 180, 360], S4],
    maxed_out: ['garage.maxed', [1, 4, 10], S3], car_whisperer: ['garage.masteryLevels', [5, 20, 50], S3],
    setup_artist: ['stats.tunedTracks.size', [3, 11], [100, 300]], dressed_to_win: ['cosmetics.owned', [10, 30, 60], S3],
    regular: ['streak.best', [3, 7, 30, 100], S4], mission_control: ['stats.missionsCompleted', [9, 60, 200, 500], S4],
    daily_driver: ['daily.completedTotal', [3, 30, 100, 200], S4], daily_gold: ['daily.goldTotal', [3, 20, 60], S3],
    odometer: ['stats.distanceKm', [50, 500, 1500, 3000], S4], climber: ['ranked.peakTier', [1, 2, 4, 5], S4],
    ranked_veteran: ['ranked.races', [10, 100, 300], S3], season_ticket: ['ranked.seasonsPlayed', [1, 3, 12], S3],
    house_rules: ['versus.matches', [1, 10, 50], [100, 300, 500]],
  };
  assert.deepEqual(Object.keys(table), M.ACHIEVEMENT_IDS, 'ids in the order of 02 §9');
  for (const a of M.ACHIEVEMENTS) assert.deepEqual([a.key, a.thresholds, a.coins], table[a.id], a.id);
  const extra = Object.fromEntries(M.ACHIEVEMENTS.filter((a) => Object.keys(a.rewards).length).map((a) => [a.id, a.rewards]));
  assert.deepEqual(extra, { star_collector: { 4: ['paint.volt_chrome'] }, rival_slayer: { 3: ['title.rival_slayer'] }, clean_sweep: { 3: ['title.completionist'] },
    winners_circle: { 4: ['title.serial_winner'] }, underdog: { 3: ['title.underdog'] }, edge_dweller: { 3: ['spark.gold_leaf'] }, untouchable: { 3: ['title.untouchable'] },
    flying_lessons: { 3: ['title.frequent_flyer'] }, air_mail: { 1: ['title.air_mail'] }, overtaker: { 4: ['title.overtaker'] }, gold_standard: { 3: ['title.gold_standard'] },
    volt_hunter: { 2: ['finish.neon_wire'], 3: ['title.voltmaster'] }, wrench_time: { 4: ['title.chief_mechanic'] }, maxed_out: { 2: ['finish.chrome'] },
    regular: { 3: ['title.regular'], 4: ['rail.heartbeat_red'] }, daily_driver: { 4: ['title.daily_driver'] }, climber: { 3: ['rail.pulse_white'] } });
  // the 33 mission rows of 02 §8.2, literally: Easy / Medium / Hard targets
  const targets = { finish_events: [3, 5, 8], drive_km: [10, 20, 35], win_events: [1, 2, 4], podiums: [2, 4, 6], earn_stars: [1, 2, 3], lead_laps: [3, 6, 10],
    comeback: [null, 1, 1], overtakes_total: [10, 20, 35], overtakes_single: [4, 6, 8], boost_passes: [2, 4, 7], rush_passes: [15, 30, 50], edge_time: [30, 60, 100],
    edge_share: [15, 20, 25], edge_chain: [2, 3, 4], edge_medal: [1, 2, 3], clean_events: [1, 3, 5], clean_laps: [5, 10, 18], no_contact: [1, 2, 4], near_saves: [2, 4, 7],
    boosts_fired: [5, 10, 18], no_boost_win: [null, 1, 2], draft_time: [15, 30, 50], slingshots: [1, 3, 5], fastest_laps: [1, 2, 3], pb_laps: [1, 2, 3], daily_tier: [1, 1, 1],
    ranked_finish: [1, 2, 4], ranked_top2: [1, 2, 3], elim_final: [1, 2, 3], class_events: [2, 4, 6], car_variety: [2, 3, 4], buy_upgrades: [1, 2, null], tuned_win: [1, 2, null] };
  assert.deepEqual(Object.fromEntries(M.MISSION_TEMPLATES.map((t) => [t.id, [t.targets.E, t.targets.M, t.targets.H]])), targets);
  assert.deepEqual([M.STREAK_COINS, M.DAILY_TIER_BASE, M.MISSION_REWARD_BASE, M.MISSION_BONUS_BASE, M.SEASON_REWARD, M.SEASON_MIN_RACES, M.STREAK_SHIELD_START, M.STREAK_SHIELD_MAX],
    [[50, 70, 100, 130, 150, 200, 400], [100, 100, 150], { E: 80, M: 120, H: 180 }, 120, [200, 400, 800, 1400, 2200, 3200], 5, 1, 2]);
  const prices = Object.fromEntries(M.COSMETICS.filter((c) => c.source.type === 'coins').map((c) => [c.id, c.source.price]));
  assert.deepEqual(prices, { 'paint.tangerine': 300, 'paint.teal': 300, 'paint.violet': 400, 'paint.hot_pink': 400, 'paint.sky_blue': 500, 'paint.burgundy': 500, 'paint.mint': 600,
    'paint.copper': 800, 'paint.midnight_blue': 1000, 'paint.pearl_white': 1200, 'finish.matte': 1500, 'finish.metallic': 2500, 'finish.pearlescent': 4000,
    'livery.twin_stripe': 400, 'livery.side_flash': 400, 'livery.half_split': 600, 'livery.chequer_band': 800, 'livery.bolt': 1000, 'livery.fade': 1200,
    'livery.pinstripe_grid': 1500, 'livery.hazard': 1800, 'rail.orange': 800, 'rail.violet': 800, 'rail.red': 1200, 'rail.gold': 1800, 'rail.ice_blue': 2400,
    'spark.green': 600, 'spark.pink': 600, 'spark.purple': 1000, 'spark.red': 1500 });
  assert.equal(M.achievementGoal('overtaker', 3), 'Make 1,500 overtakes');

  const kinds = Object.fromEntries(M.COSMETIC_KINDS.map((k) => [k, M.cosmeticsOfKind(k)]));
  assert.deepEqual(M.COSMETIC_KINDS.map((k) => kinds[k].length), [40, 6, 33, 15, 12, 25]);
  assert.equal(new Set(M.COSMETIC_IDS).size, 131);
  const coinSum = (k) => sum(kinds[k].filter((c) => c.source.type === 'coins').map((c) => c.source.price));
  assert.deepEqual(['paint', 'finish', 'livery', 'rail', 'spark', 'title'].map(coinSum), [6000, 8000, 7700, 7000, 3700, 0]);
  assert.deepEqual([M.COSMETICS.filter((c) => c.source.type === 'coins').length, M.COSMETIC_COIN_TOTAL], [30, 32400]);
  const earned = M.COSMETICS.filter((c) => c.kind !== 'title' && !['free', 'coins'].includes(c.source.type));
  assert.equal(earned.length, 62, '62 earned non-title items');
  for (const c of M.COSMETICS) {
    assert.ok(c.id.startsWith(`${c.kind}.`) && M.COSMETIC_SOURCE_TYPES.includes(c.source.type), `${c.id} has exactly one typed source`);
    assert.ok(M.cosmeticKnown(c.id) && M.cosmeticUnlockText(c.id).length > 0, c.id);
  }
  assert.equal(M.cosmeticKnown('paint.unobtainium'), false, 'the catalog replaced the namespace check');
});

test('data: every cosmetic granted anywhere is in the catalog with the matching source (02 §15.3 check 5)', async (t) => {
  const free = M.COSMETICS.filter((c) => c.source.type === 'free').map((c) => c.id).sort();
  assert.deepEqual(free, M.FREE_COSMETICS.slice().sort(), 'catalog free items = the core list');
  M.RIVALS.forEach((r) => r.reward.cosmetics.forEach((id) => assert.deepEqual(M.cosmeticDef(id).source, { type: 'rival', rival: r.n }, id)));
  M.LEAGUES.forEach((l) => assert.deepEqual(M.cosmeticDef(l.masteryPaint).source, { type: 'leagueMastery', league: l.league }));
  for (const car of M.CARS) {
    const mc = M.masteryCosmetics(car.id);
    assert.deepEqual([M.cosmeticDef(mc.works).source.level, M.cosmeticDef(mc.master).source.level, M.cosmeticDef(mc.title).source.level], [2, 5, 5]);
    assert.deepEqual([M.cosmeticDef(mc.works).carId, M.cosmeticDef(mc.title).carId], [car.id, null]);
    for (const slot of ['paint', 'paint2', 'finish', 'livery']) assert.equal(M.cosmeticDef(car.look[slot]).source.type, 'free', `${car.id} default ${slot}`);
  }
  // achievements <-> catalog, both ways
  const fromAch = M.ACHIEVEMENTS.flatMap((a) => Object.entries(a.rewards).flatMap(([tier, ids]) => ids.map((id) => `${id}|${a.id}|${tier}`))).sort();
  const fromCat = M.COSMETICS.filter((c) => c.source.type === 'achievement').map((c) => `${c.id}|${c.source.id}|${c.source.tier}`).sort();
  assert.deepEqual(fromAch, fromCat);
  assert.equal(fromCat.filter((x) => x.startsWith('title.')).length, 13, '13 achievement titles');
  assert.deepEqual(M.COSMETICS.filter((c) => c.source.type === 'streak').sort((a, b) => a.source.cycle - b.source.cycle).map((c) => c.id), M.STREAK_TRACK);
  assert.deepEqual(M.COSMETICS.filter((c) => c.source.type === 'season').sort((a, b) => a.source.month - b.source.month).map((c) => c.id), M.SEASON_PAINTS);
  assert.deepEqual([M.DEFAULT_EQUIPPED.rail, M.DEFAULT_EQUIPPED.spark, M.DEFAULT_TITLE].map((id) => M.cosmeticDef(id).source.type), ['free', 'free', 'free']);
  // render parameters exist for every non-title id, and the renderer knows no paint / finish / livery / rail / spark we lack
  let render;
  try { render = await import('../../src/render/cosmetics.js'); } catch (e) { t.diagnostic(`src/render/cosmetics.js not importable: ${e.message}`); return; }
  const ours = M.COSMETICS.filter((c) => c.kind !== 'title').map((c) => c.id).sort();
  const theirs = Object.keys(render.COSMETIC_PARAMS).filter((id) => !id.startsWith('trail.')).sort();
  assert.deepEqual(ours, theirs);
  assert.deepEqual(render.SEASON_PAINT_IDS, M.SEASON_PAINTS);
  M.registerCosmeticParams(render.cosmeticParams);
  try {
    assert.deepEqual(M.cosmeticEntry('paint.copper'), { id: 'paint.copper', kind: 'paint', name: 'Copper', source: { type: 'coins', price: 800 },
      carId: null, hidden: false, params: render.PAINTS['paint.copper'] });
  } finally { M.registerCosmeticParams(null); }
  assert.equal(M.cosmeticEntry('paint.copper').params, null);
});

test('index.js: every `export *` module is reachable and no two of them export the same name', async () => {
  const src = readFileSync(new URL('../../src/meta/index.js', import.meta.url), 'utf8');
  const files = [...src.matchAll(/^export \* from '(.+?)';/gm)].map((m) => m[1]);
  for (const f of ['./data/missions.js', './data/achievements.js', './data/cosmetics.js', './cosmeticsShop.js', './streak.js',
    './missions.js', './daily.js', './achievements.js', './mastery.js']) assert.ok(files.includes(f), `${f} is exported from index.js`);
  const owner = new Map();
  for (const f of files) {
    const ns = await import(new URL(`../../src/meta/${f.slice(2)}`, import.meta.url));
    for (const name of Object.keys(ns)) {
      assert.ok(!owner.has(name), `"${name}" is exported by both ${owner.get(name)} and ${f}: it would vanish from index.js`);
      owner.set(name, f);
      assert.ok(name in M, `${name} (${f}) reachable through index.js`);
    }
  }
  for (const p of ['commit:rewards', 'commit:missions', 'commit:achievements', 'purchase', 'rollDay', 'rollDay:after']) assert.ok(M.listHooks(p).length > 0, p);
  assert.deepEqual(M.listHooks('commit:missions').filter((id) => /^(missions|streak)\./.test(id)), ['missions.progress', 'streak.tick']);
  assert.deepEqual(M.listHooks('rollDay').filter((id) => /^(daily|missions)\./.test(id)), ['daily.season', 'missions.draw']);
});

// ------------------------------------------------------------------------------------------------- achievements
/** Put a save into the state where an achievement's stat key has exactly `value`. */
function setValue(save, key, value) {
  const s = M.clone(save);
  const whole = Math.floor(value + 1e-9);
  if (key === 'career.stars') {
    s.career.events = {};
    let left = whole;
    for (const id of M.EVENT_IDS) { const n = Math.min(3, left); if (n > 0) s.career.events[id] = { ...M.newEventRecord(), plays: 1, stars: [0, 1, 3, 7][n] }; left -= n; }
  } else if (key === 'career.rivalsBeaten') {
    for (let n = 1; n <= 6; n++) { if (n <= whole) s.career.events[`L${n}B`] = { ...M.newEventRecord(), plays: 1, stars: 1 }; else delete s.career.events[`L${n}B`]; }
  } else if (key === 'career.leaguesMastered') {
    s.career.events = {};
    for (let l = 1; l <= whole; l++) for (const e of M.leagueEvents(l)) s.career.events[e.id] = { ...M.newEventRecord(), plays: 1, stars: 7 };
  } else if (key.startsWith('ta.medals>=')) {
    const k = Number(key.slice(-1));
    s.timeAttack = { 'T2R:C': { ...M.newTimeAttackRecord(), bestLap: 20, medal: 4 } };       // reverse pairs never count
    M.timeAttackView(s).slice(0, whole).forEach((p) => { s.timeAttack[p.key] = { ...M.newTimeAttackRecord(), bestLap: 20, medal: k, medalPaid: k }; });
    M.timeAttackView(s).slice(whole).forEach((p) => { s.timeAttack[p.key] = { ...M.newTimeAttackRecord(), bestLap: 20, medal: k - 1 }; });
  } else if (key === 'garage.owned') {
    s.garage.cars = Object.fromEntries(M.CAR_IDS.slice(0, whole).map((id) => [id, s.garage.cars[id] || M.newCarRecord(id)]));
  } else if (key === 'garage.maxed') {
    s.garage.cars = Object.fromEntries(M.CAR_IDS.map((id, i) => { const rec = s.garage.cars[id] || M.newCarRecord(id); for (const t of M.UPGRADE_TRACKS) rec.up[t] = i < whole ? 6 : (t === 'cap' ? 5 : 6); return [id, rec]; }));
  } else if (key === 'garage.masteryLevels') {
    let left = whole;
    s.garage.cars = Object.fromEntries(M.CAR_IDS.map((id) => { const lvl = Math.min(5, left); left -= lvl; return [id, { ...(s.garage.cars[id] || M.newCarRecord(id)), odoM: lvl > 0 ? M.MASTERY_ODO_M[lvl - 1] : 14999 }]; }));
  } else if (key === 'cosmetics.owned') {
    const titles = M.COSMETICS.filter((c) => c.kind === 'title' && c.source.type !== 'free').map((c) => c.id);
    s.cosmetics.owned = [...titles, ...M.COSMETICS.filter((c) => c.kind !== 'title' && c.source.type !== 'free').slice(0, whole).map((c) => c.id)];
  } else if (key === 'stats.tunedTracks.size') s.stats.tunedTracks = M.SLOTS.slice(0, whole).map((x) => x.slot);
  else if (key === 'stats.distanceKm') s.stats.distanceM = value * 1000;
  else { const [group, name] = key.split('.'); s[group][name] = value; }
  return s;
}

test('achievements: every tier of all 45 unlocks exactly at its threshold and pays its coins and reward', () => {
  const base = newSave();
  let tiersChecked = 0;
  for (const a of M.ACHIEVEMENTS) {
    const fractional = ['stats.edgeTime', 'stats.bestEdgeChain', 'stats.draftTime', 'stats.distanceKm'].includes(a.key);
    a.thresholds.forEach((at, i) => {
      const tier = i + 1;
      const below = setValue(base, a.key, fractional ? at - 0.01 : at - 1);
      assert.ok(Math.abs(M.achievementValue(below, a.key) - (fractional ? at - 0.01 : at - 1)) < 1e-6, `${a.id}: the helper sets ${a.key}`);
      assert.equal(M.achievementProgress(below, a.id).reached, tier - 1, `${a.id} ${tier}: not yet at ${at} - 1`);
      const settledBelow = M.settleAchievements(below);
      assert.equal(settledBelow.save.achievements.paid[a.id] || 0, tier - 1, `${a.id} ${tier}: just below pays up to tier ${tier - 1}`);
      // from "tiers below already paid" to exactly the threshold: this tier and nothing else of this achievement
      const atIt = setValue(settledBelow.save, a.key, at);
      const out = M.settleAchievements(atIt);
      const mine = out.rewards.achievements.filter((x) => x.id === a.id);
      assert.deepEqual(mine, [{ id: a.id, tier, name: a.name, coins: a.coins[i] }], `${a.id} ${tier}: exactly at ${at}`);
      assert.equal(out.save.achievements.paid[a.id], tier);
      for (const id of a.rewards[tier] || []) assert.ok(out.save.cosmetics.owned.includes(id), `${a.id} ${tier} grants ${id}`);
      const note = out.notifications.find((n) => n.type === 'achievement' && n.id === a.id);
      assert.deepEqual([note.tier, note.coins, note.cosmetics, note.hidden], [tier, a.coins[i], a.rewards[tier] || [], a.hidden]);
      assert.equal(out.save.wallet.coins - atIt.wallet.coins, sum(out.rewards.achievements.map((x) => x.coins)));
      assert.equal(M.settleAchievements(out.save).changed, false, 'idempotent');
      tiersChecked++;
    });
    // reaching the top value at once pays every tier in order
    const top = M.settleAchievements(setValue(base, a.key, a.thresholds[a.thresholds.length - 1]));
    assert.deepEqual(top.rewards.achievements.filter((x) => x.id === a.id).map((x) => [x.tier, x.coins]), a.coins.map((c, i) => [i + 1, c]), `${a.id}: skipped tiers are paid together`);
  }
  assert.equal(tiersChecked, 143);
});

test('achievements: derived through real commits, purchases and day rolls; totals; hidden one; view; repair', () => {
  // a commit: the first win pays Winner's Circle I, and not again
  let s = newSave();
  let out = play(s, run('L1E1', 'nib', { position: 1, positionAtLapEnd: [2, 1, 1], marginToNext: 1 }));
  assert.deepEqual(out.breakdown.achievements, [{ id: 'winners_circle', tier: 1, name: 'Winner\'s Circle', coins: 100 }]);
  assert.deepEqual(play(out.save, run('L1E1', 'nib', { position: 1, positionAtLapEnd: [2, 1, 1], marginToNext: 1 })).breakdown.achievements, []);
  // the hidden achievement: a deslot at 95% of top speed
  assert.deepEqual([M.achievementProgress(out.save, 'air_mail').name, M.achievementProgress(out.save, 'air_mail').tiers[0].goal, M.achievementProgress(out.save, 'air_mail').hidden], ['???', '???', true]);
  assert.equal(M.cosmeticStatus(out.save, 'title.air_mail').name, '???');
  const air = play(out.save, run('L1E1', 'nib', { deslots: 1, maxDeslotSpeedFrac: 0.95 }));
  assert.deepEqual(air.breakdown.achievements.map((a) => [a.id, a.coins]), [['air_mail', 200]]);
  assert.deepEqual([M.achievementProgress(air.save, 'air_mail').name, air.save.cosmetics.owned.includes('title.air_mail'), M.cosmeticStatus(air.save, 'title.air_mail').name], ['Air Mail', true, 'Air Mail']);
  assert.equal(M.equip(air.save, { slot: 'title', id: 'title.air_mail' }).ok, true);
  // purchases: Wrench Time I arrives with the 6th upgrade level, Garage Builder I with the 3rd car
  s = withCoins(saveWith(leaguePassed(1)), 20000);
  const tiersAt = [];
  for (const t of M.UPGRADE_TRACKS) { const b = M.buyUpgrade(s, 'nib', t); s = b.save; tiersAt.push(b.rewards.achievements.filter((a) => a.id === 'wrench_time').length); }
  assert.deepEqual(tiersAt, [0, 0, 0, 0, 0, 1]);
  assert.deepEqual(M.buyCar(s, 'thimble').rewards.achievements.filter((a) => a.id === 'garage_builder'), []);
  s = M.buyCar(M.buyCar(s, 'thimble').save, 'ratchet');
  assert.deepEqual(s.rewards.achievements.filter((a) => a.id === 'garage_builder').map((a) => a.tier), [1]);
  // versus feeds only House Rules
  out = play(s.save, { ...run('L1E1', 'nib', { position: 1 }), context: 'versus' });
  assert.deepEqual([out.breakdown.achievements.map((a) => a.id), out.breakdown.total, out.save.stats.wins], [['house_rules'], 100, s.save.stats.wins]);
  // settleAchievements covers mutations that run no hook
  const link = M.noteGhostLinkCreated(out.save, 'abc123');
  const settled = M.settleAchievements(link);
  assert.deepEqual([settled.changed, settled.rewards.achievements.map((a) => a.id), settled.save.ui.toasts.some((n) => n.type === 'achievement' && n.id === 'gauntlet_thrown')], [true, ['gauntlet_thrown'], true]);
  assert.equal(M.settleAchievements(settled.save).save, settled.save);
  // a day roll evaluates too (stats changed by something that ran no hook)
  const rolled = M.rollDay(link, addDays(link.clock.day, 1));
  assert.deepEqual(rolled.breakdown.achievements.map((a) => a.id), ['gauntlet_thrown']);
  // everything at its top threshold: 143 tiers, 78,550 coins, the 19 reward cosmetics
  let all = newSave();
  for (const a of M.ACHIEVEMENTS) all = setValue(all, a.key, a.thresholds[a.thresholds.length - 1]);
  all = setValue(all, 'career.stars', 162);                           // (leaguesMastered and rivalsBeaten rewrite events)
  const full = M.settleAchievements(all);
  const view = M.achievementsView(full.save);
  assert.deepEqual([view.tiersPaid, view.tiersTotal, view.coinsPaid, view.coinsTotal, view.completed, view.count], [143, 143, 78550, 78550, 45, 45]);
  assert.equal(sum(full.rewards.achievements.map((a) => a.coins)), 78550);
  assert.equal(full.save.wallet.coins - all.wallet.coins, 78550);
  const rewardIds = M.ACHIEVEMENTS.flatMap((a) => Object.values(a.rewards).flat());
  assert.deepEqual([rewardIds.length, rewardIds.every((id) => full.save.cosmetics.owned.includes(id))], [19, true]);
  assert.equal(M.completion(full.save).parts.achievementTiers, 143);
  // a reward can feed another achievement in the same evaluation: Regular IV grants a rail glow, the 10th cosmetic
  const chain = M.settleAchievements(setValue(setValue(newSave(), 'cosmetics.owned', 9), 'streak.best', 100));
  assert.deepEqual(chain.rewards.achievements.filter((a) => ['regular', 'dressed_to_win'].includes(a.id)).map((a) => `${a.id}:${a.tier}`),
    ['regular:1', 'regular:2', 'regular:3', 'regular:4', 'dressed_to_win:1']);
  // view rows
  const p = M.achievementProgress(setValue(newSave(), 'stats.overtakes', 150), 'overtaker');
  assert.deepEqual([p.value, p.paid, p.reached, p.nextAt, p.fraction, p.next.goal, p.tiers[3].rewards, p.coinsTotal], [150, 0, 1, 25, 1, 'Make 25 overtakes', [{ id: 'title.overtaker', kind: 'title', name: 'Overtaker' }], 3200]);
  assert.equal(M.achievementProgress(newSave(), 'nope'), null);
  // repair drops unknown ids and impossible tiers
  const bad = M.clone(full.save);
  bad.achievements.paid = { ...bad.achievements.paid, bogus: 2, overtaker: 9, podium_regular: -1, clean_sheet: 1.5 };
  const fixed = M.normaliseSave(bad, { today: TODAY });
  assert.deepEqual([fixed.save.achievements.paid.bogus, fixed.save.achievements.paid.overtaker, 'podium_regular' in fixed.save.achievements.paid, 'clean_sheet' in fixed.save.achievements.paid, fixed.fixes.includes('achievements.paid cleaned')],
    [undefined, 4, false, false, true]);
});

// ------------------------------------------------------------------------------------------------- cosmetics
test('cosmetics: purchase rules, equip, shop view, unlock texts, looks', () => {
  const fresh = newSave();                                            // 150 coins, paint booth still closed
  assert.deepEqual([M.buyCosmetic(fresh, 'paint.teal').reason, M.cosmeticShopView(fresh).shopUnlocked, M.cosmeticStatus(fresh, 'paint.teal').canBuy], ['locked', false, false]);
  let s = withCoins(saveWith({ L1E1: 1 }), 150);                      // garage open, 300 coins
  assert.equal(s.wallet.coins, 300);
  assert.deepEqual([M.buyCosmetic(s, 'paint.nope').reason, M.buyCosmetic(s, 'paint.volt_yellow').reason, M.buyCosmetic(s, 'trail.cyan').reason], ['unknown', 'already_owned', 'unknown']);
  for (const id of ['rail.lamp_amber', 'paint.workbench_amber', 'finish.chrome', 'spark.ember_orange', 'paint.dec_evergreen', 'livery.works.nib', 'title.voltline_champion']) {
    const r = M.buyCosmetic(withCoins(s, 99999), id);
    assert.deepEqual([r.ok, r.reason, r.unlock.length > 5], [false, 'locked', true], `${id} is earned, never sold`);
  }
  assert.deepEqual(M.buyCosmetic(s, 'paint.violet'), { ok: false, reason: 'not_enough_coins', price: 400 });
  let buy = M.buyCosmetic(s, 'paint.teal');                           // exactly enough
  assert.deepEqual([buy.ok, buy.price, buy.save.wallet.coins, buy.save.wallet.spent - s.wallet.spent, buy.save.cosmetics.owned, buy.equipped], [true, 300, 0, 300, ['paint.teal'], false]);
  assert.equal(s.cosmetics.owned.length, 0, 'the input save is not mutated');
  assert.equal(M.buyCosmetic(buy.save, 'paint.teal').reason, 'already_owned');
  assert.deepEqual(buy.save.garage.cars.nib.look, s.garage.cars.nib.look, 'buying does not equip');
  // equip: free and unlimited, owned items only, kind must fit the slot
  assert.equal(M.equip(s, { slot: 'paint', id: 'paint.teal', carId: 'nib' }).reason, 'locked');
  let eq = M.equip(buy.save, { slot: 'paint', id: 'paint.teal', carId: 'nib' });
  eq = M.equip(eq.save, { slot: 'paint2', id: 'paint.teal', carId: 'nib' });
  assert.deepEqual([eq.save.garage.cars.nib.look.paint, eq.save.garage.cars.nib.look.paint2, eq.save.wallet.coins], ['paint.teal', 'paint.teal', 0]);
  assert.deepEqual(M.cosmeticStatus(eq.save, 'paint.teal', 'nib').equippedSlots, ['paint', 'paint2']);
  // buy and equip in one step; a bad equip target refuses the whole purchase
  s = withCoins(s, 5000);
  buy = M.buyCosmetic(s, 'rail.gold', { equip: { slot: 'rail' } });
  assert.deepEqual([buy.ok, buy.equipped, buy.save.cosmetics.equipped.rail, buy.save.wallet.coins], [true, true, 'rail.gold', s.wallet.coins - 1800]);
  assert.deepEqual([M.buyCosmetic(s, 'rail.gold', { equip: { slot: 'spark' } }).reason, M.buyCosmetic(s, 'finish.matte', { equip: { slot: 'finish', carId: 'glint' } }).reason], ['invalid', 'not_owned']);
  buy = M.buyCosmetic(s, 'finish.matte', { equip: { slot: 'finish', carId: 'nib' } });
  assert.deepEqual([buy.save.garage.cars.nib.look.finish, M.carLook(buy.save, 'nib').finish], ['finish.matte', 'finish.matte']);
  // buying all 30 coin items costs 32,400 and walks Dressed to Win through its first two tiers (10, 30)
  s = withCoins(saveWith({ L1E1: 1 }), 40000);
  const start = s.wallet.coins;
  const tiers = [];
  let spent = 0;
  let rewards = 0;
  const forSale = M.COSMETICS.filter((c) => c.source.type === 'coins');
  forSale.forEach((c, i) => {
    const b = M.buyCosmetic(s, c.id);
    assert.equal(b.ok, true, c.id);
    spent += b.price;
    rewards += b.rewards.total;
    b.rewards.achievements.filter((a) => a.id === 'dressed_to_win').forEach((a) => tiers.push([i + 1, a.tier, a.coins]));
    s = b.save;
  });
  assert.deepEqual([spent, tiers, start - s.wallet.coins + rewards], [32400, [[10, 1, 100], [30, 2, 300]], 32400]);
  assert.deepEqual([M.ownedCosmeticCount(s), M.cosmeticShopView(s).forSale, M.cosmeticShopView(s).forSaleCoins, M.achievementValue(s, 'cosmetics.owned')], [30, 0, 0, 30]);
  // shop view
  s = withCoins(saveWith(leaguePassed(1)), 700);
  s.cosmetics.owned.push('livery.works.nib');
  const view = M.cosmeticShopView(s, { carId: 'nib' });
  assert.deepEqual(view.kinds.map((k) => [k.kind, k.total]), [['paint', 40], ['finish', 6], ['livery', 15], ['rail', 15], ['spark', 12], ['title', 25]]);
  const item = (id) => view.kinds.flatMap((k) => k.items).find((x) => x.id === id);
  assert.deepEqual([item('paint.volt_yellow').state, item('paint.cobalt').state, item('paint.teal').state, item('paint.teal').canBuy, item('finish.pearlescent').affordable, item('rail.lamp_amber').state, item('paint.grand_prix_gold').state],
    ['equipped', 'owned', 'for_sale', true, false, 'owned', 'locked']);
  assert.deepEqual([item('livery.works.nib').state, item('livery.master.nib').state, item('livery.works.thimble'), item('title.rookie').state], ['owned', 'locked', undefined, 'equipped']);
  assert.deepEqual([view.equipped.paint, view.equipped.rail, view.forSale, view.forSaleCoins, view.coinTotal], ['paint.volt_yellow', 'rail.cyan', 30, 32400, 32400]);
  assert.equal(M.cosmeticShopView(s, { kind: 'spark' }).kinds.length, 1);
  assert.deepEqual(['paint.copper', 'rail.lamp_amber', 'paint.canyon_rust', 'finish.neon_wire', 'spark.ember_orange', 'rail.rainbow_cycle', 'paint.jul_ember', 'livery.master.glint', 'title.rookie'].map(M.cosmeticUnlockText), [
    '800 coins', 'Beat Pip Tamsin (rival 1)', 'Earn all 27 stars in the Canyon Trophy', 'Volt Hunter II: Hold a Volt medal on 11 track and class pairs',
    'Complete a 7-day streak cycle', 'Complete 7 7-day streak cycles', 'Finish 5 ranked races in July (it returns every year)', 'Glint mastery level 5 (320 km driven)', 'Free']);
  // preview anything before buying; looks for the renderer; a loaner keeps its default paint with the player's glow
  const pre = M.previewLook(s, 'nib', { paint: 'paint.copper', livery: 'livery.works.nib', rail: 'rail.gold', finish: 'finish.gloss' });
  assert.deepEqual([pre.ok, pre.look.paint, pre.look.glow, pre.owned, pre.allOwned, pre.cost], [true, 'paint.copper', 'rail.gold', { paint: false, livery: true, rail: false, finish: true }, false, 2600]);
  assert.deepEqual([M.previewLook(s, 'nib', { livery: 'livery.works.thimble' }).reason, M.previewLook(s, 'nib', { paint: 'rail.gold' }).reason, M.previewLook(s, 'nib', { hat: 'paint.teal' }).reason, M.previewLook(s, 'x').reason],
    ['invalid', 'invalid', 'invalid', 'unknown']);
  const mine = M.equip(s, { slot: 'rail', id: 'rail.lamp_amber' }).save;
  assert.deepEqual(M.carLook(mine, 'cathode'), { carId: 'cathode', paint: 'paint.cobalt', paint2: 'paint.volt_yellow', finish: 'finish.gloss', livery: 'livery.solid',
    rail: 'rail.lamp_amber', glow: 'rail.lamp_amber', spark: 'spark.white_gold', trail: null, title: 'title.rookie', loaner: true });
  assert.deepEqual([M.carLook(mine, 'nib').loaner, M.carLook(mine, 'nope'), M.cosmeticOwned(mine, 'rail.cyan'), M.cosmeticOwned(mine, 'rail.gold')], [false, null, true, false]);
});

// ------------------------------------------------------------------------------------------------- mastery
test('car mastery: derived from the odometer, rewards per class, garage views, unpaid levels settle at the roll', () => {
  assert.deepEqual(M.masteryRewards('nib').map((r) => [r.level, r.km, r.coins, r.cosmetics.map((c) => c.id)]), [[1, 15, 100, []], [2, 40, 0, ['livery.works.nib']],
    [3, 90, 300, []], [4, 180, 600, []], [5, 320, 0, ['livery.master.nib', 'title.master.nib']]]);
  assert.deepEqual(M.masteryRewards('arclight').map((r) => r.coins), [300, 0, 900, 1800, 0]);
  assert.equal(M.masteryRewards('nope'), null);
  let s = dailySave(TODAY, leaguePassed(2));
  let over = M.masteryOverview(s);
  assert.deepEqual([over.cars.length, over.totalLevels, over.maxLevels, over.coinsEarned, over.coinsTotal], [10, 0, 50, 0, 17900]);
  // commits move the odometer; the core pays levels as they are crossed
  let out = play(s, run('L1E2', 'nib', { distanceM: 41000 }));
  assert.deepEqual(out.breakdown.carMastery.map((m) => [m.level, m.coins]), [[1, 100], [2, 0]]);
  let v = M.masteryView(out.save, 'nib');
  assert.deepEqual([v.level, v.levelName, v.paid, v.km, v.nextAtM, v.toNextM, v.fraction, v.next.coins, v.coinsEarned, v.levels.map((l) => l.paid)], [2, 'Works driver', 2, 41, 90000, 49000, 0.02, 300, 100, [true, true, false, false, false]]);
  assert.deepEqual([M.masteryView(out.save, 'glint').owned, M.masteryView(out.save, 'glint').level, M.masteryOverview(out.save).totalLevels, M.achievementValue(out.save, 'garage.masteryLevels')], [false, 0, 2, 2]);
  // an odometer that crossed levels without a commit (imported save) is paid at the next day roll, then achievements
  s = M.clone(out.save);
  s.garage.cars.skitter.odoM = 185000;
  s.garage.cars.nib.odoM = 320000;
  const rolled = M.rollDay(s, addDays(TODAY, 1));
  assert.deepEqual(rolled.breakdown.carMastery.map((m) => [m.carId, m.level, m.coins]), [['nib', 3, 300], ['nib', 4, 600], ['nib', 5, 0], ['skitter', 1, 150], ['skitter', 2, 0], ['skitter', 3, 450], ['skitter', 4, 900]]);
  assert.deepEqual([rolled.save.garage.cars.nib.masteryPaid, rolled.save.garage.cars.skitter.masteryPaid], [5, 4]);
  assert.ok(['livery.master.nib', 'title.master.nib', 'livery.works.skitter'].every((id) => rolled.save.cosmetics.owned.includes(id)));
  assert.deepEqual(rolled.breakdown.achievements.filter((a) => a.id === 'car_whisperer').map((a) => a.tier), [1], '5 + 4 levels');
  v = M.masteryView(rolled.save, 'nib');
  assert.deepEqual([v.complete, v.fraction, v.next, v.nextAtM, v.coinsEarned, v.coinsTotal], [true, 1, null, null, 1000, 1000]);
  assert.deepEqual(M.rollDay(rolled.save, addDays(TODAY, 2)).breakdown.carMastery, []);
});
