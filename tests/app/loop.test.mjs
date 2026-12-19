// The fixed-step loop (01 §1.1) with a fake clock, and the persistence layer on in-memory storage.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLoop, MAX_STEPS_PER_FRAME } from '../../src/app/loop.js';
import { createPersist } from '../../src/app/persist.js';
import * as M from '../../src/meta/index.js';

const DT = 1 / 120;

function harness(o = {}) {
  const log = { steps: 0, frames: [], can: true };
  const loop = createLoop({
    dt: DT, canStep: () => log.can, step: () => { log.steps++; if (o.onStep) o.onStep(log); },
    frame: (alpha, realDt) => log.frames.push({ alpha, realDt, steps: log.steps }),
    raf: () => 1, caf: () => {},
  });
  return { loop, log };
}

test('loop: two steps per 60 fps frame, alpha is the leftover fraction', () => {
  const { loop, log } = harness();
  let t = 1000;
  loop.tick(t);                                   // first frame owes nothing
  assert.equal(log.steps, 0);
  for (let i = 0; i < 60; i++) { t += 1000 / 60; loop.tick(t); }
  assert.ok(Math.abs(log.steps - 120) <= 1, `one second of frames = 120 steps (got ${log.steps})`);
  for (const f of log.frames) assert.ok(f.alpha >= 0 && f.alpha < 1, `alpha ${f.alpha}`);
  // 144 Hz display: some frames run no step at all, the total still matches real time
  const { loop: l2, log: g2 } = harness();
  t = 0;
  l2.tick(t);
  for (let i = 0; i < 144; i++) { t += 1000 / 144; l2.tick(t); }
  assert.ok(Math.abs(g2.steps - 120) <= 1);
  assert.ok(g2.frames.some((f, i) => i > 0 && f.steps === g2.frames[i - 1].steps), 'a frame without a step exists');
});

test('loop: at most six steps per frame, owed time beyond that is discarded', () => {
  const { loop, log } = harness();
  loop.tick(0);
  loop.tick(200);                                 // 0.2 s = 24 steps owed
  assert.equal(log.steps, MAX_STEPS_PER_FRAME);
  assert.ok(loop.stats.dropped >= 17, `dropped ${loop.stats.dropped}`);
  loop.tick(200 + 1000 / 60);                     // the next normal frame runs its two steps, no catching up
  assert.ok(log.steps - MAX_STEPS_PER_FRAME <= 3);
  // a slow device (4 fps): the game runs in slow motion at exactly six steps per frame
  const before = log.steps;
  let t = 300;
  for (let i = 0; i < 10; i++) { t += 250; loop.tick(t); }
  assert.equal(log.steps - before, 60);
});

test('loop: no steps while paused, none owed afterwards; advance() fast-forwards without frames', () => {
  const { loop, log } = harness();
  loop.tick(0);
  log.can = false;
  for (let t = 16; t < 2000; t += 16) loop.tick(t);
  assert.equal(log.steps, 0);
  log.can = true;
  loop.tick(2000);                                // 16 ms after the last paused frame
  assert.ok(log.steps <= 2, `the pause is not paid back (${log.steps} steps)`);
  const frames = log.frames.length;
  const n = loop.advance(10);
  assert.equal(n, 1200);
  assert.equal(log.frames.length, frames);
  // a step that pauses the sim stops the frame's remaining steps
  const h = harness({ onStep: (l) => { if (l.steps === 1) l.can = false; } });
  h.loop.tick(0);
  h.loop.tick(100);
  assert.equal(h.log.steps, 1);
});

test('persist: load, write, hold and flush, stale tab, newer schema, memory fallback', () => {
  const TODAY = '2026-12-12';
  const storage = M.memoryStorage();
  const notices = [];
  const p = createPersist({ meta: M, storage, today: () => TODAY, onNotice: (w) => notices.push(w) });
  assert.equal(p.load().fresh, true);
  p.rollDay();
  const rev0 = p.save.rev;
  assert.ok(Object.keys(storage.dump()).every((k) => k.startsWith('voltline.')), 'every key starts with voltline.');
  // a normal write bumps rev and lands in storage
  p.write(M.completeTutorial(p.save).save);
  assert.equal(p.save.rev, rev0 + 1);
  assert.equal(M.createStore(storage).load().save.wallet.coins, 150);
  // held: memory changes, storage does not; release flushes
  p.hold(true);
  const writes = storage.writes;
  p.write(M.markTipSeen(p.save, 'boost').save);
  assert.equal(storage.writes, writes);
  assert.ok(p.save.tutorial.tipsSeen.includes('boost'));
  p.hold(false);
  assert.ok(storage.writes > writes);
  assert.ok(M.createStore(storage).load().save.tutorial.tipsSeen.includes('boost'));
  // another tab writes a newer save
  const other = M.createStore(storage, { today: () => TODAY });
  const theirs = other.load().save;
  const out = other.write(M.debugGrant(theirs, { coins: 999 }, TODAY));
  assert.equal(out.ok, true);
  assert.equal(p.refreshIfStale(), true);
  assert.equal(p.save.wallet.coins, out.save.wallet.coins);
  assert.ok(notices.includes('stale'));
  assert.equal(p.refreshIfStale(), false);
  // a write from a stale copy is refused and the stored save wins
  const stale = M.clone(theirs);
  const p2 = createPersist({ meta: M, storage, today: () => TODAY });
  p2.load();
  other.write(M.debugGrant(other.load().save, { coins: 1 }, TODAY));
  const kept = p2.write({ ...stale, rev: p2.save.rev });
  assert.equal(kept.wallet.coins, other.load().save.wallet.coins);
  // settings and keyed values
  assert.equal(p.getSettings(), null);
  p.setSettings({ master: 0.5, pendingLink: 'abc' });
  assert.deepEqual(p.getSettings(), { master: 0.5, pendingLink: 'abc' });
  assert.equal(storage.getItem('voltline.settings'), JSON.stringify({ master: 0.5, pendingLink: 'abc' }));
  // a save from a newer app is never overwritten
  const s2 = M.memoryStorage();
  const newer = { ...M.defaultSave({ today: TODAY, now: 'x', seed: 1 }), schema: M.SCHEMA + 1, rev: 7 };
  s2.setItem(M.SAVE_KEYS.a, M.encodeSlot(newer));
  const n2 = [];
  const p3 = createPersist({ meta: M, storage: s2, today: () => TODAY, onNotice: (w) => n2.push(w) });
  p3.load();
  assert.equal(p3.readOnly, true);
  assert.ok(n2.includes('newer_schema'));
  const w0 = s2.writes;
  p3.write(M.completeTutorial(p3.save).save);
  assert.equal(p3.save.wallet.coins, 150, 'play goes on in memory');
  assert.equal(M.decodeSlot(s2.getItem(M.SAVE_KEYS.a)).rev, 7, 'the newer save is untouched');
  assert.ok(s2.writes - w0 <= 0, 'nothing was written over it');
});
