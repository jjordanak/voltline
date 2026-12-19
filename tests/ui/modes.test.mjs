// UI engineer B — the DOM-free helpers of the garage and the mode screens: what the screens say (prices, refusal
// reasons, unlock conditions, before → after numbers) is built by these functions, so it is tested here against the
// real src/meta. The screens themselves run in the browser: tools/preview/ui.html, __vl.modecheck() and
// __vl.maudit() (numbers in docs/status/ui-garage.md).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import { decode, validate } from '../../src/core/ghost/index.js';
import { copyText, readClipboard, shareText } from '../../src/ui/share.js';
import {
  STATS, TRACK_STATS, TRACK_ICONS, statDeltas, statIndex, refusalText, coinReason, rivalLabel, dayLabel, fmtLapMs, swatchStyle,
  colourOf, ghostStore, RX_KEEP, VENUE_NAMES,
} from '../../src/ui/screens/modeKit.js';
import { ICON_NAMES } from '../../src/ui/components/icons.js';
import { GARAGE_TABS, garageTab, stageView, takeShowroomDrag, showroomRect } from '../../src/ui/screens/garage.js';
import { upgradeRows, defaultTrack, TRACK_SHORT } from '../../src/ui/screens/garage/upgrades.js';
import { tuningSetups, stepText, TUNE_SLIDERS } from '../../src/ui/screens/garage/tuning.js';
import { boothItems, PAINT_SLOTS } from '../../src/ui/screens/garage/paint.js';
import { dealerWords } from '../../src/ui/screens/garage/dealer.js';
import { masteryRewardText } from '../../src/ui/screens/garage/mastery.js';
import { streakLine } from '../../src/ui/screens/missions.js';
import { dailyTargetText, dailyLengthText } from '../../src/ui/screens/daily.js';
import { rungLabel, rungFraction, standingsStrip } from '../../src/ui/screens/ranked.js';
import { describeLink, lapShareText, layoutIdOf, LINK_REASONS } from '../../src/ui/screens/ghosts.js';
import { taLockReason, ghostOptions } from '../../src/ui/screens/timeAttack.js';
import { handicapBadges, seriesLabel, setupSummary, READY_HOLD_MS } from '../../src/ui/screens/versus.js';
import { achAmount, filterAchievements, tierRewardText } from '../../src/ui/screens/achievements.js';
import { fmtPlayTime, completionParts, IMPORT_REASONS } from '../../src/ui/screens/profile.js';

const TODAY = '2026-12-11';
// Real laps by the REF bot (the same payloads tools/preview/ui.html uses): a personal best on T1 made "here", a
// friend's reply to it, and a friend's lap on T2.
const PB_T1 = { id: '1a641cdd', payload: 'AQABAW9J0PwASgAARL1FAFcBzSYACgVKb3NpZbQBgQENDAoLCQgJBggGBQYFAAB-AH8A_fdqdAACAQIAAQIAAQACAAABAAEAAHx-AgEB-u7h32ByA4V-g3kEgAGBf36DfoJ_fwIIBwcHBwYGBQYFBQQEBQMICgkJCAYIBgUGBAUEA39-_vXp3t_d4OFfdIR6Bf4Agn2Fe4J_CQsIDQoICggIBwcIBQcFBgUFBAUDBPvv4d_f4OFrdYR8hHsH_noKDg0NDQsMCgoKCQgJBwcIBgYFAgAQSVQQ9KKJCXo' };
const REPLY_T1 = { id: 'b7a3c040', payload: 'AQQBAW9J0PwASgAARHVEAFgByvoBCt0cZBoETWFyYbEBigEODAwKCQkJBwcGBgYEAwB-f39_9-twfwEBAQEBAQABAAEAAQAAAQD-e34DAgD56uDdZHz-ewZ-AQD_AX-BfwACfQEBAAMJCAgHBggFBwUFCAwLCwkICQcGBwUGBQQCAH5-f_305d3c3t3eZn57gnoH_AOAfoB9BgIMDAoMCQoJCQcICAYHBQcFBQQGAwT47d7e3uHbcXkF-3uIegYDDwoSDQwMCwoLCQkJCAcHBwcDAgAQJ1AQJ_Sc7QA' };
const FRIEND_T2 = { id: '84d39a8f', payload: 'AQABAovTJK4A27YBRCRTAFgByvoACgRNYXJh1gHIAQgHAwEBAAEBAAH78uHe3d3e3mZ6fg2E83yBeAYFBg39cgMODQwNCwsKCgqE9-lhdQiCfAYBCwsKCgkKB4Lx5GZ9_32FewYLCwoLCQgJCIX16t3f32F2fIb4AYR3CP0E_QT8eol8hXsGAxAPDg4ODAwK_O_hbnoD_QL9Av0DhAQNDhMXFBQREA8ODQwLCgkIBQIAAQEBAQEAAQACfwEBAAEAAX8CfwEA_PDj3dze3WF3_QGCfYF8h3qDewb9A4F9gH6FfIJ6BwIJERUTFBEQDw4MDQoJBAQBTX0Q4wMCzUUQOKMCAvY' };

function started() {
  let s = M.defaultSave({ today: TODAY, now: `${TODAY}T12:00:00.000Z`, seed: 7 });
  s = M.completeTutorial(s).save;
  return M.rollDay(s, TODAY).save;
}
const withCoins = (s, coins) => ({ ...s, wallet: { ...s.wallet, coins } });
/** League 1 done (41 stars): garage, gear tuning and ranked are open; magnet tuning and class B are not. */
const mid = (coins = 5000) => withCoins(M.debugGrant(started(), { stars: 41 }, TODAY), coins);
const all = () => M.debugGrant(started(), { stars: 162, unlockAll: true, coins: 500000 }, TODAY);

test('stats: indices, before → after rows and what each upgrade track moves', () => {
  const stock = M.effectiveStatsFor('nib', 0, M.NEUTRAL_TUNE);
  for (const d of STATS) assert.equal(statIndex(d, stock), 100, `stock Nib is the index: ${d.id}`);
  const motor = M.effectiveStatsFor('nib', [1, 0, 0, 0, 0, 0], M.NEUTRAL_TUNE);
  const rows = statDeltas(stock, motor);
  assert.equal(rows.length, 8);
  for (const r of rows) {
    const moved = TRACK_STATS.motor.includes(r.id);
    assert.equal(r.delta > 0, moved, `motor level 1 ${moved ? 'raises' : 'leaves'} ${r.id}`);
    assert.equal(r.after - r.before, r.delta);
    assert.ok(r.lo > 0 && r.hi <= 1 && r.lo <= r.hi);
  }
  assert.deepEqual(statDeltas(stock, motor, ['top']).map((r) => r.id), ['top']);
  // a loss reads as a negative delta, and the bar keeps the smaller value as its solid part
  const loss = statDeltas(motor, stock, ['accel'])[0];
  assert.ok(loss.delta < 0 && loss.lo < loss.hi);
  // every track has an icon that exists, a short name and at least one stat; no car leaves the bar scale
  for (const k of M.UPGRADE_TRACKS) {
    assert.ok(ICON_NAMES.includes(TRACK_ICONS[k]), `icon of ${k}`);
    assert.ok(TRACK_SHORT[k] && TRACK_STATS[k].length >= 1);
  }
  for (const carId of M.CAR_IDS) {
    const top = M.effectiveStatsFor(carId, M.MAX_LEVEL, { gear: M.TUNE_MAX, magnet: M.TUNE_MAX });
    const short = M.effectiveStatsFor(carId, M.MAX_LEVEL, { gear: M.TUNE_MIN, magnet: M.TUNE_MIN });
    for (const d of STATS) assert.ok(Math.max(d.of(top), d.of(short)) <= d.max + 1e-9, `${carId} ${d.id} ${Math.max(d.of(top), d.of(short))} fits the bar (max ${d.max})`);
  }
});

test('refusals: every reason src/meta can give is a sentence with the facts in it', () => {
  const s = withCoins(started(), 120);
  assert.equal(coinReason(s, 400), `You need ${(280).toLocaleString()} more coins: it costs ${(400).toLocaleString()} and you have ${(120).toLocaleString()}.`);
  assert.equal(refusalText(M, s, 'not_enough_coins', { price: 400 }), coinReason(s, 400));
  assert.match(refusalText(M, s, 'locked', { needsRival: 2 }), new RegExp(`^Beat ${M.RIVALS[1].name} \\(League 2 rival\\) first\\.$`));
  assert.match(refusalText(M, s, 'locked', { unlock: 'Beat Jun Okabe (rival 3)' }), /^Locked\. Beat Jun Okabe \(rival 3\)\.$/);
  assert.match(refusalText(M, s, 'locked', { feature: 'garage' }), /to unlock/);
  assert.match(refusalText(M, s, 'not_for_sale', { unlock: 'Streak track, cycle 2' }), /cannot be bought\. Streak track, cycle 2\./);
  const fallback = refusalText(M, s, 'no_such_reason');
  for (const reason of ['not_enough_coins', 'max_level', 'already_owned', 'not_owned', 'not_for_sale', 'locked', 'already_rerolled', 'already_done', 'no_alternative', 'stale', 'clock_back']) {
    const text = refusalText(M, s, reason, { price: 10 });
    assert.ok(text.length > 12 && text !== fallback && /[.!]$/.test(text), `${reason}: "${text}"`);
  }
  assert.match(fallback, /Nothing was changed/);
  assert.equal(rivalLabel(M, 1), `${M.RIVALS[0].name} (League 1 rival)`);
});

test('upgrades tab: level text, price, PR before → after, and the reason when a level cannot be bought', () => {
  let s = mid(5000);
  const rows = upgradeRows(M, s, 'nib');
  assert.deepEqual(rows.map((r) => r.track), M.UPGRADE_TRACKS);
  for (const r of rows) {
    assert.equal(r.reason, null, `${r.track} is affordable`);
    assert.equal(r.prGain, r.prAfter - r.pr);
    assert.ok(r.prGain >= 0 && r.price > 0 && r.statIds.length >= 1 && r.feel.length > 5);
    assert.match(r.levelText, /^Stock → .+ 1$/);
    // the stats the tab shows really change with the purchase
    assert.ok(statDeltas(r.stats, r.statsAfter, r.statIds).some((d) => d.delta > 0), `${r.track} moves one of its stats`);
  }
  assert.equal(defaultTrack(rows, null), rows.slice().sort((a, b) => a.price - b.price)[0].track, 'opens on the cheapest affordable track');
  assert.equal(defaultTrack(rows, 'cap'), 'cap');
  assert.equal(defaultTrack(rows, 'nonsense'), defaultTrack(rows, null));
  // not enough coins: the exact shortfall
  const poor = upgradeRows(M, withCoins(s, 3), 'nib');
  for (const r of poor) assert.equal(r.reason, `You need ${(r.price - 3).toLocaleString()} more coins: it costs ${r.price.toLocaleString()} and you have 3.`);
  assert.equal(defaultTrack(poor, null), poor[0].track, 'nothing affordable: the first track that is not maxed');
  // one track to the top
  s = withCoins(s, 500000);
  for (let i = 0; i < M.MAX_LEVEL; i++) s = M.buyUpgrade(s, 'nib', 'motor', { today: TODAY }).save;
  const top = upgradeRows(M, s, 'nib').find((r) => r.track === 'motor');
  assert.ok(top.maxed && top.prGain === 0 && /max$/.test(top.levelText) && /Top level/.test(top.reason));
  assert.match(upgradeRows(M, s, 'nib').find((r) => r.track === 'tires').levelText, /^Stock → /);
  s = M.buyUpgrade(s, 'nib', 'tires', { today: TODAY }).save;
  assert.match(upgradeRows(M, s, 'nib').find((r) => r.track === 'tires').levelText, /^Level 1 → .+ 2$/);
  // before the garage opens every row says what opens it
  for (const r of upgradeRows(M, started(), 'nib')) assert.ok(!r.locked || /to unlock/.test(r.reason));
});

test('tuning tab: the setups on offer, per-track setups and step words', () => {
  let s = mid();
  const base = tuningSetups(M, s, 'nib');
  assert.equal(base[0].slot, null);
  assert.equal(base[0].name, 'Default setup');
  const open = M.SLOTS.filter((x) => M.leagueUnlocked(s, x.league)).map((x) => x.slot);
  assert.deepEqual(base.slice(1).map((x) => x.slot), open, 'one entry per track of an open league');
  assert.ok(base.slice(1).every((x) => !x.own));
  s = M.setTuning(s, 'nib', open[1], { gear: 2 }).save;
  const tuned = tuningSetups(M, s, 'nib');
  assert.deepEqual(tuned.filter((x) => x.slot && x.own).map((x) => x.slot), [open[1]]);
  assert.equal(tuned.find((x) => x.slot === open[1]).tune.gear, 2);
  assert.equal(tuned.find((x) => x.slot === open[0]).tune.gear, 0);
  assert.deepEqual([stepText(0), stepText(3), stepText(-4)], ['0', '+3', '−4']);
  assert.deepEqual(TUNE_SLIDERS.map((x) => [x.key, x.feature, x.rival]), [['gear', 'tuning.gear', 1], ['magnet', 'tuning.magnet', 3]]);
  for (const sl of TUNE_SLIDERS) assert.deepEqual([sl.word(-1), sl.word(0), sl.word(2)].map((w) => w.length > 2), [true, true, true]);
  assert.ok(M.isUnlocked(s, 'tuning.gear') && !M.isUnlocked(s, 'tuning.magnet'), 'the mid save has gear open and magnet locked');
});

test('paint booth: six slots, each item with its state in that slot and the reason it cannot be had', () => {
  const s = mid(350);
  assert.deepEqual(PAINT_SLOTS.map((x) => x.slot), ['paint', 'paint2', 'finish', 'livery', 'rail', 'spark']);
  let seen = 0;
  for (const def of PAINT_SLOTS) {
    const booth = boothItems(M, s, 'nib', def.slot);
    assert.equal(booth.slot.slot, def.slot);
    assert.ok(booth.items.length >= 6, `${def.slot} has items`);
    assert.equal(booth.items.filter((x) => x.here === 'equipped').length, 1, `${def.slot}: exactly one fitted item`);
    assert.equal(booth.items.find((x) => x.here === 'equipped').id, booth.equipped);
    for (const it of booth.items) {
      seen++;
      assert.ok(['equipped', 'owned', 'for_sale', 'locked'].includes(it.here));
      if (it.here === 'for_sale') {
        assert.ok(it.price > 0);
        assert.equal(it.reason, it.affordable ? null : coinReason(s, it.price));
      }
      if (it.here === 'locked') assert.ok(it.reason && it.reason.length > 8 && !/undefined|null/.test(it.reason), `${it.id}: "${it.reason}"`);
      if (it.here === 'owned' || it.here === 'equipped') assert.equal(it.reason, null);
      // every item can be drawn as a swatch
      const sw = swatchStyle(it.id, { paint: 'paint.volt_yellow', paint2: 'paint.graphite' });
      assert.ok(typeof sw.background === 'string' && sw.background.length > 3, `${it.id} has a swatch`);
    }
  }
  assert.ok(seen > 100);
  // the same paint is "fitted" in one slot and merely owned in the other
  const p1 = boothItems(M, s, 'nib', 'paint');
  const p2 = boothItems(M, s, 'nib', 'paint2');
  assert.equal(p2.items.find((x) => x.id === p1.equipped).here, 'owned');
  assert.equal(boothItems(M, s, 'nib', 'nonsense').slot.slot, 'paint');
  assert.equal(colourOf('paint.no_such', '#123456'), '#123456');
});

test('dealership: owned, for sale, locked and prize cars each say what is needed', () => {
  const s = mid(2000);
  const rows = M.dealershipView(s);
  assert.equal(rows.length, 10);
  const by = Object.fromEntries(rows.map((r) => [r.carId, dealerWords(M, s, r)]));
  assert.deepEqual([by.nib.state, by.nib.reason, by.nib.canBuy], ['owned', null, false]);
  assert.deepEqual([by.thimble.state, by.thimble.reason, by.thimble.canBuy], ['for_sale', null, true]);
  assert.equal(by.ratchet.reason, coinReason(s, 2400), 'a car on sale that costs too much: the shortfall');
  assert.equal(by.ratchet.canBuy, false);
  for (const r of rows.filter((x) => x.state === 'locked')) {
    assert.match(by[r.carId].reason, new RegExp(`when you beat ${M.RIVALS[r.needsRival - 1].name} \\(League ${r.needsRival} rival\\)`), r.carId);
    assert.match(by[r.carId].line, /once on sale$/);
  }
  for (const r of rows.filter((x) => x.state === 'prize')) {
    assert.match(by[r.carId].reason, new RegExp(`cannot be bought\\. Beat ${M.RIVALS[r.needsRival - 1].name} \\(League ${r.needsRival} rival\\)`), r.carId);
    assert.equal(by[r.carId].canBuy, false);
  }
  assert.ok(rows.some((x) => x.state === 'locked') && rows.some((x) => x.state === 'prize'));
});

test('garage stage: which car and look it shows, previews, and silhouettes for locked cars', () => {
  const s = mid(9000);
  assert.deepEqual(GARAGE_TABS.map((t) => t.id), ['upgrades', 'tuning', 'paint', 'mastery', 'dealer']);
  assert.deepEqual([garageTab('dealership'), garageTab('paint'), garageTab(undefined), garageTab('x')], ['dealer', 'paint', 'upgrades', 'upgrades']);
  const plain = stageView(M, s, { tab: 'upgrades', upTrack: 'tires' });
  assert.deepEqual([plain.carId, plain.owned, plain.locked, plain.previewing, plain.focus], ['nib', true, false, false, 'tires']);
  assert.equal(plain.look.paint, M.carLook(s, 'nib').paint);
  // an unsaved booth choice is on the car and flagged
  const other = boothItems(M, s, 'nib', 'paint').items.find((x) => x.here !== 'equipped' && !x.hidden);
  const prev = stageView(M, s, { tab: 'paint', preview: { paint: other.id } });
  assert.deepEqual([prev.look.paint, prev.previewing, prev.focus], [other.id, true, 'paint']);
  assert.equal(stageView(M, s, { tab: 'paint', preview: { paint: plain.look.paint } }).previewing, false, 'previewing what is fitted is no preview');
  assert.equal(stageView(M, s, { tab: 'upgrades', preview: { paint: other.id } }).look.paint, plain.look.paint, 'a preview only exists in the booth');
  // dealership: a car on sale shows in its factory look, a locked or prize car as a silhouette
  const sale = stageView(M, s, { tab: 'dealer', dealerCar: 'thimble' });
  assert.deepEqual([sale.carId, sale.owned, sale.locked], ['thimble', false, false]);
  assert.equal(sale.look.paint, M.carDef('thimble').look.paint);
  for (const carId of ['arclight', 'filament']) {
    const v = stageView(M, s, { tab: 'dealer', dealerCar: carId });
    assert.deepEqual([v.carId, v.owned, v.locked, v.look.livery, v.look.finish], [carId, false, true, 'livery.solid', 'finish.matte'], carId);
  }
  assert.equal(stageView(M, s, { tab: 'tuning', dealerCar: 'arclight' }).carId, 'nib', 'the dealer car only shows on the dealer tab');
  assert.equal(stageView(M, s, { tab: 'dealer', dealerCar: 'no_such_car' }).carId, 'nib');
  // seams for the app
  assert.deepEqual(takeShowroomDrag(), { dx: 0, dy: 0, active: false });
  assert.equal(showroomRect(), null, 'no free area while the garage is closed');
});

test('mastery rewards and streak lines read as sentences', () => {
  const v = M.masteryView(mid(), 'nib');
  assert.equal(v.levels.length, 5);
  const texts = v.levels.map(masteryRewardText);
  assert.match(texts[0], /^\d[\d,.]* coins$/);
  assert.equal(texts[1], 'Nib Works livery');
  assert.match(texts[4], /Nib Master livery and title "Nib Master"/);
  assert.equal(masteryRewardText({ coins: 0, cosmetics: [] }), 'Nothing');
  for (const state of ['locked', 'new', 'ticked', 'due', 'shield', 'broken', 'clock_back']) {
    const line = streakLine({ state, current: 4, shieldsNeeded: 2 });
    assert.ok(line.text.length > 20 && ICON_NAMES.includes(line.icon), state);
  }
  assert.match(streakLine({ state: 'shield', shieldsNeeded: 1 }).text, /^A shield will cover yesterday/);
  assert.match(streakLine({ state: 'shield', shieldsNeeded: 2 }).text, /^2 shields will cover the days you missed/);
  assert.match(streakLine({ state: 'ticked', current: 4 }).text, /day 5\.$/);
});

test('daily card: targets and length in words, for every mode and while the survey runs', () => {
  const pos = { metric: 'position', pending: false, bronze: 4, silver: 2, gold: 1 };
  assert.equal(dailyTargetText(pos, pos.bronze, 1, 6), 'Finish in the top 4 of 6');
  assert.equal(dailyTargetText(pos, pos.silver, 2, 6), 'Finish in the top 2 of 6');
  assert.equal(dailyTargetText(pos, pos.gold, 3, 6), 'Win');
  assert.equal(dailyTargetText({ metric: 'lap', pending: false }, 25.36, 2, 1), 'Lap in 25.36 or less');
  assert.equal(dailyTargetText({ metric: 'lap', pending: true }, null, 2, 1), 'Surveying the track…');
  assert.equal(dailyTargetText({ metric: 'passes', pending: false }, 26, 1, 1), '26 passes');
  assert.equal(dailyTargetText({ metric: 'score', pending: false }, 13060, 3, 1), `Score ${(13060).toLocaleString()}`);
  assert.equal(dailyLengthText({ mode: 'RACE', laps: 5, seconds: null, pending: false }), '5 laps');
  assert.equal(dailyLengthText({ mode: 'TA', laps: 3, seconds: null, pending: false }), '3 timed laps');
  assert.equal(dailyLengthText({ mode: 'EDGE', laps: null, seconds: 75, pending: false }), '75 seconds');
  assert.equal(dailyLengthText({ mode: 'RACE', laps: null, seconds: null, pending: true }), 'Laps set by the survey');
  // against the real thing for a fortnight: every tier of every day has words
  for (let d = 1; d <= 14; d++) {
    const day = `2026-12-${String(d).padStart(2, '0')}`;
    const spec = M.dailySpec(day);
    const shape = M.dailyEventShape(spec, { lanes: 3, parLap: 24 });
    const tg = M.dailyTargets(spec, { parLap: 24, parTime: 120, edgeScore: 14000, rushCount: 30 }, { fieldSize: shape.fieldSize });
    for (const [i, k] of ['bronze', 'silver', 'gold'].entries()) assert.ok(dailyTargetText(tg, tg[k], i + 1, shape.fieldSize).length > 2, `${day} ${spec.mode} ${k}`);
    assert.ok(!/undefined|null/.test(dailyLengthText(shape)), `${day}: ${dailyLengthText(shape)}`);
    assert.ok(VENUE_NAMES[spec.conditions.venue], `venue name of ${spec.conditions.venue}`);
  }
  assert.equal(dayLabel('2026-12-11'), 'Friday 11 December');
  assert.equal(dayLabel('2026-12-11', { short: true }), 'Fri 11 Dec');
  assert.equal(dayLabel('garbage'), 'garbage');
});

test('ranked: rung names, progress inside a rung and the five-row strip', () => {
  assert.equal(rungLabel(2, 0), 'Surge III');
  assert.equal(rungLabel(4, 2), 'Storm I');
  assert.equal(rungLabel(5, null), 'Volt');
  for (const R of [600, 800, 999, 1000, 1099, 1100, 1284, 1549, 1622, 1699, 1700, 1900]) {
    const tier = M.tierOf(R, 0);
    const rung = M.rungOf(R, tier);
    const f = rungFraction(rung);
    assert.ok(f >= 0 && f <= 1, `rating ${R}: ${f}`);
    if (rung.next) assert.ok(Math.abs(f - (1 - rung.next.toGo / (rung.rung === 0 ? 400 : 50))) < 1e-9);
    else assert.equal(f, 1);
  }
  assert.equal(rungFraction(null), 1);
  const s = M.debugGrant(started(), { stars: 41 }, TODAY);
  const rows = M.standings(s, TODAY);
  assert.equal(rows.length, 25);
  const strip = standingsStrip(rows);
  assert.equal(strip.length, 5);
  assert.ok(strip.some((r) => r.isPlayer));
  assert.deepEqual(strip.map((r) => r.rank), strip.map((r) => r.rank).slice().sort((a, b) => a - b));
  const top = rows.map((r, i) => ({ ...r, isPlayer: i === 0 }));
  assert.deepEqual(standingsStrip(top).map((r) => r.rank), [1, 2, 3, 4, 5], 'the leader still gets five rows');
  const last = rows.map((r, i) => ({ ...r, isPlayer: i === 24 }));
  assert.deepEqual(standingsStrip(last).map((r) => r.rank), [21, 22, 23, 24, 25]);
  assert.deepEqual(standingsStrip(rows.map((r) => ({ ...r, isPlayer: false }))), []);
});

test('ghost links: what a link says about itself, replies, own laps and refusals', () => {
  const none = { created: [], beaten: [] };
  const friend = describeLink(M, decode(FRIEND_T2.payload), none);
  assert.equal(friend.id, FRIEND_T2.id);
  assert.deepEqual([friend.name, friend.slotKey, friend.carId, friend.classId, friend.own, friend.isReply, friend.beaten], ['Mara', 'T2', 'nib', 'C', false, false, false]);
  assert.equal(friend.title, 'Mara challenges you');
  assert.equal(friend.lapText, fmtLapMs(decode(FRIEND_T2.payload).ghost.lapMs));
  assert.match(friend.sub, /^Beat \d+\.\d{3} to win$/);
  assert.equal(lapShareText(friend), `Beat my lap! ${friend.trackName} · Nib · ${friend.lapText}`);
  assert.equal(layoutIdOf(decode(FRIEND_T2.payload).ghost), M.SLOTS.find((x) => x.slot === 'T2').trackId);
  // my own lap
  const mine = describeLink(M, decode(PB_T1.payload), { created: [PB_T1.id] });
  assert.deepEqual([mine.own, mine.title], [true, 'Your own lap']);
  // a reply to a link made here: "<name> beat your <time> with <time>", round 2
  const reply = describeLink(M, decode(REPLY_T1.payload), { created: [PB_T1.id], myLapMs: decode(PB_T1.payload).ghost.lapMs });
  assert.deepEqual([reply.isReply, reply.replyToOwn, reply.round], [true, true, 1]);
  assert.equal(reply.title, `Mara beat your ${fmtLapMs(decode(PB_T1.payload).ghost.lapMs)} with ${reply.lapText}`);
  assert.equal(reply.sub, 'Round 2: take it back');
  assert.equal(describeLink(M, decode(REPLY_T1.payload), { created: [PB_T1.id] }).title, `Mara beat your lap with ${reply.lapText}`);
  // the same reply on a device that never made the first link is a plain challenge
  assert.equal(describeLink(M, decode(REPLY_T1.payload), none).title, 'Mara challenges you');
  assert.equal(describeLink(M, decode(FRIEND_T2.payload), { created: [], beaten: [FRIEND_T2.id] }).beaten, true);
  assert.equal(describeLink(M, decode('not a link'), none), null);
  assert.equal(describeLink(M, null, none), null);
  // every way validate can refuse has words
  for (const bad of ['', 'hello', FRIEND_T2.payload.slice(0, 80), `${FRIEND_T2.payload.slice(0, 60)}A${FRIEND_T2.payload.slice(61)}`]) {
    const v = validate(bad, { created: [], dailyTrack: M.dailyTrack });
    assert.equal(v.playable, false);
    assert.ok(LINK_REASONS[v.reason], `reason "${v.reason}" has words`);
  }
  for (const k of ['bad_link', 'newer_version', 'corrupt', 'track_mismatch', 'empty']) assert.ok(LINK_REASONS[k].length > 20);
  assert.deepEqual([fmtLapMs(17853), fmtLapMs(64820), fmtLapMs(0)], ['17.853', '1:04.820', '0.000']);
});

test('ghost store: personal bests, the Daily lap and the ten most recently used received links', () => {
  const mem = M.memoryStorage({ 'voltline.save.a': '{}', 'voltline.ghost.T1.C': PB_T1.payload, 'voltline.ghost.T10R.S': 'x', 'voltline.ghost.daily': 'd' });
  const store = ghostStore({ storage: { getItem: (k) => mem.getItem(k), setItem: (k, v) => mem.setItem(k, v), removeItem: (k) => mem.removeItem(k), keys: () => mem.keys() } });
  assert.equal(store.pb('T1', 'C'), PB_T1.payload);
  assert.equal(store.pb('T2', 'C'), null);
  assert.equal(store.daily(), 'd');
  assert.deepEqual(store.pbs().map((x) => `${x.slotKey}:${x.classId}`), ['T1:C', 'T10R:S'], 'the Daily lap and received links are not personal bests');
  assert.deepEqual(store.rx(), []);
  const ids = Array.from({ length: 12 }, (_, i) => (0xabc000 + i).toString(16).padStart(8, '0'));
  for (const id of ids) assert.equal(store.rxPut(id, `payload-${id}`), true);
  assert.equal(RX_KEEP, 10);
  assert.deepEqual(store.rx().map((x) => x.id), ids.slice(2).reverse(), 'the ten most recent, newest first');
  assert.equal(store.rxGet(ids[0]), null, 'the oldest was dropped');
  store.rxTouch(ids[2]);
  assert.equal(store.rx()[0].id, ids[2], 'using a link moves it to the front');
  store.rxRemove(ids[2]);
  assert.equal(store.rx().length, 9);
  assert.equal(store.rxGet(ids[2]), null);
  // what the session stores after a personal best and on a TA Daily
  assert.equal(store.pbPut('T2R', 'B', 'lap'), true);
  assert.equal(store.pb('T2R', 'B'), 'lap');
  assert.equal(store.pbPut('../x', 'B', 'lap'), false, 'only track slot keys');
  assert.equal(store.pbPut('T2', 'Z', 'lap'), false);
  assert.equal(store.pbPut('T2', 'C', ''), false);
  assert.equal(store.dailyPut('today'), true);
  assert.equal(store.daily(), 'today');
  assert.equal(mem.getItem('voltline.save.a'), '{}', 'nothing outside voltline.ghost.* is touched');
  // blocked storage: reads give nothing, writes report false, nothing throws
  const blocked = ghostStore({ storage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); }, keys: () => [] } });
  assert.equal(blocked.pb('T1', 'C'), null);
  assert.equal(blocked.rxPut('00000001', 'x'), false);
  assert.deepEqual(blocked.rx(), []);
  blocked.rxRemove('00000001');
});

test('time attack: why a pair is locked, and the two ghost slots', () => {
  const s = mid();
  assert.equal(taLockReason(M, s, 'T1', 'C'), null);
  assert.equal(taLockReason(M, s, 'T99', 'C'), 'Unknown track.');
  const lockedSlot = M.SLOTS.find((x) => !M.leagueUnlocked(s, x.league));
  assert.match(taLockReason(M, s, lockedSlot.slot, 'C'), new RegExp(`^Opens with League ${lockedSlot.league}: beat ${M.RIVALS[lockedSlot.league - 2].name} \\(League ${lockedSlot.league - 1} rival\\)\\.$`));
  assert.match(taLockReason(M, s, 'T1', 'B'), new RegExp(`^Class B needs its licence: beat ${M.RIVALS[M.CLASSES.B.licenceRival - 1].name}`));
  const champ = all();
  for (const p of M.timeAttackView(champ)) assert.equal(taLockReason(M, champ, p.slotKey, p.classId), M.ownedCarsOfClass(champ, p.classId).length ? null : `You own no class ${p.classId} car yet. The dealership has them.`);
  // ghost slots (03 §4.4)
  const medals = { bronze: 19.85, silver: 18.93, gold: 17.52, volt: 16.42 };
  const fresh = ghostOptions({ record: null, hasPb: false, links: [], stored: null, medals });
  assert.deepEqual(fresh.choice, { a: 'none', b: 'next' });
  assert.equal(fresh.nextMedal, 1);
  assert.deepEqual(fresh.a.map((x) => [x.id, !!x.disabled]), [['none', false], ['pb', true]]);
  assert.deepEqual(fresh.b.map((x) => x.id), ['none', 'next', 'bronze', 'silver', 'gold', 'volt']);
  assert.deepEqual([fresh.b[1].sub, fresh.b[4].sub], ['Bronze', '17.52']);
  const withPb = ghostOptions({ record: { medal: 2, bestLap: 17.853 }, hasPb: true, links: [{ id: 'aa', name: 'Mara', lapMs: 17525 }], stored: null, medals });
  assert.deepEqual(withPb.choice, { a: 'pb', b: 'next' });
  assert.equal(withPb.nextMedal, 3);
  assert.deepEqual(withPb.a.map((x) => x.id), ['none', 'pb', 'rx:aa']);
  assert.equal(withPb.a[2].sub, '17.525');
  assert.deepEqual(ghostOptions({ record: { medal: 2 }, hasPb: true, links: [{ id: 'aa', name: 'Mara', lapMs: 1 }], stored: { a: 'rx:aa', b: 'volt' } }).choice, { a: 'rx:aa', b: 'volt' });
  assert.deepEqual(ghostOptions({ record: { medal: 4 }, hasPb: false, links: [], stored: { a: 'pb', b: 'x' } }).choice, { a: 'none', b: 'next' }, 'a stored choice that no longer exists falls back');
  assert.equal(ghostOptions({ record: { medal: 4 }, hasPb: true, links: [] }).nextMedal, 4);
});

test('versus: handicap badges, series names and the start line', () => {
  assert.deepEqual(handicapBadges({ power: -10, delay: 2, gripAssist: true }), ['Power −10%', 'Start +2 s', 'Grip assist']);
  assert.deepEqual(handicapBadges({ power: 0, delay: 0, gripAssist: false }), []);
  assert.deepEqual(handicapBadges(undefined), []);
  assert.deepEqual([seriesLabel(1), seriesLabel(3), seriesLabel(7)], ['Single race', 'Best of 3', 'Best of 7']);
  const s = mid();
  const setup = M.normaliseVersusSetup(s, M.versusDefaults());
  const laps = M.versusAutoLaps(setup.slotKey, setup.classId, setup.level);
  assert.equal(setupSummary(M, setup), `Best of 3 · ${laps} laps`);
  assert.equal(setupSummary(M, { ...setup, laps: 5, series: 1, fillers: 2 }), 'Single race · 5 laps · 2 AI');
  assert.equal(READY_HOLD_MS, 800);
});

test('awards and profile: amounts, filters, tier rewards, play time and the completion parts', () => {
  assert.equal(achAmount(1240.9, 's'), `${(1240).toLocaleString()} s`);
  assert.equal(achAmount(52.37, 'km'), '52.3 km');
  assert.equal(achAmount(1894.6, 'km'), `${(1894).toLocaleString()} km`);
  assert.equal(achAmount(37.9, 'count'), '37');
  assert.equal(tierRewardText({ coins: 800, rewards: [{ kind: 'title', name: 'Rival Slayer' }] }), '800 coins + title "Rival Slayer"');
  assert.equal(tierRewardText({ coins: 2000, rewards: [{ kind: 'paint', name: 'Volt Chrome' }] }), `${(2000).toLocaleString()} coins + Volt Chrome paint`);
  assert.equal(tierRewardText({ coins: 300, rewards: [{ kind: 'rail', name: 'Gold' }] }), '300 coins + Gold rail glow');
  const view = M.achievementsView(all());
  assert.equal(view.list.length, 45);
  assert.equal(filterAchievements(view.list, 'all').length, 45);
  const close = filterAchievements(view.list, 'close');
  assert.ok(close.length <= 12 && close.every((a) => !a.complete && !a.hidden));
  assert.deepEqual(close.map((a) => a.fraction), close.map((a) => a.fraction).slice().sort((a, b) => b - a), 'nearest first');
  assert.ok(filterAchievements(view.list, 'done').every((a) => a.complete));
  // every tier of every award has a goal and a reward in words
  for (const a of view.list) for (const t of a.tiers) assert.ok(a.hidden || (t.goal.length > 3 && tierRewardText(t).length > 5), `${a.name} ${t.numeral}`);
  assert.deepEqual([fmtPlayTime(0), fmtPlayTime(2820), fmtPlayTime(11520), fmtPlayTime(51200)], ['0 min', '47 min', '3 h 12 min', '14 h 13 min']);
  for (const s of [started(), mid(), all()]) {
    const cp = completionParts(M, s);
    const cmp = M.completion(s);
    assert.equal(cp.parts.reduce((n, p) => n + p.max, 0), cmp.total, 'the five totals add up to the whole');
    assert.equal(cp.parts.reduce((n, p) => n + p.value, 0), cmp.done);
    assert.ok(cp.parts.every((p) => p.value >= 0 && p.value <= p.max && p.label && p.short));
    assert.equal(cp.pct, cmp.pct);
  }
  // every reason the store can give when an import is refused has words
  const store = M.createStore(M.memoryStorage(), { today: () => TODAY, now: () => `${TODAY}T12:00:00.000Z` });
  for (const text of ['', 'hello', 'VL1.garbage', `${M.exportSave(started()).slice(0, 60)}`]) {
    const p = store.importPreview(text);
    assert.equal(p.ok, false);
    assert.ok(IMPORT_REASONS[p.reason], `import reason "${p.reason}" has words`);
  }
  assert.equal(store.importPreview(M.exportSave(mid(777))).summary.coins, 777);
});

test('share: Web Share first, then the clipboard, then "copy it by hand"', async () => {
  const calls = [];
  const clip = (ok) => ({ writeText: async (t) => { calls.push(['write', t]); if (!ok) throw new Error('denied'); }, readText: async () => { if (!ok) throw new Error('denied'); return 'pasted'; } });
  const doc = (ok) => ({
    body: { appendChild(n) { calls.push(['append']); n.parentNode = this; }, removeChild(n) { calls.push(['remove']); n.parentNode = null; } },
    createElement: () => ({ style: {}, setAttribute() {}, select() {}, setSelectionRange() {}, parentNode: null }),
    execCommand: (cmd) => { calls.push(['exec', cmd]); return ok; },
  });
  // the share sheet
  let shared = null;
  let out = await shareText({ title: 'T', text: 'Beat my lap!', url: 'https://x/#g=abc' }, { navigator: { share: async (d) => { shared = d; }, clipboard: clip(true) }, document: null });
  assert.deepEqual(out, { ok: true, via: 'share', text: 'Beat my lap!\nhttps://x/#g=abc' });
  assert.deepEqual(shared, { text: 'Beat my lap!', title: 'T', url: 'https://x/#g=abc' });
  // the player closes the sheet: nothing is copied behind their back
  calls.length = 0;
  out = await shareText({ text: 'a' }, { navigator: { share: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; }, clipboard: clip(true) }, document: null });
  assert.deepEqual([out.ok, out.via], [false, 'cancelled']);
  assert.equal(calls.length, 0);
  // sharing not allowed → clipboard
  out = await shareText({ text: 'a', url: 'u' }, { navigator: { share: async () => { const e = new Error('x'); e.name = 'NotAllowedError'; throw e; }, clipboard: clip(true) }, document: null });
  assert.deepEqual([out.ok, out.via, out.text], [true, 'clipboard', 'a\nu']);
  assert.deepEqual(calls.pop(), ['write', 'a\nu']);
  // canShare says no → clipboard; preferCopy skips the sheet
  out = await shareText({ text: 'a' }, { navigator: { share: async () => { throw new Error('must not be called'); }, canShare: () => false, clipboard: clip(true) }, document: null });
  assert.equal(out.via, 'clipboard');
  out = await shareText({ text: 'a' }, { navigator: { share: async () => { throw new Error('must not be called'); }, clipboard: clip(true) }, document: null, preferCopy: true });
  assert.equal(out.via, 'clipboard');
  // no async clipboard → the hidden textarea, which is removed again
  calls.length = 0;
  out = await shareText({ text: 'a' }, { navigator: { clipboard: clip(false) }, document: doc(true) });
  assert.deepEqual([out.ok, out.via], [true, 'clipboard']);
  assert.deepEqual(calls.map((c) => c[0]), ['write', 'append', 'exec', 'remove']);
  // nothing works → the caller shows the text
  out = await shareText({ text: 'a', url: 'u' }, { navigator: {}, document: doc(false) });
  assert.deepEqual(out, { ok: false, via: 'manual', text: 'a\nu' });
  out = await shareText({ text: 'a' }, { navigator: null, document: null });
  assert.equal(out.via, 'manual');
  assert.equal(await copyText('x', { navigator: null, document: null }), false);
  assert.equal(await copyText('x', { navigator: { clipboard: clip(true) }, document: null }), true);
  assert.equal(await readClipboard({ navigator: { clipboard: clip(true) } }), 'pasted');
  assert.equal(await readClipboard({ navigator: { clipboard: clip(false) } }), null);
  assert.equal(await readClipboard({ navigator: {} }), null);
});
