// Regression tests for the r1 review fixes in src/meta (docs/review/r1-triage.md, R1-META-02 … 07).
// META-02 (medal / Daily TA rounding) is locked in core.test.mjs and daily.test.mjs next to the tables it changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../../src/meta/index.js';
import { TODAY, newSave, saveWith, leaguePassed, run, commit } from './helpers.mjs';

const clockOpts = () => { let n = 0; return { now: () => `2026-12-09T10:00:${String(n++ % 60).padStart(2, '0')}Z`, today: () => TODAY, random: () => 0.25 }; };

test('R1-META-03: a ghost link first beaten after the day\'s 3 paid wins pays on a later day, once', () => {
  let s = saveWith(leaguePassed(2));                                   // EM 1.7, ghost links unlocked
  const ghost = (hash, over = {}) => ({ ...run('L1E3', 'nib'), context: `ghost:${hash}`, ghostBeaten: true, verified: true, own: false, ...over });
  const day = (save, hash, today, over) => {
    const out = M.commitResult(save, ghost(hash, over), { hooks: false, today });
    assert.equal(out.save.wallet.coins - save.wallet.coins, out.breakdown.total, 'wallet delta = breakdown.total');
    return out;
  };
  const paid = [];
  for (const h of ['l1', 'l2', 'l3', 'l4']) { const o = day(s, h, TODAY); paid.push(o.breakdown.ghostCoins); s = o.save; }
  assert.deepEqual(paid, [170, 170, 170, 0], 'three paid links a day');
  assert.deepEqual([s.ghostLinks.beaten, s.ghostLinks.paid, s.stats.ghostLinksBeaten], [['l1', 'l2', 'l3', 'l4'], ['l1', 'l2', 'l3'], 4]);
  let o = day(s, 'l4', '2026-12-10');
  assert.equal(o.breakdown.ghostCoins, 170, 'the unpaid link pays on the next day');
  assert.deepEqual([o.save.ghostLinks.paid.includes('l4'), o.save.ghostLinks.paidCount, o.save.stats.ghostLinksBeaten], [true, 1, 4],
    'a repeat win does not count as a new link beaten');
  o = day(o.save, 'l4', '2026-12-10');
  assert.equal(o.breakdown.ghostCoins, 0, 'and never again');
  assert.equal(day(o.save, 'l1', '2026-12-11').breakdown.ghostCoins, 0, 'a link paid on day 1 does not pay on day 3');
  // own links and unverified links still never pay; a win while the clock is not trusted pays later
  assert.equal(day(M.noteGhostLinkCreated(s, 'mine'), 'mine', '2026-12-10').breakdown.ghostCoins, 0);
  const unv = day(s, 'u1', '2026-12-10', { verified: false });
  assert.deepEqual([unv.breakdown.ghostCoins, unv.save.ghostLinks.beaten.includes('u1'), unv.save.ghostLinks.paid.includes('u1')], [0, true, false]);
  const back = day(s, 'c1', '2026-12-08');                              // clock moved back: no dated reward
  assert.equal(back.breakdown.ghostCoins, 0);
  assert.equal(day(back.save, 'c1', '2026-12-10').breakdown.ghostCoins, 170, 'paid once the clock is trusted again');
});

test('R1-META-03: a save from before ghostLinks.paid gets it seeded from beaten, so nothing pays twice', () => {
  const old = saveWith(leaguePassed(2));
  old.ghostLinks = { beaten: ['x1', 'x2'], created: [], paidDay: '2026-12-08', paidCount: 2 };   // no `paid` key
  const n = M.normaliseSave(M.clone(old), { today: TODAY });
  assert.equal(n.status, 'ok');
  assert.deepEqual([n.save.ghostLinks.paid, n.save.ghostLinks.beaten], [['x1', 'x2'], ['x1', 'x2']]);
  assert.deepEqual(M.repairSave(M.clone(n.save), { today: TODAY }).fixes, [], 'repair stays idempotent');
  assert.deepEqual(M.defaultSave().ghostLinks.paid, []);
  // commitResult is defensive too when handed an in-memory save without the key
  const ghost = (hash) => ({ ...run('L1E3', 'nib'), context: `ghost:${hash}`, ghostBeaten: true, verified: true, own: false });
  assert.equal(commit(M.clone(old), ghost('x1')).breakdown.ghostCoins, 0, 'already beaten (and paid) before the key existed');
  assert.equal(commit(M.clone(old), ghost('x3')).breakdown.ghostCoins, 170);
  // the store path (load → normalise) seeds it as well
  const st = M.memoryStorage();
  st.setItem(M.SAVE_KEYS.a, M.encodeSlot({ ...old, rev: 5 }));
  assert.deepEqual(M.createStore(st, clockOpts()).load().save.ghostLinks.paid, ['x1', 'x2']);
});

test('R1-META-05: importing a save removes the old save\'s personal-best and Daily ghosts, keeps received ones', () => {
  const st = M.memoryStorage({
    'voltline.settings': '{"q":"low"}', 'voltline.ghost.T1.C': 'pb-old', 'voltline.ghost.T2R.B': 'pb-old-2',
    'voltline.ghost.daily': 'daily-old', 'voltline.ghost.rx.ab12': 'rx', 'voltline.ghost.rx.order': '["ab12"]',
  });
  const store = M.createStore(st, clockOpts());
  store.write(saveWith(leaguePassed(1), 50));
  const theirs = M.createStore(M.memoryStorage(), clockOpts()).write(saveWith(leaguePassed(2), 900)).save;
  const bad = store.importApply('VL1.nope.00000000');
  assert.equal(bad.ok, false);
  assert.equal(st.getItem('voltline.ghost.T1.C'), 'pb-old', 'a refused import changes nothing');
  const imp = store.importApply(M.exportSave(theirs));
  assert.equal(imp.ok, true);
  assert.deepEqual(['voltline.ghost.T1.C', 'voltline.ghost.T2R.B', 'voltline.ghost.daily'].map((k) => st.getItem(k)), [null, null, null]);
  assert.deepEqual([st.getItem('voltline.ghost.rx.ab12'), st.getItem('voltline.ghost.rx.order'), st.getItem('voltline.settings')],
    ['rx', '["ab12"]', '{"q":"low"}']);
  assert.equal(store.load().save.wallet.coins, theirs.wallet.coins);
});

test('R1-META-06: export text wrapped or indented by a mail or chat app still imports', () => {
  const store = M.createStore(M.memoryStorage(), clockOpts());
  const save = store.write(saveWith({ ...leaguePassed(2), L1E1: 7 }, 4321)).save;
  const text = M.exportSave(save);
  const variants = [
    text.replace(/(.{76})/g, '$1\n'),
    text.replace(/(.{64})/g, '$1\r\n'),
    `  ${text.replace(/(.{40})/g, '$1\n    ')}\n\n`,
    text.replace(/\./g, '.\n'),
    `\t${text} `,
  ];
  for (const v of variants) {
    const p = store.importPreview(v);
    assert.equal(p.ok, true, JSON.stringify(v.slice(0, 90)));
    assert.deepEqual(M.parseExport(v).raw, save);
  }
  assert.equal(store.importPreview(text.replace(/(.{76})/g, '$1!')).reason, 'format', 'other characters are still refused');
});

test('R1-META-07: achievement goals read in the singular when the tier asks for one', () => {
  const plural = /\b1 [a-z]+s\b/;
  for (const a of M.ACHIEVEMENTS) {
    a.thresholds.forEach((n, i) => {
      const g = M.achievementGoal(a.id, i + 1);
      assert.ok(g.length > 0 && !g.includes('{n}'), `${a.id} ${i + 1}`);
      assert.ok(!plural.test(g), `${a.id} tier ${i + 1}: "${g}"`);
    });
  }
  assert.deepEqual(['underdog', 'last_one_standing', 'gauntlet_thrown', 'challenger', 'maxed_out'].map((id) => M.achievementGoal(id, 1)), [
    'Win a career event in a car at least 8 PR below the recommendation', 'Win an Elimination event', 'Create a ghost challenge link',
    'Beat a ghost challenge link from a friend', 'Fully upgrade a car']);
  assert.deepEqual([M.achievementGoal('underdog', 2), M.achievementGoal('gauntlet_thrown', 2), M.achievementGoal('odometer', 4)],
    ['Win 5 career events in a car at least 8 PR below the recommendation', 'Create 10 ghost challenge links', 'Drive 3,000 km']);
  // the reward line, the Awards list and the cosmetics unlock text all read the same formatter
  const s = newSave();
  const view = M.achievementsView(s).list.find((x) => x.id === 'last_one_standing');
  assert.ok(view && JSON.stringify(view).includes('Win an Elimination event'));
});

test('R1-META-02: a lap equal to the REF lap earns gold, with the plain compare every display uses', () => {
  // (final round) the REF lap 18.96036807 s is stored as 18.960: the gold time is taken from 18.9605 → 18.97, and
  // meta compares like src/core/sim/result.js and the HUD (lap <= limit), so they can never disagree
  const m = M.medalTimesFromLaps({ PL0: 20.0, PL3: 18.96, PL6: 18.0 });
  assert.equal(m.gold, 18.97);
  assert.deepEqual([18.96036807, 18.97, 18.9701].map((t) => M.medalForLap(t, m)), [3, 3, 2], 'REF lap → gold; 18.9701 → silver');
  assert.deepEqual([M.lapWithin(18.9604, 18.96), M.lapWithin(18.96, 18.96), M.lapWithin(0, 18.96), M.lapWithin(18, 0)], [false, true, false, false]);
  const spec = M.dailySpec('2026-12-21');
  // R2-META-04: Daily TA gold is 1.03 x PL (18.9605 x 1.03 = 19.5293 → 19.53)
  const x = M.dailyTargets({ ...spec, mode: 'TA', tiers: { metric: 'lap', lowerIsBetter: true } }, { parLap: 18.96 });
  assert.deepEqual([x.gold, M.dailyTierOf(x, 19.53), M.dailyTierOf(x, 19.5304)], [19.53, 3, 2]);
  // a career TA run: meta's own medal and lapsUnder agree with each other and with the sim's raw compare
  const s = saveWith(leaguePassed(1));
  const ev = M.eventConfig('L1E3');
  const lap = ev.medals.gold;
  const r = { ...run('L1E3', 'nib'), lapTimes: [lap + 0.5, lap, lap + 0.01], bestLap: lap, totalTime: 3 * lap + 0.51 };
  const out = commit(s, r);
  assert.equal(out.ok, true);
  assert.deepEqual([out.breakdown.medal, out.save.timeAttack[`${ev.trackSlot}:${ev.classId}`].medal], [3, 3]);
});

test('R1-META-04: Edge Run tiers are reachable at constant skill: pass star ≥ 80 % at skill 0.9, gold within a few tries', async () => {
  // tools/ref-laps.mjs takes an EDGE event's edgeScore as the median of 41 runs of the REF driver with its mistake
  // model on, instead of the mistake-free REF that never breaks its ×5 chain (01's reset to ×1 is kept).
  const { simulate, raceSeed } = await import('../../tools/balance.mjs');
  const N = 10;
  const rows = [];
  for (const e of M.EVENTS.filter((x) => x.mode === 'EDGE')) {
    const tiers = [0, 0, 0, 0];
    for (let k = 1; k <= N; k++) tiers[simulate(e.id, { skill: 0.9, seed: raceSeed(e.id, k) }).tier]++;
    rows.push(`${e.id} ${tiers.join('/')}`);
    assert.ok(tiers[0] <= N * 0.2, `${e.id}: pass star at skill 0.9 in ${N - tiers[0]} / ${N} runs (tiers none/b/s/g ${tiers.join('/')})`);
    assert.ok(tiers[3] >= 1, `${e.id}: gold at skill 0.9 in ${tiers[3]} / ${N} runs`);
  }
  console.log(`# R1-META-04 Edge Run tiers none/bronze/silver/gold at skill 0.9, ${N} seeds, funded garage: ${rows.join(', ')}`);
});
