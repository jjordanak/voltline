// Review r1, ui area: regression tests for the findings that can be checked without a browser
// (R1-UI-01 Back guard, -02/-03 stingers and sound options, -04 chip tags, -05 settings, -06 divider pause,
// -07 rolled rewards, -10 mode rules, -11 lock text, -16 renamed payload, -17 haptics, -19 tap guard,
// -20 gap words and highlights, -21 lone-car HUD, -08 tier marks).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import * as core from '../../src/core/index.js';
import * as G from '../../src/core/ghost/index.js';
import { createBackGuard, createTapGuard, BACK_KEY, FRESH_MS } from '../../src/ui/nav.js';
import { describeNote, lockReason, modeRule, MODE_RULES, BREAKDOWN_LABELS } from '../../src/ui/components/labels.js';
import { TIER_MARKS } from '../../src/ui/components/widgets.js';
import {
  rewardStingers, rewardLines, rewardTotal, unlockCards, gapWords, highlightsOf, droveAtAll, MAX_STINGERS,
} from '../../src/ui/screens/results.js';
import { renamedPayload } from '../../src/ui/screens/ghosts.js';
import { SENSITIVITIES } from '../../src/ui/screens/settings.js';
import { DEFAULT_SETTINGS } from '../../src/ui/ui.js';
import { chipTag } from '../../src/ui/hud/format.js';
import { layoutFor, playerAtSeam, createInput, HAPTIC_PATTERNS } from '../../src/ui/input.js';
import { createHud } from '../../src/ui/hud/hud.js';
import { createFakeDom } from './fake-dom.mjs';

const ui = { meta: M };

// ---- R1-UI-01: system Back -----------------------------------------------------------------------------------

function fakeWindow(initialState = null) {
  const listeners = {};
  const entries = [{ state: initialState, href: 'https://x.test/voltline/' }];
  let at = 0;
  const win = {
    pushes: 0,
    location: { get href() { return entries[at].href; } },
    history: {
      get state() { return entries[at].state; },
      pushState(state) { entries.length = at + 1; entries.push({ state, href: entries[at].href }); at++; win.pushes++; },
    },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
    fire(type, ev = {}) { for (const fn of (listeners[type] || []).slice()) fn({ type, ...ev }); },
    // the browser's Back: step down one entry, or leave the page when there is none
    back() {
      if (at === 0) { win.left = true; return; }
      at--;
      win.fire('popstate', { state: entries[at].state });
    },
    hashTo(hash) { entries.length = at + 1; entries.push({ state: null, href: `https://x.test/voltline/#${hash}` }); at++; win.fire('popstate', { state: null }); },
    count: (type) => (listeners[type] || []).length,
    get depth() { return entries.length; },
  };
  return win;
}

test('R1-UI-01: Back never leaves the app; it is armed by a tap and re-armed after every Back', () => {
  const win = fakeWindow();
  let backs = 0;
  const g = createBackGuard({ win, onBack: () => { backs++; } });
  assert.equal(win.pushes, 0, 'nothing is pushed at boot (Chrome skips entries added without a user activation)');
  assert.equal(g.armed, false);
  win.fire('pointerup');
  win.fire('click');
  assert.equal(win.pushes, 1, 'one guard entry from the first activation, not one per tap');
  assert.equal(win.history.state[BACK_KEY], 1);
  for (let i = 1; i <= 5; i++) {
    win.back();
    assert.equal(backs, i, `Back ${i} reaches the router`);
    assert.equal(win.left, undefined, `Back ${i} did not leave the page`);
    assert.equal(g.armed, true, 'the guard is pushed again at once');
  }
  assert.equal(win.depth, 2, 'history stays two entries deep');
  // a typed #fragment sits above the guard: not a Back, and Back from it lands on the guard silently
  win.hashTo('g=abc');
  assert.equal(backs, 5);
  win.back();
  assert.equal(backs, 5, 'coming back onto the guard is not a Back');
  win.back();
  assert.equal(backs, 6);
  g.destroy();
  assert.equal(win.count('popstate'), 0, 'listeners are removed');
  assert.equal(win.count('pointerup'), 0);
});

test('R1-UI-01: after a reload on the guard entry the guard is already in place', () => {
  const win = fakeWindow({ [BACK_KEY]: 1 });
  let backs = 0;
  const g = createBackGuard({ win, onBack: () => { backs++; } });
  assert.equal(g.armed, true);
  win.fire('click');
  assert.equal(win.pushes, 0, 'no second guard');
  g.destroy();
  assert.doesNotThrow(() => createBackGuard({ win: {}, onBack() {} }).arm(), 'no history API: a no-op');
  assert.equal(backs, 0);
});

// ---- R1-UI-19: a burst of taps does not fall through ---------------------------------------------------------

test('R1-UI-19: trusted clicks right after a mount are swallowed, a burst extends the window, el.click() passes', () => {
  let t = 0;
  const handlers = [];
  const root = { addEventListener: (type, fn, capture) => { if (type === 'click' && capture) handlers.push(fn); }, removeEventListener() { handlers.length = 0; } };
  const g = createTapGuard(root, { now: () => t });
  const click = (isTrusted) => {
    const ev = { isTrusted, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    for (const fn of handlers) fn(ev);
    return ev;
  };
  assert.equal(click(true).stopped, false, 'no mount yet: clicks pass');
  g.mark();
  t = 100;
  assert.equal(click(true).stopped, true, '100 ms after the mount: swallowed');
  assert.equal(click(false).stopped, false, 'programmatic clicks (tests, harness) are never blocked');
  t = 300;
  assert.equal(click(true).stopped, true, 'the burst kept the window open (200 ms after the last swallowed tap)');
  t = 300 + FRESH_MS + 1;
  assert.equal(click(true).stopped, false, 'a deliberate tap after a pause works');
  // a stalled page: taps made during a long frame are handed over seconds later, one at a time
  const stamped = (ts) => {
    const ev = { isTrusted: true, timeStamp: ts, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {} };
    for (const fn of handlers) fn(ev);
    return ev.stopped;
  };
  t = 10000;
  g.mark();
  t = 14000;
  assert.equal(stamped(10050), true, 'made 50 ms after the mount, handled 4 s later: swallowed by its timestamp');
  t = 14040;
  assert.equal(stamped(14020), true, 'the next tap of the burst, made right after that one was handled');
  t = 14600;
  assert.equal(stamped(14590), false, 'a tap well after the burst works');
  g.destroy();
  assert.equal(handlers.length, 0);
});

// ---- R1-UI-02 / -03: reward stingers with their options -------------------------------------------------------

test('R1-UI-03: notifications carry their stinger options (tier, day, n)', () => {
  assert.deepEqual(describeNote({ type: 'medal', tier: 2, name: 'Silver', key: 'T1:C', coins: 60 }, M).stingerOpts, { tier: 2 });
  assert.deepEqual(describeNote({ type: 'dailyTier', tier: 4, name: 'Volt', coins: 9 }, M).stingerOpts, { tier: 4 });
  assert.deepEqual(describeNote({ type: 'achievement', id: 'x', tier: 3, name: 'X', coins: 1 }, M).stingerOpts, { tier: 3 });
  assert.deepEqual(describeNote({ type: 'streak', current: 7, coins: 5 }, M).stingerOpts, { day: 7 });
  assert.deepEqual(describeNote({ type: 'star', eventId: 'L1E1', star: 2, coins: 5 }, M).stingerOpts, { n: 2 });
});

test('R1-UI-02: one stinger per kind of reward, highest first, at most three, tiers kept', () => {
  const notes = [
    { type: 'star', eventId: 'L1E2', star: 1, coins: 40 }, { type: 'star', eventId: 'L1E2', star: 2, coins: 40 },
    { type: 'medal', key: 'T1:C', tier: 1, name: 'Bronze', coins: 30 }, { type: 'medal', key: 'T1:C', tier: 2, name: 'Silver', coins: 60 },
    ...[1, 1, 2, 1, 1].map((tier, i) => ({ type: 'achievement', id: `a${i}`, tier, name: `A${i}`, coins: 10 })),
    { type: 'mission', index: 0, coins: 50, text: 'x' }, { type: 'streak', current: 7, coins: 20 },
  ];
  const got = rewardStingers(ui, { kind: 'ta', commit: { ok: true, notifications: notes } });
  assert.equal(got.length, MAX_STINGERS);
  assert.deepEqual(got[0], { name: 'medal', opts: { tier: 2 } }, 'the silver medal, not bronze');
  assert.deepEqual(got[1], { name: 'achievementTier', opts: { tier: 2 } }, 'five achievements are one stinger at the highest tier');
  assert.deepEqual(got[2], { name: 'missionComplete', opts: {} });
  const won = rewardStingers(ui, { kind: 'career', commit: { ok: true, notifications: [{ type: 'rival', rival: 1, coins: 500 }, { type: 'car', carId: 'skitter' }, ...notes.slice(0, 2)] } });
  assert.deepEqual(won.map((s) => s.name), ['carWon', 'rivalBeaten', 'starEarned']);
  assert.deepEqual(won[2].opts, { n: 2 }, 'starEarned counts the stars');
  const solo = rewardStingers(ui, { kind: 'ta', commit: { ok: true, notifications: notes } }, { skip: ['medal'] });
  assert.ok(!solo.some((s) => s.name === 'medal'), 'the solo stamp already voiced the medal');
  assert.deepEqual(rewardStingers(ui, { kind: 'ghost', result: { ghostBeaten: true }, commit: { ok: true, notifications: [] } }), [{ name: 'ghostBeaten', opts: {} }]);
  assert.deepEqual(rewardStingers(ui, { kind: 'race', commit: { ok: true, notifications: [{ type: 'unlock', id: 'feature:garage' }] } }), []);
});

// ---- R1-UI-07: the day roll of a commit after midnight is on the results screen ------------------------------

test('R1-UI-07: rolled season coins are a reward line and a card, and the total matches the wallet', () => {
  let save = M.defaultSave({ today: '2027-01-31', now: '2027-01-31T12:00:00.000Z', seed: 7 });
  save = M.completeTutorial(save).save;
  save = { ...save, clock: { ...save.clock, day: '2027-01-31' }, ranked: { ...save.ranked, season: { id: '2027-01', races: 16, peakTier: 3 } } };
  const rolled = M.rollDay(save, '2027-02-01');
  assert.ok(rolled.rolled && rolled.breakdown.seasonCoins > 0, 'the fixture closes a season');
  const own = { ...rolled.breakdown, purse: 0, seasonCoins: 0, total: 300, purseCoins: 0, starCoins: 300, newStars: [1], missions: [], achievements: [], carMastery: [], unlocks: [] };
  const payload = { kind: 'career', result: { mode: 'RACE', position: 1 }, commit: { ok: true, breakdown: own, notifications: [], rolled } };
  const lines = rewardLines(ui, payload);
  const season = lines.find((l) => l.label === BREAKDOWN_LABELS.seasonCoins);
  assert.ok(season && season.newDay && /^New day/.test(season.sub), JSON.stringify(lines));
  assert.equal(season.coins, rolled.breakdown.seasonCoins);
  assert.equal(rewardTotal(payload), 300 + rolled.breakdown.total, 'total = race + new day');
  assert.equal(lines.reduce((n, l) => n + l.coins, 0), rewardTotal(payload), 'the lines add up to the total');
  assert.ok(unlockCards(ui, payload).some((c) => /New day/.test(c.cap) && /season/.test(c.cap)), 'season card');
  assert.equal(rewardTotal({ kind: 'career', commit: { breakdown: { total: 120 } } }), 120, 'no roll: the race alone');
});

// ---- R1-UI-20 ---------------------------------------------------------------------------------------------------

test('R1-UI-20: gaps of a minute or more have no unit, a run with no lap is not a clean race', () => {
  assert.equal(gapWords(172.82, true), '+2:52.82');
  assert.equal(gapWords(1.34, true), '+1.34 s');
  assert.equal(gapWords(-0.5), '0.50 s');
  const base = { mode: 'RACE', position: 6, fieldSize: 6, gridPos: 6, deslots: 0, totalTime: 200, edgeTime: 0, overtakes: 0, positionAtLapEnd: [] };
  assert.equal(droveAtAll({ ...base, lapTimes: [] }), false);
  assert.ok(!highlightsOf({ ...base, lapTimes: [] }, [], null).some((x) => /Clean/.test(x.title)), 'never drove: no clean race');
  assert.ok(highlightsOf({ ...base, lapTimes: [30] }, [], null).some((x) => x.title === 'Clean race'));
  assert.ok(highlightsOf({ ...base }, [], null).some((x) => x.title === 'Clean race'), 'no lap data: unchanged');
});

// ---- R1-UI-10 / -11: words ------------------------------------------------------------------------------------

test('R1-UI-10: every career mode has a one-line rule', () => {
  for (const mode of ['RACE', 'TA', 'ELIM', 'DUEL', 'EDGE', 'RUSH']) assert.ok(modeRule(mode, {}).length > 20, mode);
  assert.match(modeRule('EDGE', { durationS: 75 }), /75 s/);
  assert.match(modeRule('RUSH', { durationS: 90 }), /90 s/);
  assert.match(modeRule('ELIM', { fieldSize: 6 }), /5 laps/);
  assert.equal(modeRule('NOPE'), '');
  assert.deepEqual(Object.keys(MODE_RULES).sort(), ['DUEL', 'EDGE', 'ELIM', 'RACE', 'RUSH', 'TA']);
  for (const id of ['L1E5', 'L1E6', 'L1E7', 'L1B']) { const cfg = M.eventConfig(id); assert.ok(modeRule(cfg.mode, cfg), id); }
});

test('R1-UI-11: a locked league names the rival that opens it', () => {
  const [pip, roxy, jun, sable] = M.RIVALS.map((r) => r.name);
  assert.equal(lockReason({ type: 'rival', rival: 2 }, M, 3), `Opens after League 2: beat ${roxy}`);
  assert.equal(lockReason({ type: 'rival', rival: 1 }, M, 3), `Beat ${pip}, then ${roxy}`);
  assert.equal(lockReason({ type: 'rival', rival: 1 }, M, 5), `Beat ${pip} first; League 5 opens after ${sable}`);
  assert.equal(lockReason({ type: 'rival', rival: 1 }, M, 2), `Opens after League 1: beat ${pip}`);
  assert.equal(lockReason({ type: 'rival', rival: 3 }, M), `Beat ${jun} to open`, 'no league: the old wording');
  // a first-session save: League 3 events and its duel all agree with Time Attack's wording
  const save = M.completeTutorial(M.defaultSave({ today: '2026-12-13', now: '2026-12-13T12:00:00.000Z', seed: 7 })).save;
  const st = M.eventStatus(save, 'L3E1');
  assert.equal(st.missing.rival, 1, 'meta reports the first unbeaten rival');
  assert.equal(lockReason(st.missing, M, 3), `Beat ${pip}, then ${roxy}`);
});

// ---- R1-UI-16: the sender's name ----------------------------------------------------------------------------

test('R1-UI-16: a shared lap carries the current profile name, the lap unchanged', () => {
  const track = core.getTrack('lamp_loop');
  const v = 30;
  const count = Math.ceil((track.laneLen[1] / v + 1) / core.DT) + 4;
  const t = [];
  const p = [];
  for (let i = 0; i < count; i++) { t.push((i - 1) * core.DT); p.push(G.progressAtLaneDist(track, 1, v * (i - 1) * core.DT)); }
  const lap = G.buildTrace(track, { t, p, t0: 0, T: track.laneLen[1] / v, pLine: 0, startLane: 1, events: [] });
  const enc = G.lapPayload(lap.trace, { track, carId: 'nib', levels: 3, dayKey: '2026-12-13', seed: 7, name: 'Player' });
  assert.ok(enc.ok);
  const out = renamedPayload(enc.payload, 'Josie');
  const d = G.decode(out);
  assert.ok(d.ok);
  assert.equal(d.ghost.name, 'Josie');
  assert.equal(d.ghost.lapMs, enc.ghost.lapMs);
  assert.ok(G.validate(out, {}).playable, 'still a valid link');
  assert.equal(renamedPayload(enc.payload, 'Player'), enc.payload, 'same name: same payload');
  assert.equal(renamedPayload('junk', 'Josie'), 'junk');
});

// ---- R1-UI-05 / -08 ---------------------------------------------------------------------------------------------

test('R1-UI-05 / -08: settings defaults and distinct tier marks', () => {
  assert.equal(DEFAULT_SETTINGS.sensitivity, 1);
  assert.equal(DEFAULT_SETTINGS.brakeCue, true);
  assert.deepEqual([...SENSITIVITIES], [0.75, 1, 1.5], '01 §8');
  assert.equal(new Set(TIER_MARKS).size, 6, 'six tiers, six marks');
  assert.ok(TIER_MARKS.every((m) => m.length === 2));
});

// ---- R1-UI-04 / -06 / -17 / -21: the HUD -----------------------------------------------------------------------

test('R1-UI-04: gap chips show three-letter tags', () => {
  assert.equal(chipTag('BENNY'), 'BEN');
  assert.equal(chipTag('Sunniva Rask'), 'SUN');
  assert.equal(chipTag('YOU'), 'YOU');
  assert.equal(chipTag('P2'), 'P2');
  assert.equal(chipTag(''), '');
});

const NIB = { accel: 24.0, vTop: 46.0, grip: 24.0, brake: 26.0, stabMax: 1.0, stabRec: 0.5, boostDur: 1.2 };
const car = (id, driver, gridSlot) => ({ id, driver, gridSlot, stats: core.makeStats({ ...NIB }), ai: { skill: 0.7 } });

test('R1-UI-06: the divider pause reports the side of the seam that was held', () => {
  assert.equal(playerAtSeam(layoutFor(390, 844, 2), 195, 100), 1, 'portrait top half: player 2');
  assert.equal(playerAtSeam(layoutFor(390, 844, 2), 195, 600), 0);
  assert.equal(playerAtSeam(layoutFor(844, 390, 2), 600, 195), 1, 'landscape right half: player 2');
  assert.equal(playerAtSeam(layoutFor(844, 390, 2), 100, 195), 0);
  assert.equal(playerAtSeam(layoutFor(390, 844, 1), 195, 100), 0, 'no split');
  const track = core.getTrack('lamp_loop');
  const cfg = { track, seed: 9, mode: 'VERSUS', laps: 2, cars: [car('p1', 'human:0', 0), car('p2', 'human:1', 1)] };
  const dom = createFakeDom(390, 844);
  const got = [];
  const hud = createHud(dom.root);
  hud.show({ race: core.createRace(cfg), onPause: (p) => got.push(p) });
  const btn = dom.root.find('vl-hud__barpause');
  btn.dispatch('pointerdown', { clientX: 195, clientY: 418 });
  dom.window.advance(310);
  btn.dispatch('pointerdown', { clientX: 195, clientY: 426 });
  dom.window.advance(310);
  assert.deepEqual(got, [1, 0], 'the upper edge of the button is player 2, the lower edge player 1');
  hud.destroy();
});

test('R1-UI-21: a race with one car shows the lap clock, not "1ST /1"', () => {
  const track = core.getTrack('lamp_loop');
  const dom = createFakeDom(390, 844);
  const hud = createHud(dom.root);
  hud.show({ race: core.createRace({ track, seed: 3, mode: 'RACE', laps: 2, cars: [car('you', 'human:0', 0)] }) });
  const view = dom.root.find('vh');
  assert.equal(view.getAttribute('data-hero'), 'best');
  assert.equal(dom.root.findAll('vh-gaps').length, 0, 'no gap chips');
  assert.equal(dom.root.findAll('vh-order').length, 0, 'no order strip');
  hud.destroy();
  const dom2 = createFakeDom(390, 844);
  const hud2 = createHud(dom2.root);
  hud2.show({ race: core.createRace({ track, seed: 3, mode: 'RACE', laps: 2, cars: [car('you', 'human:0', 0), car('jun', 'ai:jun', 1)] }) });
  assert.equal(dom2.root.find('vh').getAttribute('data-hero'), 'pos', 'two cars: the position block stays');
  hud2.destroy();
});

test('R1-UI-17: the player\'s own deslot, hard bump and boost buzz; AI events and haptics off do not', () => {
  const track = core.getTrack('lamp_loop');
  const dom = createFakeDom(390, 844);
  const buzz = [];
  dom.window.navigator.vibrate = (p) => { buzz.push(p); return true; };
  const input = createInput({ surface: dom.root, players: 1, haptics: true, keyTarget: dom.window });
  const race = core.createRace({ track, seed: 3, mode: 'RACE', laps: 2, cars: [car('you', 'human:0', 0), car('jun', 'ai:jun', 1)] });
  const hud = createHud(dom.root);
  hud.show({ race, input });
  const snap = race.snapshot();
  hud.update(snap, [{ type: 'deslot', car: 'jun', ci: 1 }, { type: 'boostFire', car: 'jun', ci: 1 }]);
  assert.deepEqual(buzz, [], 'AI events: nothing');
  hud.update(snap, [{ type: 'deslot', car: 'you', ci: 0 }]);
  assert.deepEqual(buzz, [HAPTIC_PATTERNS.deslot]);
  dom.window.advance(500);
  hud.update(snap, [{ type: 'bump', rear: 'jun', front: 'you', closing: 0.4, kind: 'bump' }]);
  assert.equal(buzz.length, 1, 'a soft touch does not buzz');
  hud.update(snap, [{ type: 'bump', rear: 'jun', front: 'you', closing: 3.0, kind: 'bump' }]);
  assert.deepEqual(buzz[1], HAPTIC_PATTERNS.bump);
  hud.update(snap, [{ type: 'boostFire', car: 'you', ci: 0 }]);
  assert.equal(buzz.length, 2, 'two buzzes within 140 ms are one');
  dom.window.advance(500);
  hud.update(snap, [{ type: 'boostFire', car: 'you', ci: 0 }]);
  assert.deepEqual(buzz[2], HAPTIC_PATTERNS.boost);
  input.setOptions({ haptics: false });
  dom.window.advance(500);
  hud.update(snap, [{ type: 'deslot', car: 'you', ci: 0 }]);
  assert.equal(buzz.length, 3, 'haptics off: silent');
  hud.destroy();
  input.destroy();
});
