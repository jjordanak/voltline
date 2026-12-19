// The service worker (sw.js) against a fake worker scope, and the page-side update flow (src/app/swupdate.js)
// against a fake navigator.serviceWorker. No browser: tools/smoke.mjs --offline covers the real one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createSwUpdater, UPDATE_EVERY_MS, APPLY_WINDOW_MS, IDLE_DELAY_MS, ACTIVATE_WAIT_MS, RELOAD_KEY } from '../../src/app/swupdate.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SW_SRC = readFileSync(join(ROOT, 'sw.js'), 'utf8');
const ORIGIN = 'https://example.test';
const SCOPE = `${ORIGIN}/game/`;
const sum = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);

/** Shared CacheStorage of one origin: name → Map(url → Response). */
function cacheStorage() {
  const store = new Map();
  const puts = [];
  const cacheOf = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      put: async (k, res) => { puts.push([name, String(k)]); m.set(String(k), res); },
      match: async (k) => (m.has(String(k)) ? m.get(String(k)).clone() : undefined),
      keys: async () => [...m.keys()],
      delete: async (k) => m.delete(String(k)),
    };
  };
  return {
    store, puts,
    api: { open: async (name) => cacheOf(name), keys: async () => [...store.keys()], delete: async (name) => store.delete(name), has: async (name) => store.has(name) },
  };
}

/**
 * Run sw.js for one deployed version.
 * @param {object} site { version, files: { path: text } } as the deploy describes it (sums from these texts)
 * @param {object} cs from cacheStorage()
 * @param {(url: string, mode: string) => { status: number, body?: string }} server what the network answers
 */
function worker(site, cs, server) {
  const names = Object.keys(site.files).concat('sw-files.js').sort();
  const build = { version: site.version, files: names, sums: names.map((f) => (f === 'sw-files.js' ? '' : sum(site.files[f]))) };
  const handlers = {};
  const fetched = [];
  const scope = {
    console: { warn: () => {}, log: () => {}, error: () => {} },
    importScripts: () => { scope.__VL_FILES = build; },
    registration: { scope: SCOPE },
    location: new URL(`${SCOPE}sw.js`),
    addEventListener: (type, fn) => { handlers[type] = fn; },
    caches: cs.api,
    clients: { claim: async () => { scope.claimed = true; } },
    skipWaiting: () => { scope.skipped = true; },
    fetch: async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      const mode = req && req.init ? req.init.cache : (req && req.cache) || 'default';
      fetched.push([url.slice(SCOPE.length), mode]);
      const out = server(url, mode);
      if (out === 'offline') throw new TypeError('Failed to fetch');
      return new Response(out.body === undefined ? '' : out.body, { status: out.status, headers: { 'content-type': 'text/javascript' } });
    },
    Request: class { constructor(url, init) { this.url = String(url); this.init = init || {}; } },
    Response, URL, Set, Map, Promise, Uint8Array, JSON, crypto: webcrypto,
  };
  scope.self = scope;
  vm.createContext(scope);
  vm.runInContext(SW_SRC, scope, { filename: 'sw.js' });
  const run = (type, event) => new Promise((done, fail) => {
    let p = null;
    handlers[type]({ ...event, waitUntil: (x) => { p = x; } });
    Promise.resolve(p).then(done, fail);
  });
  return {
    scope, fetched, build,
    install: () => run('install', {}),
    activate: () => run('activate', {}),
    /** @returns {Promise<Response|null>} null when the worker does not answer */
    request: async (url, mode = 'cors', method = 'GET') => {
      let answer = null;
      handlers.fetch({ request: { method, url, mode }, respondWith: (p) => { answer = p; }, waitUntil: () => {} });
      return answer ? answer : null;
    },
    message: (data) => handlers.message({ data }),
  };
}

const V1 = { version: 'v1', files: { 'index.html': '<html>v1</html>', 'src/app/main.js': "import { a } from './loop.js'; // v1", 'src/app/loop.js': 'export const a = 1;' } };
const V2 = { version: 'v2', files: { 'index.html': '<html>v2</html>', 'src/app/main.js': "import { a, VL_V2 } from './loop.js'; // v2", 'src/app/loop.js': 'export const a = 1; export const VL_V2 = 2;' } };
const serve = (site, opts = {}) => (url, mode) => {
  const rel = url.slice(SCOPE.length).split('?')[0];
  if (opts.fail && opts.fail.includes(rel)) return { status: 503 };
  if (opts.stale && opts.stale[rel] !== undefined && !url.includes('?v=')) return { status: 200, body: opts.stale[rel] };
  if (opts.always && opts.always[rel] !== undefined) return { status: 200, body: opts.always[rel] };
  return site.files[rel] !== undefined ? { status: 200, body: site.files[rel] } : { status: 404 };
};

test('sw.js install: every listed file checked against its sum; the list itself is the worker\'s own', async () => {
  const cs = cacheStorage();
  const w = worker(V1, cs, serve(V1));
  await w.install();
  assert.deepEqual([...cs.store.keys()], ['voltline-v1']);
  const cache = cs.store.get('voltline-v1');
  assert.deepEqual([...cache.keys()].map((k) => k.slice(SCOPE.length)).sort(), ['index.html', 'src/app/loop.js', 'src/app/main.js', 'sw-files.js']);
  assert.equal(await cache.get(`${SCOPE}src/app/main.js`).clone().text(), V1.files['src/app/main.js']);
  assert.ok(!w.fetched.some(([f]) => f.startsWith('sw-files.js')), 'sw-files.js is not fetched (a newer deploy\'s list must not land in this cache)');
  assert.match(await cache.get(`${SCOPE}sw-files.js`).clone().text(), /"version":"v1"/);
  assert.equal(w.fetched.length, 3, 'one request per file when everything matches');
  assert.ok(w.fetched.every(([, mode]) => mode === 'default'), 'the first try may be answered by the HTTP cache (the page just loaded these)');
});

test('sw.js install: a file that does not match is fetched again past every cache', async () => {
  const cs = cacheStorage();
  const w = worker(V2, cs, serve(V2, { stale: { 'src/app/loop.js': V1.files['src/app/loop.js'] } }));
  await w.install();
  assert.equal(await cs.store.get('voltline-v2').get(`${SCOPE}src/app/loop.js`).clone().text(), V2.files['src/app/loop.js']);
  assert.deepEqual(w.fetched.filter(([f]) => f.startsWith('src/app/loop.js')), [['src/app/loop.js', 'default'], ['src/app/loop.js?v=v2', 'reload']]);
});

test('sw.js install: a missing or wrong file fails the install and leaves no partial cache (R1-APP-01)', async () => {
  for (const opts of [{ fail: ['src/app/loop.js'] }, { always: { 'src/app/loop.js': 'export const a = 1; // half-deployed' } }]) {
    const cs = cacheStorage();
    const v1 = worker(V1, cs, serve(V1));
    await v1.install();
    await v1.activate();
    const v2 = worker(V2, cs, serve(V2, opts));
    await assert.rejects(v2.install(), /loop\.js/);
    assert.deepEqual([...cs.store.keys()], ['voltline-v1'], 'the v2 cache is deleted, v1 is untouched');
    for (const f of ['src/app/main.js', 'src/app/loop.js']) {
      assert.equal(await cs.store.get('voltline-v1').get(SCOPE + f).clone().text(), V1.files[f], `${f} is still v1`);
    }
  }
});

test('sw.js fetch: cache-first, never writes, the network only for a listed file missing from the cache', async () => {
  const cs = cacheStorage();
  let online = true;
  const w = worker(V1, cs, (url, mode) => (online ? serve(V1)(url, mode) : 'offline'));
  await w.install();
  await w.activate();
  assert.equal(w.scope.claimed, true);
  const putsAfterInstall = cs.puts.length;
  w.fetched.length = 0;
  // a listed file with a query string: from the cache, no request at all (no background refresh)
  const res = await w.request(`${SCOPE}src/app/main.js?x=1`);
  assert.equal(await res.text(), V1.files['src/app/main.js']);
  // a navigation to the folder (any query) is the app shell
  assert.equal(await (await w.request(`${SCOPE}?debug=1`, 'navigate')).text(), V1.files['index.html']);
  assert.equal(w.fetched.length, 0, 'cache hits make no network request');
  // offline, everything listed still answers
  online = false;
  assert.equal(await (await w.request(`${SCOPE}src/app/loop.js`)).text(), V1.files['src/app/loop.js']);
  online = true;
  // a listed file that is gone from the cache: the network answers, nothing is stored
  cs.store.get('voltline-v1').delete(`${SCOPE}src/app/loop.js`);
  assert.equal(await (await w.request(`${SCOPE}src/app/loop.js`)).text(), V1.files['src/app/loop.js']);
  assert.equal(cs.puts.length, putsAfterInstall, 'nothing is ever written after install');
  assert.equal(cs.store.get('voltline-v1').has(`${SCOPE}src/app/loop.js`), false);
  // an unlisted file, another origin and a POST are left alone
  assert.equal(await w.request(`${SCOPE}tools/preview/ui.html`), null);
  assert.equal(await w.request('https://other.test/x.js'), null);
  assert.equal(await w.request(`${SCOPE}index.html`, 'cors', 'POST'), null);
  w.message({ type: 'skip-waiting' });
  assert.equal(w.scope.skipped, true);
});

test('sw.js navigation: index.html only for the scope root and unlisted pages directly in it (R2-APP-09)', async () => {
  const cs = cacheStorage();
  let online = true;
  const w = worker(V1, cs, (url, mode) => (online ? serve(V1)(url, mode) : 'offline'));
  await w.install();
  await w.activate();
  w.fetched.length = 0;
  // the app: the scope root (any query or fragment), index.html, a mistyped or deep link at the top level
  for (const url of [SCOPE, `${SCOPE}?debug=1`, `${SCOPE}index.html?nosw=1#g=abc`, `${SCOPE}play`, `${SCOPE}voltline.html`]) {
    const res = await w.request(url, 'navigate');
    assert.ok(res, `${url} is answered`);
    assert.equal(await res.text(), V1.files['index.html'], `${url} is the app shell`);
  }
  // harness pages, docs and other files under or beside the scope: left to the network (before: the game, at a
  // nested path whose module imports all 404)
  for (const url of [`${SCOPE}tools/preview/hud.html`, `${SCOPE}tools/audio-check.html`, `${SCOPE}docs/SPEC.md`, `${SCOPE}README.md`, `${SCOPE}src/app/`]) {
    assert.equal(await w.request(url, 'navigate'), null, `${url} goes to the network`);
  }
  // a listed file opened as a page is still served from the cache; offline second load still boots
  assert.equal(await (await w.request(`${SCOPE}src/app/loop.js`, 'navigate')).text(), V1.files['src/app/loop.js']);
  online = false;
  assert.equal(await (await w.request(`${SCOPE}?g=1`, 'navigate')).text(), V1.files['index.html']);
  assert.equal(w.fetched.length, 0, 'every answer came from the cache');
});

test('sw.js: the r1 mixed-version repro (v2 install with a failing file, then offline) keeps one consistent version', async () => {
  const cs = cacheStorage();
  let net = 'v1';
  const server = (url, mode) => (net === 'down' ? 'offline' : net === 'v2-flaky' ? serve(V2, { fail: ['src/app/loop.js'] })(url, mode) : serve(net === 'v2' ? V2 : V1)(url, mode));
  const v1 = worker(V1, cs, server);
  await v1.install();
  await v1.activate();
  // deploy v2; the update check installs it while loop.js does not get through
  net = 'v2-flaky';
  const v2 = worker(V2, cs, server);
  await assert.rejects(v2.install());
  // the page keeps running v1, online and offline, from one consistent cache (main.js and loop.js both v1)
  for (const state of ['v2-flaky', 'down']) {
    net = state;
    assert.equal(await (await v1.request(`${SCOPE}src/app/main.js`)).text(), V1.files['src/app/main.js'], `main.js v1 (${state})`);
    assert.equal(await (await v1.request(`${SCOPE}src/app/loop.js`)).text(), V1.files['src/app/loop.js'], `loop.js v1 (${state})`);
  }
  // back online: the next update check installs v2 completely
  net = 'v2';
  const v2b = worker(V2, cs, server);
  await v2b.install();
  await v2b.activate();
  assert.deepEqual([...cs.store.keys()], ['voltline-v2']);
  net = 'down';
  assert.equal(await (await v2b.request(`${SCOPE}src/app/loop.js`)).text(), V2.files['src/app/loop.js']);
  assert.equal(await (await v2b.request(`${SCOPE}src/app/main.js`)).text(), V2.files['src/app/main.js']);
});

// ---- the page side: src/app/swupdate.js -------------------------------------------------------------------------------

function fakeWorker(state) {
  const fns = [];
  return {
    state, posted: [],
    postMessage(m) { this.posted.push(m); },
    addEventListener(type, fn) { if (type === 'statechange') fns.push(fn); },
    set(s) { this.state = s; for (const fn of fns) fn(); },
  };
}

function rig(o = {}) {
  let t = 0;
  const timers = [];
  const listeners = { controllerchange: [] };
  const regFns = { updatefound: [] };
  const reg = {
    waiting: o.waiting ? fakeWorker('installed') : null, installing: null, updates: 0,
    update() { this.updates++; return Promise.resolve(this); },
    addEventListener(type, fn) { regFns[type].push(fn); },
  };
  const sw = {
    controller: o.controller === false ? null : {},
    registered: null,
    addEventListener(type, fn) { listeners[type].push(fn); },
    async register(script, opts) { this.registered = [script, opts]; return reg; },
  };
  const store = new Map(Object.entries(o.store || {}));
  const r = {
    t: () => t, reg, sw, store, idle: o.idle !== undefined ? o.idle : true, reloads: 0, announced: 0,
    advance(ms) {
      t += ms;
      for (let again = true; again;) {
        again = false;
        timers.sort((a, b) => a.at - b.at);
        if (timers.length && timers[0].at <= t) { const x = timers.shift(); x.fn(); again = true; }
      }
    },
    found() { const w = fakeWorker('installing'); reg.installing = w; for (const fn of regFns.updatefound) fn(); return w; },
    installed(w) { reg.installing = null; reg.waiting = w; w.set('installed'); },
    activate() { const w = reg.waiting; reg.waiting = null; sw.controller = w; for (const fn of listeners.controllerchange) fn(); },
  };
  r.updater = createSwUpdater({
    sw, now: () => t, later: (fn, ms) => timers.push({ at: t + ms, fn }),
    store: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    idle: () => r.idle, announce: () => { r.announced++; }, reload: () => { r.reloads++; },
  });
  return r;
}

test('swupdate: registers without the HTTP cache and checks for a new version at boot and on return, throttled (R1-APP-04)', async () => {
  const r = rig();
  await r.updater.start();
  await Promise.resolve();
  assert.deepEqual(r.sw.registered, ['sw.js', { updateViaCache: 'none' }]);
  assert.equal(r.reg.updates, 1, 'reg.update() at boot');
  r.updater.check();
  await Promise.resolve();
  assert.equal(r.reg.updates, 1, 'not again right away');
  r.advance(UPDATE_EVERY_MS + 1);
  r.updater.check();
  await Promise.resolve();
  assert.equal(r.reg.updates, 2, 'again when the page comes back later');
});

test('swupdate: an update found at boot is switched on at an idle moment on the title, then one reload', async () => {
  const r = rig();
  await r.updater.start();
  const w = r.found();
  r.advance(1000);
  r.installed(w);
  assert.equal(w.posted.length, 0, 'not before the title has been idle for a moment');
  r.advance(IDLE_DELAY_MS);
  assert.deepEqual(w.posted, [{ type: 'skip-waiting' }]);
  assert.equal(r.reloads, 0, 'waits for the new worker to take control');
  r.activate();
  assert.equal(r.reloads, 1);
  assert.equal(r.store.get(RELOAD_KEY), '1');
  r.sw.controller = {};
  for (let i = 0; i < 3; i++) r.activate();
  assert.equal(r.reloads, 1, 'one reload only');
  assert.equal(r.announced, 0);
});

test('swupdate: a version waiting from an earlier session is switched on at the start; the guard stops loops', async () => {
  const r = rig({ waiting: true });
  const w = r.reg.waiting;
  await r.updater.start();
  r.advance(IDLE_DELAY_MS);
  assert.deepEqual(w.posted, [{ type: 'skip-waiting' }]);
  r.activate();
  assert.equal(r.reloads, 1);
  // the reloaded page finds yet another waiting version: it is announced, not applied (no reload loop)
  const r2 = rig({ waiting: true, store: { [RELOAD_KEY]: '1' } });
  await r2.updater.start();
  r2.advance(IDLE_DELAY_MS + 10);
  assert.equal(r2.reg.waiting.posted.length, 0);
  assert.equal(r2.announced, 1);
  assert.equal(r2.store.get(RELOAD_KEY), '1');
  // with nothing waiting the guard is cleared, so a later update in this tab can be applied
  const r3 = rig({ store: { [RELOAD_KEY]: '1' } });
  await r3.updater.start();
  assert.equal(r3.store.has(RELOAD_KEY), false);
});

test('swupdate: never switched under the player; late updates and a busy old worker only announce', async () => {
  // the player is already racing when the download finishes
  const a = rig();
  await a.updater.start();
  a.idle = false;
  const wa = a.found();
  a.advance(5000);
  a.installed(wa);
  a.advance(IDLE_DELAY_MS);
  assert.equal(wa.posted.length, 0);
  assert.equal(a.announced, 1);
  a.activate();                       // another tab switched it on: this page keeps running
  assert.equal(a.reloads, 0);
  // found after the start-up window, even on the title
  const b = rig();
  await b.updater.start();
  const wb = b.found();
  b.advance(APPLY_WINDOW_MS + 5000);
  b.installed(wb);
  assert.equal(wb.posted.length, 0);
  assert.equal(b.announced, 1);
  // skip-waiting posted, but the old worker never lets go: announced after the wait, no reload
  const c = rig({ waiting: true });
  await c.updater.start();
  c.advance(IDLE_DELAY_MS);
  assert.equal(c.reg.waiting.posted.length, 1);
  c.advance(ACTIVATE_WAIT_MS);
  assert.equal(c.announced, 1);
  assert.equal(c.reloads, 0);
  // the first install of all (no controller) is never an update
  const d = rig({ controller: false });
  await d.updater.start();
  const wd = d.found();
  d.installed(wd);
  d.advance(IDLE_DELAY_MS);
  d.activate();
  assert.equal(wd.posted.length, 0);
  assert.equal(d.announced + d.reloads, 0);
});
