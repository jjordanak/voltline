// UI shell — the parts that run without a DOM: formatting, labels, the career / hub / results view helpers and
// the track outline. The screens themselves are exercised in the browser by tools/preview/ui.html
// (__vl.selfcheck() and __vl.audit(); numbers in docs/status/ui-shell.md).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import * as fmt from '../../src/ui/components/format.js';
import * as labels from '../../src/ui/components/labels.js';
import { ICON_NAMES, MODE_ICONS } from '../../src/ui/components/icons.js';
import { logoGeometry } from '../../src/ui/components/logo.js';
import { trackOutline } from '../../src/ui/components/trackMap.js';
import { nextCareerEvent, eventAfter, leagueNextLine, trackLabel, venueAccent } from '../../src/ui/screens/career.js';
import { hubGoals, missionAmount } from '../../src/ui/screens/home.js';
import { highlightsOf, nextTargetText, unlockCards } from '../../src/ui/screens/results.js';
import { PROMPTS } from '../../src/ui/screens/tutorial.js';
import { DEFAULT_SETTINGS, SETTINGS_KEY } from '../../src/ui/ui.js';

const TODAY = '2026-12-11';
const fakeUi = { meta: M, today: () => TODAY, go() {}, openSheet() {} };

function result(cfg, over = {}) {
  const laps = cfg.laps || 3;
  const lap = cfg.ref.parLap * 0.985;
  return {
    resultId: `r_test_${cfg.id}_${Math.random().toString(36).slice(2)}`, context: `career:${cfg.id}`, mode: cfg.mode,
    trackSlot: cfg.trackSlot, classId: cfg.classId, carId: 'nib', finished: true, fieldSize: cfg.fieldSize,
    gridPos: cfg.gridPos, position: 1, positionAtLapEnd: Array.from({ length: laps }, () => 1),
    totalTime: lap * laps, lapTimes: Array.from({ length: laps }, () => lap), bestLap: lap, marginToNext: 1.34,
    fastestLapOfRace: true, deslots: 0, nearSaves: 0, maxDeslotSpeedFrac: 0, edgeTime: lap * laps * 0.2,
    longestEdgeChain: 3, edgeScore: 0, overtakes: 6, boostOvertakes: 1, draftOvertakes: 1, timesPassed: 0,
    boostsFired: 4, draftTime: 5, laneChanges: 4, laneTime: [10, 20, 10], hitsGiven: 0, hitsTaken: 0,
    cleanLaps: laps, ledLaps: laps, medal: 0, lapsUnder: { bronze: 0, silver: 0, gold: 0 }, distanceM: 2000, ...over,
  };
}

function started() {
  let s = M.defaultSave({ today: TODAY, now: `${TODAY}T12:00:00.000Z`, seed: 7 });
  s = M.completeTutorial(s).save;
  return M.rollDay(s, TODAY).save;
}

test('format: every number shape the UI shows', () => {
  assert.equal(fmt.fmtInt(1270), (1270).toLocaleString());
  assert.equal(fmt.fmtInt(-5), '−5');
  assert.equal(fmt.fmtSigned(15), '+15');
  assert.equal(fmt.fmtSigned(-14), '−14');
  assert.equal(fmt.fmtTime(18.7), '18.70');
  assert.equal(fmt.fmtTime(64.824), '1:04.82');
  assert.equal(fmt.fmtTime(59.999), '1:00.00');
  assert.equal(fmt.fmtTime(0), '—');
  assert.equal(fmt.fmtTime(NaN), '—');
  assert.equal(fmt.fmtGap(1.3), '+1.30');
  assert.equal(fmt.fmtDistance(870).replace(/\s/g, ' '), '870 m');
  assert.equal(fmt.fmtDistance(4710).endsWith('km'), true);
  assert.equal(fmt.fmtPct(0.75), '75%');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(fmt.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd']);
  assert.equal(fmt.fmtLength({ mode: 'RACE', laps: 5, durationS: null }), '5 laps');
  assert.equal(fmt.fmtLength({ mode: 'TA', laps: 1, durationS: null }), '1 timed lap');
  assert.equal(fmt.fmtLength({ mode: 'EDGE', laps: null, durationS: 60 }).replace(/\s/g, ' '), '60 s');
  for (const mode of ['RACE', 'ELIM', 'DUEL', 'TA', 'EDGE', 'RUSH']) {
    assert.ok(fmt.MODE_NAMES[mode] && fmt.MODE_TAGS[mode] && ICON_NAMES.includes(MODE_ICONS[mode]), mode);
  }
});

test('icons: the 22 required by 04 §2.3 exist', () => {
  const required = ['play', 'pause', 'back', 'close', 'gear', 'coin', 'star', 'star-empty', 'lock', 'bolt', 'lane-left',
    'lane-right', 'flag', 'stopwatch', 'trophy', 'wrench', 'palette', 'sliders', 'calendar', 'flame', 'shield', 'share'];
  for (const n of required) assert.ok(ICON_NAMES.includes(n), n);
});

test('logo: geometry follows 04 §2.4 (8 glyphs, 6.06 wide before shear, line to 6.5)', () => {
  const g = logoGeometry();
  assert.equal(g.glyphs.map((x) => x.ch).join(''), 'VOLTLINE');
  const lastE = g.glyphs[7].lines[0];
  const maxX = Math.max(...lastE.map(([x, y]) => x - 0.21 * y));
  assert.ok(Math.abs(maxX - 6.06) < 1e-9, `word width ${maxX}`);
  assert.ok(Math.abs(g.dot[0] - (6.5 + 0.21 * -0.32)) < 1e-9);
});

test('track outline: every career slot draws, reverse variants included', () => {
  const keys = new Set(M.EVENTS.map((e) => e.slotKey));
  assert.ok(keys.size >= 17);
  for (const key of keys) {
    const o = trackOutline(M.slotTrack(key));
    assert.ok(o, key);
    assert.ok(o.d.startsWith('M') && o.d.endsWith('Z') && o.d.length > 200, `${key} path`);
    assert.ok(Math.max(o.w, o.h) <= 100.001 && Math.min(o.w, o.h) > 10, `${key} box ${o.w}x${o.h}`);
    assert.ok(o.corners.length >= 3 && o.corners.every((c) => c.severity >= 1 && c.severity <= 5 && c.d.startsWith('M')), `${key} corners`);
    assert.ok(Math.abs(Math.hypot(o.start.tx, o.start.ty) - 1) < 1e-6, `${key} start direction`);
    assert.ok(!/NaN|Infinity/.test(o.d + o.corners.map((c) => c.d).join('')), `${key} numbers`);
  }
  assert.equal(trackOutline({ id: 'no_such_track' }), null);
  assert.equal(trackOutline(null), null);
  assert.notEqual(trackOutline(M.slotTrack('T2')).d, trackOutline(M.slotTrack('T2R')).d, 'a reverse variant is its own outline');
  assert.equal(trackOutline(M.slotTrack('T2')), trackOutline(M.slotTrack('T2')), 'cached');
});

test('labels: every unlock id and notification the meta can produce has words', () => {
  const s = M.debugGrant(started(), { unlockAll: true }, TODAY);
  for (const id of M.unlockIds(s)) {
    const u = labels.describeUnlock(id, M);
    assert.ok(u.title && u.title !== id && ICON_NAMES.includes(u.icon), id);
  }
  for (const f of Object.keys(M.UNLOCK_SCHEDULE)) {
    assert.ok(labels.FEATURE_NAMES[f], `name for ${f}`);
    assert.ok(labels.FEATURE_BLURBS[f], `blurb for ${f}`);
    assert.ok(labels.featureLockText(f, M).length > 5, `lock text for ${f}`);
  }
  const notes = [
    { type: 'star', eventId: 'L1E1', star: 2, coins: 60 }, { type: 'rival', rival: 1, id: 'pip', coins: 500 },
    { type: 'car', carId: 'skitter' }, { type: 'cosmetic', id: 'rail.lamp_amber' }, { type: 'leagueMastery', league: 1, coins: 800 },
    { type: 'medal', key: 'T2:C', tier: 2, name: 'silver', coins: 60 }, { type: 'promotion', tier: 2, coins: 800 },
    { type: 'mastery', carId: 'nib', level: 1, coins: 100 }, { type: 'unlock', id: 'feature:ranked' }, { type: 'tutorial', coins: 150 },
    { type: 'achievement', name: 'Overtaker', numeral: 'I', goal: 'Overtake 25 cars', coins: 100 }, { type: 'mission', text: 'Finish 3 events', coins: 80 },
    { type: 'missionBonus', coins: 120 }, { type: 'missionsDrawn' }, { type: 'streak', current: 3, coins: 50 },
    { type: 'dailyTier', tier: 1, name: 'Bronze', coins: 100 }, { type: 'season', peakTier: 2, coins: 800 },
  ];
  for (const n of notes) {
    const t = labels.describeNote(n, M);
    assert.ok(t && t.title && ICON_NAMES.includes(t.icon) && typeof t.coins === 'number', n.type);
  }
  assert.equal(labels.describeNote({ type: 'unlock', id: 'event:L1E3' }, M), null, 'no toast per event');
  assert.equal(labels.describeNote({ type: 'nonsense' }, M), null);
  assert.equal(labels.medalKeyName('T10R:A', M), 'Glacier Helix (reverse) · class A');
  assert.deepEqual(labels.TIER_NAMES, ['Spark', 'Current', 'Surge', 'Arc', 'Storm', 'Volt']);
  for (const r of M.RIVALS) assert.equal(labels.RIVAL_LINES[r.id].length, 2, r.id);
  assert.match(labels.lockReason({ type: 'gate', stars: 9, passes: 5 }, M), /9 more stars and pass 5 more events/);
  assert.match(labels.lockReason({ type: 'rival', rival: 2 }, M), /Roxy Halide/);
});

test('career helpers: next event, event after, league line, track label', () => {
  const fresh = M.defaultSave({ today: TODAY, now: `${TODAY}T12:00:00.000Z`, seed: 7 });
  assert.equal(nextCareerEvent(M, fresh), null);
  let s = started();
  assert.equal(nextCareerEvent(M, s).id, 'L1E1');
  const out = M.commitResult(s, result(M.eventConfig('L1E1')), { today: TODAY });
  assert.equal(out.ok, true);
  s = out.save;
  assert.equal(nextCareerEvent(M, s).id, 'L1E2');
  assert.equal(eventAfter(M, s, 'L1E1').id, 'L1E2');
  assert.equal(eventAfter(M, s, 'L1E2').id, 'L1E3', 'the event after the one just raced, not the same one again');
  const v = M.careerView(s);
  assert.match(leagueNextLine(v.leagues[0], M).text, /Duel with Pip Tamsin: \d+ more stars? and \d more events? passed/);
  assert.equal(leagueNextLine(v.leagues[1], M).tone, 'lock');
  const champ = M.debugGrant(s, { stars: 162, unlockAll: true }, TODAY);
  assert.equal(nextCareerEvent(M, champ), null);
  assert.equal(leagueNextLine(M.careerView(champ).leagues[5], M).tone, 'done');
  assert.equal(trackLabel(M, 'T6R'), 'Skyline Sweep · reverse');
  assert.equal(trackLabel(M, 'T1'), 'Lamp Loop');
  assert.equal(venueAccent(2), 'var(--vl-venue-arcade)');
});

test('hub goals: at most three, each with progress in 0..1 (02 §12 hooks)', () => {
  const fresh = M.defaultSave({ today: TODAY, now: `${TODAY}T12:00:00.000Z`, seed: 7 });
  assert.deepEqual(hubGoals(fakeUi, fresh), []);
  let s = started();
  s = M.commitResult(s, result(M.eventConfig('L1E1')), { today: TODAY }).save;
  const goals = hubGoals(fakeUi, s);
  assert.ok(goals.length >= 2 && goals.length <= 3);
  assert.match(goals[0].title, /^Rival: Pip Tamsin$/);
  assert.match(goals[0].sub, /stars?, \d pass(es)? to go$/);
  assert.match(goals[1].title, /^Thimble · 1,500 coins$/);
  for (const g of goals) assert.ok(g.value >= 0 && g.value <= 1 && g.title && g.sub && typeof g.onClick === 'function');
  assert.equal(missionAmount(62, 's'), '62 s');
  assert.equal(missionAmount(4.7, 'km'), '4.7 km');
});

test('results: highlights in 03 §8.7 priority order, capped at three', () => {
  const cfg = M.eventConfig('L1E2');
  const r = result(cfg, { gridPos: 6, marginToNext: 0.043, positionAtLapEnd: [6, 4, 2, 1, 1] });
  const hl = highlightsOf(r, [], null);
  assert.deepEqual(hl.map((x) => x.title), ['Photo finish', 'Fastest lap', 'Clean race']);
  assert.equal(hl[0].sub, '0.043 s');
  const r2 = result(cfg, { gridPos: 6, position: 3, marginToNext: -4.2, fastestLapOfRace: false, deslots: 2, overtakes: 2, edgeTime: 1, positionAtLapEnd: [6, 5, 4, 3, 3] });
  assert.deepEqual(highlightsOf(r2, [], null).map((x) => x.title), ['Hard charger', 'Comeback']);
  const solo = result(M.eventConfig('L1E5'), { edgeScore: 5000, fastestLapOfRace: false, overtakes: 0 });
  assert.deepEqual(highlightsOf(solo, [], { bonuses: [{ id: 'personal_best', pct: 10 }] }).map((x) => x.title), ['Clean run', 'Edge rider', 'Personal best']);
  assert.deepEqual(highlightsOf(null, [], null), []);
});

test('results: next target text and unlock cards', () => {
  const m = { bronze: 30, silver: 28, gold: 26, volt: 25 };
  assert.equal(nextTargetText('TA', 2, 27.14, m), 'Gold at 26.00 · 1.14 to find');
  assert.equal(nextTargetText('TA', 4, 24.9, m), 'Top tier reached');
  assert.equal(nextTargetText('EDGE', 0, 3200, { bronze: 4000, silver: 5000, gold: 6000 }), `Bronze at ${fmt.fmtInt(4000)} · 800 short`);
  assert.equal(nextTargetText('RUSH', 3, 12, { bronze: 6, silver: 8, gold: 10 }), 'Top tier reached');
  assert.equal(nextTargetText('TA', 1, 29, null), '');

  // the shakedown: one "Career" card, not a second one for league 1
  const fresh = M.defaultSave({ today: TODAY, now: `${TODAY}T12:00:00.000Z`, seed: 7 });
  const tut = M.completeTutorial(fresh);
  const tc = unlockCards(fakeUi, { kind: 'tutorial', notifications: tut.notifications });
  assert.deepEqual(tc.map((c) => c.title), ['Career', '2 events open']);

  // first win: Garage and Versus unlock, one new event
  let s = M.rollDay(tut.save, TODAY).save;
  const commit = M.commitResult(s, result(M.eventConfig('L1E1')), { today: TODAY });
  const cards = unlockCards(fakeUi, { kind: 'career', commit });
  assert.ok(cards.some((c) => c.title === 'Garage') && cards.some((c) => c.title === 'Versus'));
  assert.ok(cards.every((c) => c.icon && ICON_NAMES.includes(c.icon) && c.cap && c.accent));
  s = commit.save;

  // beating rival 2 hands over a prize car, a league, a licence, a dealer car and a cosmetic
  s = M.debugGrant(s, { stars: 45 }, TODAY);   // league 1 complete, six league 2 events: the L2B gate is open
  assert.equal(M.eventStatus(s, 'L2B').state, 'open');
  const duel = M.commitResult(s, result(M.eventConfig('L2B'), { carId: 'nib' }), { today: TODAY });
  assert.equal(duel.ok, true, duel.reason);
  const dc = unlockCards(fakeUi, { kind: 'career', commit: duel });
  assert.ok(dc.length <= 8);
  assert.ok(dc.some((c) => c.cap === 'Prize car' && c.title === 'Skitter'), 'prize car card');
  assert.ok(dc.some((c) => c.cap === 'League open' && c.title === 'Rooftop League'), 'league card');
  assert.ok(dc.some((c) => c.title === 'Class B licence'), 'licence card');
  assert.ok(dc.some((c) => c.cap === 'New cosmetic'), 'cosmetic card');
});

test('tutorial prompts and settings defaults are complete', () => {
  for (const id of ['hold', 'corner', 'lane', 'boost', 'deslot', 'draft', 'edge', 'elimination', 'tuning']) {
    assert.ok(PROMPTS[id] && PROMPTS[id].title && PROMPTS[id].text, id);
  }
  assert.equal(PROMPTS.deslot.text, 'Too fast for too long. Sparks are fine. The red bar is not.');
  assert.ok(SETTINGS_KEY.startsWith('voltline.'));
  for (const k of ['master', 'music', 'sfx', 'quality', 'reduceMotion', 'reduceFlash', 'highContrast', 'touchButtons', 'leftHanded', 'haptics', 'showFps']) {
    assert.ok(k in DEFAULT_SETTINGS, k);
  }
});
