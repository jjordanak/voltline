#!/usr/bin/env node
// Voltline — smoke test of the whole game in headless Chromium (through tools/shot.py: one browser at a time).
//
//   node tools/smoke.mjs                 boot → title → shakedown (bot) → career event one (bot) with HUD, pause /
//                                        resume, results, coins and stars → Next → reload keeps the save
//   node tools/smoke.mjs --offline       first load installs the service worker, then the server is stopped and the
//                                        page reloaded: the game must boot and start a race with no network
//   node tools/smoke.mjs --shot          ?shot=1 twice: the two pictures must be byte-identical
//   node tools/smoke.mjs --all           all three
//   options: --size 844x390   --out /tmp/voltline/smoke   --keep (leave the screenshots)   --verbose
//
// Exit code 0 only if every check passed, the page logged no console error and threw no exception, and
// sw-files.js is up to date. Screenshots are written to --out (default /tmp/voltline/smoke).
// Rendering is software WebGL here (0.1–0.5 s per frame), so the races are fast-forwarded with window.__vl.

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt; };
const SIZE = opt('--size', '390x844');
const OUT = resolve(opt('--out', '/tmp/voltline/smoke'));
const VERBOSE = flag('--verbose');
const ALL = flag('--all');
mkdirSync(OUT, { recursive: true });

let failures = 0;
const say = (line) => console.log(line);
const fail = (line) => { failures++; console.log(`FAIL ${line}`); };

// ---- page-side helpers, prepended to every scripted eval ----
const PAGE_LIB = `
  const vl = window.__vl;
  const out = { ok: true, steps: [] };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const check = (cond, what) => { out.steps.push((cond ? 'ok   ' : 'FAIL ') + what); if (!cond) out.ok = false; return !!cond; };
  const until = async (fn, ms, what) => {
    const t0 = performance.now();
    while (performance.now() - t0 < ms) { let v = false; try { v = fn(); } catch (e) { v = false; } if (v) return true; await sleep(100); }
    return check(false, 'timed out waiting for ' + what);
  };
  // the topmost matching button: anything under an open sheet is inert, and a dialog comes later in the DOM
  const button = (re) => [...document.querySelectorAll('button')].filter((b) => b.offsetParent !== null && !b.disabled && !b.closest('[inert]')).filter((b) => re.test(b.textContent)).pop();
  const click = (re) => { const b = button(re); if (!b) return check(false, 'button ' + re + ' is on screen'); b.click(); return true; };
  const drive = async (maxSimS, done) => { let t = 0; while (!done() && t < maxSimS) { vl.fastForward(5); t += 5; await sleep(0); } return t; };
`;

const FLOW_MAIN = `(async () => { ${PAGE_LIB}
  await until(() => vl && vl.ready, 60000, 'boot');
  let s = vl.state();
  check(s.screen === 'title' && s.mode === 'menu', 'boots to the title screen');
  check(s.tutorialDone === false && s.coins === 0, 'new player: fresh save');
  await until(() => vl.state().role === 'demo', 30000, 'the attract race');
  check(vl.state().plugins.failed.length === 0, 'optional modules attached without errors (' + JSON.stringify(vl.state().plugins) + ')');
  // scripted clicks are not user gestures: unlock the audio the way the first real touch would
  const unlocked = vl.audio ? await vl.audio.unlock() : false;
  check(unlocked === true, 'audio unlocks');

  // shakedown
  click(/^\\s*race/i);
  await until(() => vl.state().live, 40000, 'the shakedown to load');
  s = vl.state();
  check(s.kind === 'tutorial' && s.hudShown && s.cars === 1, 'shakedown is live with the HUD (1 car on ' + s.trackId + ')');
  check(!!document.querySelector('.vl-tut'), 'the coach shows a prompt on the grid');
  vl.setBot(true);
  const tT = await drive(150, () => vl.state().mode === 'results');
  s = vl.state();
  check(s.mode === 'results' && s.tutorialDone && s.coins === 150, 'shakedown finished in ' + tT + ' sim s: results, 150 coins');

  // career event one
  click(/first race/i);
  await until(() => !!button(/^\\s*start/i), 15000, 'the event card');
  check(/switch on/i.test(document.body.textContent), 'event card of L1E1 "Switch On"');
  click(/^\\s*start/i);
  await until(() => vl.state().live && vl.state().kind === 'career', 40000, 'the race to load');
  s = vl.state();
  check(s.cars === 4 && s.hudShown && s.pos === 3, 'career event one is live: 4 cars, HUD, starting P3');
  vl.fastForward(6);
  check(vl.audio && typeof vl.audio.info === 'function', 'audio system present');

  // pause / resume
  vl.ui.pause();
  const tP = vl.state().time;
  await sleep(700);
  check(vl.state().paused && vl.state().time === tP && !!document.querySelector('.vl-sheet--pause'), 'pause stops the sim and shows the sheet');
  click(/resume/i);
  await until(() => !vl.state().paused && vl.state().time > tP, 15000, 'resume');
  check(!vl.state().paused, 'resume continues the race');

  const tR = await drive(300, () => vl.state().mode === 'results');
  s = vl.state();
  check(s.mode === 'results', 'race finished in ' + tR + ' sim s and the results are on screen');
  check(s.coins > 150, 'coins earned: ' + s.coins);
  check(s.stars >= 1, 'stars earned: ' + s.stars);
  check(/purse/i.test(document.body.textContent), 'the reward breakdown is shown');

  // next event
  click(/^\\s*next/i);
  await until(() => vl.state().screen === 'career' && !!button(/^\\s*start/i), 15000, 'the next event card');
  check(/table stakes/i.test(document.body.textContent), 'the next event (L1E2 "Table Stakes") can be started');
  check(vl.meta.canEnterEvent(vl.persist.save, 'L1E2', 'nib').ok === true, 'meta agrees: L1E2 is open');
  click(/^\\s*start/i);
  await until(() => vl.state().live && vl.state().cars === 6, 40000, 'event two to load');
  check(vl.state().live && vl.state().cars === 6 && vl.state().pos === 6, 'event two starts: 6 cars, the player last on the grid');

  // quit from the pause sheet: nothing is committed
  vl.fastForward(5);
  vl.ui.pause();
  await sleep(300);
  click(/^\\s*quit/i);
  await until(() => !!button(/keep racing/i), 5000, 'the quit confirmation');
  click(/^\\s*quit/i);
  await until(() => !vl.state().live && vl.state().mode === 'menu', 10000, 'the menus after a quit');
  check(vl.state().coins === s.coins && vl.state().stars === s.stars, 'a quit race changes nothing in the save');

  // another tab writes a newer save: this one takes it over (02 §11.4)
  const other = vl.meta.createStore(localStorage);
  const theirs = other.load().save;
  const wrote = other.write(vl.meta.debugGrant(theirs, { coins: 7 }, vl.app.today()));
  window.dispatchEvent(new StorageEvent('storage', { key: 'voltline.save.a' }));
  check(wrote.ok && vl.state().coins === s.coins + 7 && vl.state().rev === wrote.save.rev, 'storage-stale check: a newer save from another tab is adopted');
  s = vl.state();
  const au = vl.audio && vl.audio.info ? vl.audio.info() : null;
  out.audio = au ? { state: au.state, nodes: au.nodes.total, peakNodes: au.nodes.peak, played: au.voices.played, music: au.music && (au.music.song || au.music.venueId || au.music.state) } : null;
  check(!!au && au.ready && au.voices.played > 0, 'audio ran: context ' + (au ? au.state : 'none') + ', ' + (au ? au.voices.played : 0) + ' sounds played');
  out.coins = s.coins; out.stars = s.stars; out.errors = vl.errors.slice(0, 5);
  sessionStorage.setItem('smoke.expect', JSON.stringify({ coins: s.coins, stars: s.stars, rev: vl.state().rev }));
  check(vl.errors.length === 0, 'no uncaught errors in the page');
  return JSON.stringify(out);
})()`;

const FLOW_RELOADED = `(async () => { ${PAGE_LIB}
  await until(() => window.__vl && window.__vl.ready, 60000, 'boot after reload');
  const want = JSON.parse(sessionStorage.getItem('smoke.expect') || 'null');
  const s = window.__vl.state();
  check(!!want, 'the page was reloaded (expectations survived in sessionStorage)');
  check(s.screen === 'title', 'reload: back on the title screen');
  check(!!want && s.coins === want.coins && s.stars === want.stars && s.rev === want.rev && s.tutorialDone,
    'reload keeps the save (' + s.coins + ' coins, ' + s.stars + ' stars, rev ' + s.rev + ')');
  click(/^\\s*race/i);
  await until(() => window.__vl.state().screen === 'home', 10000, 'the hub');
  check(window.__vl.state().screen === 'home' && !window.__vl.state().live, 'RACE on a played save opens the hub, not the shakedown');
  check(window.__vl.errors.length === 0, 'no uncaught errors in the page');
  return JSON.stringify(out);
})()`;

const FLOW_SW_READY = `(async () => { ${PAGE_LIB}
  await until(() => vl && vl.ready, 60000, 'boot');
  check('serviceWorker' in navigator, 'service workers are available');
  const reg = await navigator.serviceWorker.ready;
  check(!!reg.active, 'service worker active (scope ' + reg.scope + ')');
  const files = self.__VL_FILES.files;
  let cached = 0;
  async function count() { const keys = await caches.keys(); let n = 0; for (const k of keys) n += (await (await caches.open(k)).keys()).length; return n; }
  for (let i = 0; i < 300 && cached < files.length; i++) { cached = await count(); if (cached < files.length) await sleep(200); }
  // sw.js caches a version complete or not at all: a file that differs from its sum in sw-files.js (a stale list)
  // fails the whole install, so this check then fails too
  check(cached >= files.length, 'precache holds ' + cached + ' of ' + files.length + ' shipped files' + (cached < files.length ? ' (install failed: is sw-files.js current?)' : ''));
  out.version = self.__VL_FILES.version;
  return JSON.stringify(out);
})()`;

const FLOW_OFFLINE = `(async () => { ${PAGE_LIB}
  await until(() => window.__vl && window.__vl.ready, 90000, 'boot with the server stopped');
  let online = true;
  try { await fetch('tools/shot.py?' + Date.now(), { cache: 'no-store' }); } catch (e) { online = false; }
  check(!online, 'the server really is unreachable');
  check(!!navigator.serviceWorker.controller, 'the page is controlled by the service worker');
  const s = vl.state();
  check(s.screen === 'title', 'offline: the title screen is up');
  await until(() => vl.state().role === 'demo', 40000, 'the attract race offline');
  check(vl.state().venue === 'workshop' || !!vl.state().venue, 'offline: the 3D scene loaded (venue ' + vl.state().venue + ')');
  check(vl.info.carsModel === 'cars.js', 'offline: the lazily imported car models came from the cache');
  click(/^\\s*race/i);
  await until(() => vl.state().live, 40000, 'a race to start offline');
  vl.setBot(true);
  vl.fastForward(8);
  check(vl.state().live && vl.state().time > 4, 'offline: the shakedown runs (t = ' + vl.state().time + ')');
  check(vl.errors.length === 0, 'no uncaught errors in the page');
  return JSON.stringify(out);
})()`;

// ---- running shot.py ----
function shot(args, { ignore } = {}) {
  return new Promise((done) => {
    const p = spawn('python3', [join(ROOT, 'tools', 'shot.py'), ...args], { cwd: ROOT });
    let text = '';
    p.stdout.on('data', (d) => { text += d; });
    p.stderr.on('data', (d) => { text += d; });
    p.on('close', (code) => {
      const lines = text.split('\n');
      const evals = lines.filter((l) => l.startsWith('[eval] ')).map((l) => l.slice(7));
      const errs = lines.filter((l) => /^\[(console\.error|pageerror)\]/.test(l)).filter((l) => !(ignore && ignore.test(l)));
      if (VERBOSE) console.log(text);
      done({ code, evals, errs, text });
    });
  });
}

function report(name, json) {
  let r = null;
  try { r = JSON.parse(json); } catch (e) { r = null; }
  if (!r) { fail(`${name}: no report from the page (${String(json).slice(0, 200)})`); return null; }
  for (const step of r.steps) {
    if (step.startsWith('FAIL')) fail(`${name}: ${step.slice(5)}`);
    else say(`  ${step}`);
  }
  return r;
}

const RELOAD = 'setTimeout(() => location.reload(), 50); "reloading"';

async function runMain() {
  say(`\n== smoke: first session at ${SIZE} ==`);
  const url = 'http://127.0.0.1:8777/index.html?debug=1&nosw=1';
  const res = await shot(['--url', url, '--size', SIZE, '--wait', '2', '--timeout', '600',
    '--eval', FLOW_MAIN, '--shot', join(OUT, 'next-event.png'),
    '--eval', RELOAD, '--sleep', '3',
    '--eval', FLOW_RELOADED, '--out', join(OUT, 'after-reload.png')]);
  const first = res.evals[0] ? report('first session', res.evals[0]) : (fail('first session: the page script did not run'), null);
  if (first && first.audio) say(`  info audio: ${JSON.stringify(first.audio)}`);
  if (res.evals[2]) report('reload', res.evals[2]); else fail('reload: the page script did not run');
  for (const e of res.errs) fail(`console: ${e}`);
  if (res.code !== 0 && !res.errs.length) fail(`shot.py exited with ${res.code}`);
}

// ---- offline: a throw-away static server that the page itself can stop ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.py': 'text/plain; charset=utf-8' };

function startServer() {
  return new Promise((ready) => {
    const server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path === '/__quit') {
        res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
        res.end('bye');
        setTimeout(() => { server.closeAllConnections && server.closeAllConnections(); server.close(); }, 50);
        return;
      }
      const file = normalize(join(ROOT, path === '/' ? 'index.html' : path));
      if (!file.startsWith(ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(readFileSync(file));
    });
    server.listen(0, '127.0.0.1', () => ready(server));
  });
}

async function runOffline() {
  say('\n== smoke: offline on the second load ==');
  const server = await startServer();
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/index.html?debug=1`;
  try {
    const res = await shot(['--url', url, '--size', SIZE, '--wait', '2', '--timeout', '600',
      '--eval', FLOW_SW_READY,
      '--eval', "fetch('/__quit').then((r) => r.text())", '--sleep', '1',
      '--eval', RELOAD, '--sleep', '3',
      '--eval', FLOW_OFFLINE, '--out', join(OUT, 'offline.png')],
    // with the server gone, the worker's background refresh of each file fails: that is the test, not an error
    { ignore: /ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|Failed to load resource|ERR_FAILED/ });
    if (res.evals[0]) report('service worker', res.evals[0]); else fail('service worker: the page script did not run');
    if (res.evals[3]) report('offline', res.evals[3]); else fail('offline: the page script did not run after the reload');
    for (const e of res.errs) fail(`console (offline): ${e}`);
  } finally {
    if (server.listening) { server.closeAllConnections && server.closeAllConnections(); server.close(); }
  }
}

async function runShotTwice() {
  say('\n== smoke: ?shot=1 is deterministic ==');
  const url = 'http://127.0.0.1:8777/index.html?shot=1&track=T2&t=9&cam=chase&q=low';
  const hashes = [];
  for (const n of [1, 2]) {
    const file = join(OUT, `shot-${n}.png`);
    const res = await shot(['--url', url, '--size', SIZE, '--wait', '1', '--wait-ready', '--timeout', '240',
      '--eval', 'JSON.stringify({ shot: window.__vl.shot, errors: window.__vl.errors })', '--out', file]);
    for (const e of res.errs) fail(`console (shot ${n}): ${e}`);
    let info = null;
    try { info = JSON.parse(res.evals[0]); } catch (e) { info = null; }
    if (!info || !info.shot) { fail(`shot ${n}: no picture (${String(res.evals[0]).slice(0, 120)})`); continue; }
    if (info.errors.length) fail(`shot ${n}: ${info.errors.join('; ')}`);
    hashes.push(createHash('sha256').update(readFileSync(file)).digest('hex'));
    say(`  ok   shot ${n}: ${info.shot.track} in ${info.shot.venue} at t = ${info.shot.time} → ${hashes[hashes.length - 1].slice(0, 16)}`);
  }
  if (hashes.length === 2 && hashes[0] !== hashes[1]) fail('the two pictures differ');
  else if (hashes.length === 2) say('  ok   the two pictures are byte-identical');
}

async function main() {
  const list = spawnSync('node', [join(ROOT, 'tools', 'build-sw-list.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8' });
  if (list.status !== 0) fail('sw-files.js is stale: run `node tools/build-sw-list.mjs` (offline cache and optional modules depend on it)');
  else say(list.stdout.trim());
  const only = flag('--offline') || flag('--shot');
  if (!only || ALL) await runMain();
  if (flag('--offline') || ALL) await runOffline();
  if (flag('--shot') || ALL) await runShotTwice();
  say(failures ? `\nSMOKE FAILED: ${failures} problem${failures === 1 ? '' : 's'} (screenshots in ${OUT})` : `\nSMOKE OK (screenshots in ${OUT})`);
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
