// Final round, ui area: regression tests for what the r1 / r2 fixes left (docs/status/final-ui.md).
// R1-UI-08 placement standings, R3-SE-02 one medal compare, R3-SE-04 results caption, R3-SE-06 haptics before a
// gesture, R3-SE-07 sticky paint pick, R3-SE-08 ELIM "LAST" chip, and the Daily solo stamp (found in this round).
// Run: node --test tests/ui/final-ui.test.mjs   (about 1 s)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../../src/meta/index.js';
import { medalForLap, lapLimit } from '../../src/meta/data/ref.js';
import { medalsFor } from '../../src/core/sim/result.js';
import { standingsRows } from '../../src/ui/screens/ranked.js';
import { medalOf } from '../../src/ui/hud/timing.js';
import { lapBadgeTier, runMedals, captionSplit, soloTierOf, nextTargetText } from '../../src/ui/screens/results.js';
import { canVibrate, createInput, HAPTIC_PATTERNS } from '../../src/ui/input.js';
import { holdDelta } from '../../src/ui/screens/garage.js';
import { createFakeDom } from './fake-dom.mjs';

const TODAY = '2026-12-11';
const css = (name) => readFileSync(new URL(`../../styles/${name}`, import.meta.url), 'utf8');
const src = (name) => readFileSync(new URL(`../../src/ui/${name}`, import.meta.url), 'utf8');

function rankedSave(races, rating) {
  let s = M.defaultSave({ today: TODAY, now: `${TODAY}T12:00:00.000Z`, seed: 7 });
  s = M.completeTutorial(s).save;
  s = M.rollDay(s, TODAY).save;
  s = M.debugGrant(s, { unlockAll: true }, TODAY);
  return { ...s, ranked: { ...s.ranked, races, rating } };
}

// ---- R1-UI-08 ---------------------------------------------------------------------------------------------------

test('R1-UI-08: during placement the drivers are numbered 1..n without the player\'s slot; after it, as meta ranks', () => {
  for (const rating of [1045, 640, 1500, 2100]) {
    const all = M.standings(rankedSave(1, rating), TODAY);
    const at = all.findIndex((r) => r.isPlayer);
    const rows = standingsRows(all, true);
    assert.equal(rows.length, all.length);
    const ai = rows.slice(0, -1);
    assert.ok(rows[rows.length - 1].isPlayer, 'the player row is last');
    assert.equal(rows[rows.length - 1].rank, null, 'no number on the player row');
    assert.deepEqual(ai.map((r) => r.rank), ai.map((_, i) => i + 1), `rating ${rating}: 1..${ai.length}, no gap`);
    assert.ok(ai.every((r) => !r.isPlayer && r.next === false && r.toGo === 0), 'no "Next: n to go" tag');
    assert.deepEqual(ai.map((r) => r.name), all.filter((r) => !r.isPlayer).map((r) => r.name), 'drivers keep their order');
    // the old rows: the meta rank skipped the player's slot (18, 20 for rating 1045)
    if (at > 0 && at < all.length - 1) assert.equal(all[at + 1].rank - all[at - 1].rank, 2);
    assert.ok(all.every((r) => r.rank > 0), 'meta rows are not changed');
  }
  const placed = M.standings(rankedSave(5, 1045), TODAY);
  assert.equal(standingsRows(placed, false), placed, 'placement done: the rows as meta ranks them');
});

// ---- R3-SE-02 ---------------------------------------------------------------------------------------------------

test('R3-SE-02: HUD medal, results lap badge, meta medalForLap and core medalsFor agree on boundary laps', () => {
  let n = 0;
  for (const pl of [18.96, 18.960, 17.78, 23.562, 25.424, 31.007]) {
    const medals = { bronze: lapLimit(1.06, pl), silver: lapLimit(1.03, pl), gold: lapLimit(1.0, pl), volt: lapLimit(0.97, pl) };
    for (const name of ['bronze', 'silver', 'gold', 'volt']) {
      for (const offMs of [-1, -0.5, -0.4999, -1e-4, 0, 1e-4, 0.36807, 0.4999, 0.5, 0.5001, 1, 9]) {
        const lap = medals[name] + offMs / 1000;
        const meta = medalForLap(lap, medals);
        assert.equal(medalOf(lap, medals), meta, `HUD ${lap} vs ${JSON.stringify(medals)}`);
        assert.equal(lapBadgeTier(lap, medals), meta, `badge ${lap}`);
        assert.equal(medalsFor([lap], lap, medals).medal, meta, `core ${lap}`);
        n++;
      }
    }
  }
  assert.ok(n > 250);
  // the verifier's case: REF lap 18.96036807 stored as 18.960; meta's gold is now 18.97 and every compare says gold
  const g = { bronze: lapLimit(1.06, 18.96), silver: lapLimit(1.03, 18.96), gold: lapLimit(1.0, 18.96), volt: 0 };
  assert.equal(g.gold, 18.97);
  for (const f of [medalOf, lapBadgeTier, medalForLap]) assert.equal(f(18.96036807, g), 3);
  assert.equal(medalsFor([18.96036807], 18.96036807, g).medal, 3);
  assert.equal(lapBadgeTier(18.5, null), 0, 'no table, no badge');
});

test('R3-SE-02: a Daily\'s lap badges and stamp target stop at Gold (the payload\'s gold × 0.97 Volt is not paid)', () => {
  const medals = { bronze: 20.5, silver: 20.0, gold: 19.53, volt: 19.53 * 0.97 };
  const daily = runMedals({ kind: 'daily', medals }, null);
  assert.equal(daily.volt, 0);
  assert.equal(lapBadgeTier(18.9, daily), 3, 'a lap under gold × 0.97 is a Gold badge on a Daily');
  assert.equal(lapBadgeTier(18.9, runMedals({ kind: 'ta', medals }, null)), 4, 'Time Attack keeps its Volt');
  assert.equal(runMedals({ kind: 'ghost', medals }, null), null);
  assert.equal(nextTargetText('TA', 3, 18.9, daily), 'Top tier reached');
  assert.match(nextTargetText('TA', 3, 19.2, medals), /^Volt at /);
});

test('Daily solo stamp: the tier is the Daily\'s own (breakdown.daily.tier), never "1 short" of a mark reached', () => {
  const thresholds = { bronze: 10, silver: 11, gold: 12, lowerIsBetter: false };
  // the real commit of a gold Daily Rush (2026-12-17, 12 passes): breakdown.tier 0, breakdown.daily.tier 3
  const payload = { kind: 'daily', result: { mode: 'RUSH', overtakes: 12 }, thresholds, commit: { ok: true, breakdown: { tier: 0, daily: { tier: 3 } } } };
  assert.equal(soloTierOf(payload, 'RUSH'), 3);
  assert.equal(soloTierOf({ ...payload, commit: { ok: true, breakdown: { tier: 0, daily: { tier: 1 } } } }, 'EDGE'), 1);
  assert.equal(soloTierOf({ kind: 'career', result: { mode: 'RUSH' }, commit: { breakdown: { tier: 2 } } }, 'RUSH'), 2);
  assert.equal(soloTierOf({ kind: 'ta', result: { mode: 'TA', medal: 1 }, commit: { breakdown: { tier: 1, medal: 4 } } }, 'TA'), 4);
  assert.equal(nextTargetText('RUSH', 0, 12, thresholds), 'Bronze at 10', 'no "1 short" when the value is there');
  assert.equal(nextTargetText('RUSH', 0, 8, thresholds), 'Bronze at 10 · 2 short');
  assert.equal(nextTargetText('RUSH', 3, 12, thresholds), 'Top tier reached');
  assert.equal(nextTargetText('TA', 1, 19.9, { bronze: 20.5, silver: 20.0, gold: 19.5 }), 'Silver at 20.00');
  assert.equal(nextTargetText('TA', 1, 20.2, { bronze: 20.5, silver: 20.0, gold: 19.5 }), 'Silver at 20.00 · 0.20 to find');
});

// ---- R3-SE-04 ---------------------------------------------------------------------------------------------------

test('R3-SE-04: the results caption breaks only between its " · " parts, on two lines at most', () => {
  assert.deepEqual(captionSplit('Daily · Thu 1 Jan · Overtake Rush'), ['Daily', 'Thu 1 Jan', 'Overtake Rush']);
  assert.deepEqual(captionSplit('Lamp Light · Elimination'), ['Lamp Light', 'Elimination']);
  assert.deepEqual(captionSplit('Results'), ['Results']);
  assert.deepEqual(captionSplit(''), []);
  assert.deepEqual(captionSplit(undefined), []);
  const r = src('screens/results.js');
  assert.match(r, /out\.push\(h\('span\.vl-res__cappart', null, p\)\)/, 'each part is its own unbreakable span');
  const c = css('components.css');
  assert.match(c, /\.vl-res__cappart \{ white-space: nowrap; \}/);
  const rule = c.match(/\.vl-res__titles \.vl-caption \{([^}]*)\}/)[1];
  assert.match(rule, /-webkit-line-clamp: 2/);
  assert.doesNotMatch(rule, /white-space: nowrap/, 'the caption itself may wrap');
  assert.match(src('screens/results.js'), /captionParts\(headCap\)/);
});

// ---- R3-SE-06 ---------------------------------------------------------------------------------------------------

test('R3-SE-06: no navigator.vibrate before the page has had a gesture; after one, the buzz goes through', () => {
  assert.equal(canVibrate(null), false);
  assert.equal(canVibrate({}), false);
  assert.equal(canVibrate({ vibrate() {} }), true, 'no userActivation API: try');
  assert.equal(canVibrate({ vibrate() {}, userActivation: { hasBeenActive: false } }), false);
  assert.equal(canVibrate({ vibrate() {}, userActivation: { hasBeenActive: true } }), true);
  const dom = createFakeDom(390, 844);
  const buzz = [];
  const ua = { hasBeenActive: false };
  dom.window.navigator.vibrate = (p) => { buzz.push(p); return true; };
  dom.window.navigator.userActivation = ua;
  const input = createInput({ surface: dom.root, players: 1, haptics: true, keyTarget: dom.window });
  assert.equal(input.pulse('boost'), false, 'a scripted race before any tap: no call');
  assert.deepEqual(buzz, []);
  ua.hasBeenActive = true;
  dom.window.advance(500);
  assert.equal(input.pulse('boost'), true);
  assert.deepEqual(buzz, [HAPTIC_PATTERNS.boost]);
  input.destroy();
});

// ---- R3-SE-07 ---------------------------------------------------------------------------------------------------

test('R3-SE-07: a paint pick keeps the tapped swatch where it was, clear of the sticky pick card', () => {
  const panel = { top: 507, bottom: 844 };
  const card = (top, h) => ({ top, bottom: top + h });
  // card stuck (74 px), the swatch did not move: no scroll at all (r2 scrolled 260 → 72 and lost the swatch)
  assert.equal(holdDelta({ top: 661, bottom: 735 }, 661, panel, card(507, 74)), 0);
  // the card grew by a 42 px note: the redraw pushed the swatch down 42 px; scroll it back under the finger
  assert.equal(holdDelta({ top: 743, bottom: 817 }, 701, panel, card(507, 116)), 42);
  // a swatch that would sit under the grown stuck card is put just below it (6 px)
  const d = holdDelta({ top: 590, bottom: 664 }, 548, panel, card(507, 116));
  assert.equal(590 - d, 507 + 116 + 6);
  // at the top of the list (card in its own place, not stuck) a swatch below the card stays where it was
  assert.equal(holdDelta({ top: 700, bottom: 774 }, 700, panel, card(560, 74)), 0);
  // no position to restore: only brought inside the panel
  assert.equal(holdDelta({ top: 800, bottom: 874 }, null, panel, card(507, 74)), 874 - (844 - 6));
  // landscape (panel 147–390): first pick of a swatch half under the stuck card
  const l = holdDelta({ top: 176, bottom: 240 }, 176, { top: 147, bottom: 390 }, card(147, 64));
  assert.equal(176 - l, 147 + 64 + 6);
  const m = css('modes.css');
  assert.match(m, /\.vm-tab--paint > \.vm-pick \{ position: sticky; top: 0; z-index: 2;/);
  const paint = src('screens/garage/paint.js');
  assert.match(paint, /g\.holdSwatch\(it\.id, at\)/);
  assert.doesNotMatch(paint, /g\.reveal\('\.vm-pick'\)/, 'no scroll up to the card');
});

// ---- R3-SE-08 ---------------------------------------------------------------------------------------------------

test('R3-SE-08: last in an Elimination, the gap chips drop their arrows so "LAST" is not cut', () => {
  const hud = css('hud.css');
  assert.match(hud, /\.vh\.is-last \.vh-gap \.vh-gap__ico \{ display: none; \}/);
  assert.doesNotMatch(hud, /\.vh\.is-last \.vh-gap--behind \.vh-gap__ico/);
});
