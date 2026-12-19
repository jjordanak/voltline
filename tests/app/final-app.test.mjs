// Final round, app area: regression tests for R1-APP-05 / R3-SE-03 (the boot guard's stall box over a working game),
// R3-SE-13 (a WebGL context loss inside the finish hold), R3-SE-05 (nothing from the menu queue under the loading
// veil) and R2-APP-13 / R3-SE-12 (the frame-rate readout clear of the HUD's right column in every mode).
// No browser: boot.js runs in a vm context on a fake page; the session runs on the fakes of tests/app/fakes.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { makeHarness } from './fakes.mjs';
import * as MM from '../../src/meta/index.js';
import { createMenuQueue } from '../../src/app/menuQueue.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const text = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const ORIGIN = 'https://x.test';
const tutorialDone = (s) => { const t = MM.completeTutorial(s); return t.ok ? t.save : s; };

// ---- the boot guard on a fake page ------------------------------------------------------------------------------------

/**
 * Run src/app/boot.js on a fake page whose module files arrive when the test says so.
 * @param {{ preloads?: string[], modules?: boolean, modulepreload?: boolean, before?: string[] }} [o] preloads:
 *   modulepreload hrefs (relative); modules / modulepreload: browser support; before: files whose download had
 *   ended before boot.js ran (resource timing entries only, no event seen)
 */
function page(o = {}) {
  const timers = [];
  const listeners = [];
  const entries = new Set((o.before || []).map((f) => `${ORIGIN}/${f}`));
  let observed = null;
  let clock = 0;
  const el = (tag, props = {}) => ({
    tagName: tag, hidden: false, textContent: '', children: [], parentNode: null, type: '', ...props,
    appendChild(c) { this.children.push(c); c.parentNode = this; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; c.removed = true; },
    addEventListener() {},
  });
  const body = el('BODY');
  const fatal = el('DIV', { hidden: true, id: 'fatal' });
  const h1 = el('H1');
  const p = el('P');
  fatal.appendChild(h1);
  fatal.appendChild(p);
  fatal.querySelector = (sel) => (sel === 'h1' ? h1 : sel === 'p' ? p : fatal.children.find((c) => c.tagName === 'BUTTON') || null);
  const splash = el('DIV', { id: 'splash' });
  body.appendChild(splash);
  body.appendChild(fatal);
  const links = (o.preloads || []).map((f) => el('LINK', { rel: 'modulepreload', href: `${ORIGIN}/${f}` }));
  const main = el('SCRIPT', { type: 'module', src: `${ORIGIN}/src/app/main.js` });
  const doc = {
    getElementById: (id) => (id === 'fatal' ? fatal : id === 'splash' && splash.parentNode ? splash : null),
    createElement: (t) => {
      const tag = t.toUpperCase();
      if (tag === 'SCRIPT' && o.modules !== false) return el(tag, { noModule: false });
      if (tag === 'LINK') return el(tag, { relList: { supports: (v) => v === 'modulepreload' && o.modulepreload !== false } });
      return el(tag);
    },
    querySelectorAll: (sel) => {
      if (sel === 'link[rel="modulepreload"]') return links;
      if (sel === 'script[type="module"][src]') return [main];
      return [];
    },
  };
  const perf = {
    now: () => clock,
    getEntriesByName: (url) => (entries.has(url) ? [{ name: url }] : []),
    setResourceTimingBufferSize() {},
  };
  const Observer = function Observer(fn) { observed = fn; this.observe = () => {}; };
  const win = { addEventListener: (type, fn, capture) => listeners.push([type, fn, capture]), performance: perf, PerformanceObserver: Observer };
  const ctx = {
    window: win, performance: perf, PerformanceObserver: Observer, document: doc,
    location: { origin: ORIGIN, reload() {} },
    setTimeout: (fn, ms) => { timers.push([clock + ms, fn]); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1] = null; },
  };
  vm.createContext(ctx);
  vm.runInContext(text('src/app/boot.js'), ctx, { filename: 'boot.js' });
  const dispatch = (type, e) => { for (const [t, fn] of listeners) if (t === type) fn(e); };
  const g = {
    win, fatal, h1, splash, links, main,
    /** advance the clock, running due timers in order */
    advance(ms) {
      const end = clock + ms;
      for (;;) {
        let next = -1;
        for (let i = 0; i < timers.length; i++) if (timers[i] && timers[i][0] <= end && (next < 0 || timers[i][0] < timers[next][0])) next = i;
        if (next < 0) break;
        const [at, fn] = timers[next];
        timers[next] = null;
        clock = Math.max(clock, at);
        fn();
      }
      clock = end;
    },
    /** a file's download ends: its resource timing entry, the observer, its element's load event */
    arrive(file) {
      const url = `${ORIGIN}/${file}`;
      entries.add(url);
      if (observed) observed();
      const target = links.find((l) => l.href === url) || (main.src === url ? main : null);
      if (target) dispatch('load', { target });
    },
    error(e) { dispatch('error', e); },
    get boxShown() { return fatal.hidden === false; },
    get state() { return win.__vlBoot.state(); },
    get splashShown() { return !!splash.parentNode && splash.hidden === false; },
    get reload() { return fatal.children.find((c) => c.tagName === 'BUTTON') || null; },
  };
  return g;
}

const PRELOADS = ['lib/three.core.js', 'lib/three.module.js', 'src/core/prng.js', 'src/app/loop.js'];

test('R3-SE-03: a slow first visit whose last file trickles in for 24 s never shows "could not start" (the verifier\'s case)', () => {
  const g = page({ preloads: PRELOADS });
  for (const f of PRELOADS.slice(1)) g.arrive(f);         // everything else at once
  g.arrive('src/app/main.js');
  g.advance(1000);
  for (let t = 1000; t < 24000; t += 1000) {
    g.advance(1000);
    assert.equal(g.boxShown, false, `no box at ${t + 1000} ms while lib/three.core.js is still on its way (before: 15.8 s)`);
  }
  g.arrive('lib/three.core.js');
  g.win.__vlBoot.started();
  g.advance(60000);
  assert.equal(g.boxShown, false);
  assert.equal(g.splashShown, true, 'the splash stays until main.js puts the title up');
});

test('R1-APP-05 / R3-SE-03: a stall box is a guess: main.js starting takes it away and brings the splash back', () => {
  // a file on its way, nothing finished for 30 s: "still loading"
  let g = page({ preloads: PRELOADS });
  for (const f of PRELOADS.slice(1)) g.arrive(f);
  g.arrive('src/app/main.js');
  g.advance(29500);
  assert.equal(g.boxShown, false, '30 s of silence not over yet');
  g.advance(1500);
  assert.equal(g.boxShown, true, 'a download that stopped for 30 s is reported');
  assert.equal(g.state, 'stall');
  assert.match(g.h1.textContent, /still loading/i);
  assert.ok(g.reload, 'with a Reload button');
  assert.equal(g.splash.removed, undefined, 'the splash is only hidden');
  assert.equal(g.splash.hidden, true);
  g.arrive('lib/three.core.js');
  g.win.__vlBoot.started();
  assert.equal(g.boxShown, false, 'main.js runs: the box goes (before: it stayed over the working game)');
  assert.equal(g.state, '');
  assert.equal(g.splashShown, true);
  // every file arrived but main.js did not start: 4 s of silence after 15 s, "could not start", still undone by a start
  g = page({ preloads: PRELOADS });
  for (const f of PRELOADS) g.arrive(f);
  g.arrive('src/app/main.js');
  g.advance(15000);
  assert.equal(g.boxShown, true);
  assert.equal(g.state, 'stall');
  assert.match(g.h1.textContent, /could not start/i);
  g.win.__vlBoot.started();
  assert.equal(g.boxShown, false);
  assert.equal(g.splashShown, true);
});

test('R1-APP-05: real errors are for good: after a stall box, a module error turns it into an error a start does not undo', () => {
  const g = page({ preloads: PRELOADS });
  g.advance(31000);
  assert.equal(g.state, 'stall');
  g.error({ target: g.main });
  assert.equal(g.state, 'error');
  assert.match(g.h1.textContent, /could not start/i);
  assert.equal(g.splash.removed, true, 'an error removes the splash');
  g.win.__vlBoot.started();
  assert.equal(g.boxShown, true);
  // main.js's own fatal() (no Reload: a reload does not give a browser WebGL) replaces the stall's button
  const h = page({ preloads: PRELOADS });
  h.advance(31000);
  assert.ok(h.reload);
  h.win.__vlBoot.fatal('Voltline needs WebGL 2', 'This browser cannot draw the game.', false);
  assert.equal(h.state, 'error');
  assert.equal(h.reload, null);
  assert.equal(h.h1.textContent, 'Voltline needs WebGL 2');
  // the original cases are unchanged: a module load error or a same-site early error at once, other sites ignored
  const k = page({ preloads: PRELOADS });
  k.error({ target: k.win, message: 'boom', filename: 'chrome-extension://abc/x.js' });
  k.error({ target: { tagName: 'IMG' } });
  assert.equal(k.boxShown, false);
  k.error({ target: k.win, message: "SyntaxError: The requested module './loop.js' does not provide an export named 'X'", filename: `${ORIGIN}/src/app/main.js` });
  assert.equal(k.state, 'error');
});

test('R1-APP-05: what the guard counts as "on its way"', () => {
  // files that had arrived before boot.js ran (resource timing entries, no load event seen) are not waited for
  let g = page({ preloads: PRELOADS, before: [...PRELOADS, 'src/app/main.js'] });
  g.advance(15000);
  assert.equal(g.state, 'stall', 'nothing outstanding: the 4 s rule');
  // a browser without modulepreload never fetches those links: they are not waited for
  g = page({ preloads: PRELOADS, modulepreload: false });
  g.arrive('src/app/main.js');
  g.advance(15000);
  assert.equal(g.state, 'stall');
  // a link that failed is no longer on its way (its error event)
  g = page({ preloads: PRELOADS });
  for (const f of PRELOADS.slice(1)) g.arrive(f);
  g.arrive('src/app/main.js');
  g.error({ target: g.links[0] });
  assert.equal(g.boxShown, false, 'a preload error alone is not the verdict: the module script reports the graph');
  g.advance(15000);
  assert.equal(g.state, 'stall');
  // a browser without ES modules: nothing will ever happen, so it is told at once
  g = page({ preloads: PRELOADS, modules: false });
  assert.equal(g.state, 'error');
  assert.match(g.h1.textContent, /could not start/i);
});

test('boot.js still runs anywhere: old syntax only, and main.js calls started() first', () => {
  const guard = text('src/app/boot.js');
  new vm.Script(guard, { filename: 'boot.js' });
  assert.ok(!/=>|\blet\b|\bconst\b|`|\bclass\b/.test(guard.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  const head = text('src/app/main.js').split('\n').slice(0, 30).join('\n');
  assert.ok(/window\.__vlBoot\.started\(\)/.test(head));
});

// ---- R3-SE-13: context loss inside the finish hold --------------------------------------------------------------------

function untilDone(h, maxS = 200) {
  for (let t = 0; h.session.race.state !== 'DONE' && t < maxS * 120; t++) h.session.tick();
  assert.equal(h.session.race.state, 'DONE');
}

test('R3-SE-13: a WebGL context lost in the finish hold brings the results at the next frame (before: frozen hold)', async () => {
  const h = makeHarness({ save: tutorialDone });
  h.renderer.info = { contextLost: false };
  const { session, persist } = h;
  await session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' });
  session.setBot(true);
  const coins0 = persist.save.wallet.coins;
  untilDone(h);
  const paid = persist.save.wallet.coins - coins0;
  assert.ok(paid > 0);
  assert.equal(session.finished, true, 'in the hold');
  // a frame with the picture there keeps the hold (it ends on sim time)
  session.frame(0.5, 1 / 60);
  assert.equal(h.results.length, 0);
  h.renderer.info.contextLost = true;                         // webglcontextlost
  assert.equal(session.canStep(), false, 'the hold clock stands still while lost');
  session.frame(0.5, 1 / 60);
  assert.equal(h.results.length, 1, 'results on screen');
  assert.equal(h.ui.mode, 'results');
  assert.equal(h.results[0].commit.ok, true);
  assert.equal(session.live, false);
  assert.ok(h.live.includes(false), 'onLive(false): the wake lock and the live class are released');
  for (let i = 0; i < 10; i++) session.frame(0.5, 1 / 60);
  h.renderer.info.contextLost = false;
  for (let i = 0; i < 600; i++) session.tick();
  assert.equal(h.results.length, 1, 'shown once');
  assert.equal(persist.save.wallet.coins - coins0, paid, 'nothing paid twice');
  assert.ok(!h.log.some((l) => l[0] === 'pause' || l[0] === 'showMenus'), 'no pause sheet, never the menus without results');
});

test('R3-SE-13: a versus race decided before the loss reaches its result screen too', async () => {
  const v = makeHarness({ save: (s) => MM.debugGrant(tutorialDone(s), { unlockAll: true }, '2026-12-12') });
  v.renderer.info = { contextLost: false };
  v.hud.layout = () => ({ split: 'portrait', views: [{ x: 0, y: 422, w: 390, h: 422, rotate180: false, car: 0 }, { x: 0, y: 0, w: 390, h: 422, rotate180: true, car: 1 }] });
  await v.session.start({ kind: 'versus', setup: { ...MM.versusDefaults(), series: 1, laps: 1 } });
  await new Promise((r) => setTimeout(r, 20));
  v.session.setBot(true);
  untilDone(v);
  v.renderer.info.contextLost = true;
  v.session.frame(0.5, 1 / 60);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(v.log.some((l) => l[0] === 'versusResult'));
});

// ---- R3-SE-05: the menu queue waits while a race is loading -----------------------------------------------------------

test('R3-SE-05: session.starting covers the load; the update toast and a link wait for it and the race', async () => {
  const h = makeHarness({ save: tutorialDone });
  let release = null;
  h.renderer.loadRace = function loadRace(cfg) { this.loads.push(cfg); return new Promise((r) => { release = r; }); };
  const { session } = h;
  const page = { screen: 'career' };
  const q = createMenuQueue({ live: () => session.live || session.starting, screen: () => page.screen });
  const ran = [];
  assert.equal(session.starting, false);
  const job = session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(session.starting, true, 'Start pressed, the race is loading');
  assert.equal(session.live, false);
  assert.equal(q.whenMenus('update', () => ran.push('toast'), { overResults: true }), false, 'not under the loading veil');
  q.whenMenus('link', () => ran.push('link'));
  q.flush();
  assert.deepEqual(ran, []);
  release();
  await job;
  assert.equal(session.starting, false);
  assert.equal(session.live, true);
  q.flush();
  assert.deepEqual(ran, [], 'nor over the race');
  session.setBot(true);
  untilDone(h);
  session.pause();                                             // in the hold: the results now
  page.screen = 'results';
  q.flush();
  assert.deepEqual(ran, ['toast'], 'the toast on the results screen');
  page.screen = 'career';
  q.flush();
  assert.deepEqual(ran, ['toast', 'link'], 'the sheet on the next screen');
  // a load that fails ends "starting" too
  const f = makeHarness({ save: tutorialDone });
  f.renderer.loadRace = async () => { throw new Error('no WebGL'); };
  const err = console.error;
  console.error = () => {};
  try { await f.session.start({ kind: 'career', eventId: 'L1E1', carId: 'nib' }).catch(() => {}); } finally { console.error = err; }
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(f.session.starting, false);
});

// ---- R2-APP-13 / R3-SE-12: the frame-rate readout ---------------------------------------------------------------------

/** Evaluate a CSS length expression of styles/hud.css or index.html for a unit size, safe-area top and height. */
function cssLen(expr, { u, st, h }) {
  const js = expr
    .replace(/var\(--safe-t, env\(safe-area-inset-top, 0px\)\)/g, `(${st})`)
    .replace(/env\(safe-area-inset-top, 0px\)/g, `(${st})`)
    .replace(/var\(--st\)/g, `(${st})`)
    .replace(/var\(--h-u\)|var\(--u, 1px\)|var\(--u\)/g, `(${u})`)
    .replace(/(\d+(?:\.\d+)?)%/g, (m, n) => `(${(Number(n) / 100) * h})`)
    .replace(/(\d+(?:\.\d+)?)px/g, '$1')
    .replace(/\bcalc\(/g, '(')
    .replace(/\bmax\(/g, 'Math.max(')
    .replace(/\bmin\(/g, 'Math.min(');
  assert.ok(/^[\d\s.+\-*/(),Mathmaxin]*$/.test(js), `only arithmetic left in ${js}`);
  return Function(`return (${js});`)();
}
const prop = (block, name) => {
  const m = new RegExp(`(?:^|[\\s;{])${name}:\\s*([^;]+);`).exec(block);
  assert.ok(m, `${name} in ${block.slice(0, 60)}`);
  return m[1].trim();
};

test('R3-SE-12: in portrait the readout sits under the HUD\'s right column (the mode chip) on every phone size', () => {
  const css = text('styles/hud.css');
  const html = text('index.html');
  const chip = /\n\.vh-chip \{([^}]*)\}/.exec(css)[1];
  const top = /\n\.vh-top \{([^}]*)\}/.exec(css)[1];
  const laps = /\n\.vh-laps \{([^}]*)\}/.exec(css)[1];
  const fps = /\n {2}#fps \{([^}]*)\}/.exec(html)[1];
  const land = /@media \(min-aspect-ratio: (\d+)\/(\d+)\) \{ #fps \{([^}]*)\} \}/.exec(html);
  assert.ok(land, 'a landscape rule');
  assert.equal(Number(land[1]) / Number(land[2]), 1.15, 'the same switch as the HUD');
  assert.ok(/w > h \* 1\.15 \? 'l' : 'p'/.test(text('src/ui/hud/view.js')), 'the HUD switches to landscape at 1.15');
  const box = 11 * 1.4 + 4;                                    // font 11px / 1.4 + 2 px padding top and bottom
  for (const [w, h] of [[390, 844], [360, 640], [375, 667], [390, 664], [414, 896], [430, 932], [360, 780], [600, 680], [768, 1024]]) {
    const u = Math.min(1.2, Math.max(0.86, Math.min(w / 390, h / 700)));
    for (const st of [0, 47]) {
      const env = { u, st, h };
      const chipTop = cssLen(prop(top, 'top'), env) + cssLen(prop(chip, 'top'), env);
      const chipBottom = chipTop + cssLen(prop(chip, 'height'), env);
      const lapsBottom = cssLen(prop(top, 'top'), env) + cssLen(prop(laps, 'top'), env) + 3 * 19 * u;   // sub, best, delta
      const fpsTop = cssLen(prop(fps, 'top'), env);
      assert.ok(fpsTop >= chipBottom + 2, `${w}x${h} st ${st}: readout top ${fpsTop.toFixed(1)} under the chip bottom ${chipBottom.toFixed(1)}`);
      assert.ok(fpsTop >= lapsBottom, `${w}x${h}: under LAP / BEST / delta (${lapsBottom.toFixed(1)})`);
      assert.ok(fpsTop - chipBottom <= 8, `${w}x${h}: right under it, not down over the car (${(fpsTop - chipBottom).toFixed(1)} px)`);
      assert.ok(fpsTop + box < h * 0.5, `${w}x${h}: in the upper half`);
    }
  }
  // landscape: the chip is in the top row (86u), the readout 45 % down as before (verified clear of the buttons)
  const lchip = /\.vh--full\[data-o="l"\] \.vh-chip \{([^}]*)\}/.exec(css)[1];
  for (const [w, h] of [[844, 390], [667, 375], [932, 430], [1280, 720], [1920, 1080]]) {
    const u = Math.min(1.2, Math.max(0.86, Math.min(w / 390, h / 700)));
    const env = { u, st: 0, h };
    const chipBottom = cssLen(prop(top, 'top'), env) + cssLen(prop(lchip, 'top'), env) + cssLen(prop(chip, 'height'), env);
    const fpsTop = cssLen(prop(land[3], 'top'), env);
    assert.ok(fpsTop >= chipBottom + 2, `${w}x${h}: landscape readout ${fpsTop.toFixed(1)} under the chip ${chipBottom.toFixed(1)}`);
  }
  assert.ok(/html:not\(\.vl-live\) #fps \{ display: none; \}/.test(html), 'races only');
});
