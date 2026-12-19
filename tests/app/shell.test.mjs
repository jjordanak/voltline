// The app shell: index.html, the manifest and its icons, the service worker and its generated file list, the
// optional-module registry and the URL switches. No browser: files are read from disk.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from '../../tools/build-sw-list.mjs';
import { parseFlags } from '../../src/app/debug.js';
import { hasFile, shippedFiles, attachRenderPlugins, RENDER_PLUGINS } from '../../src/app/plugins.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const text = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function pngSize(rel) {
  const b = readFileSync(join(ROOT, rel));
  assert.equal(b.toString('latin1', 1, 4), 'PNG', `${rel} is a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

test('sw-files.js lists exactly the shipped files (run `node tools/build-sw-list.mjs` after adding or removing one)', () => {
  const b = build();
  assert.ok(existsSync(join(ROOT, 'sw-files.js')), 'sw-files.js exists');
  // The LIST must match the files on disk: a missing entry is a file that does not work offline, or an optional
  // module that is never loaded. The content hash is only reported here (any edit to any shipped file changes it;
  // stale-while-revalidate still delivers the edit); `node tools/smoke.mjs` insists on a fresh hash before a release.
  const onDisk = vm.runInNewContext(`const self = {}; ${text('sw-files.js')}; self.__VL_FILES`);
  const listed = Array.from(onDisk.files);
  assert.equal(onDisk.sums.length, listed.length, 'one sum per file (sw.js checks every file it caches)');
  const missing = b.files.filter((f) => !listed.includes(f));
  const gone = listed.filter((f) => !b.files.includes(f));
  assert.ok(missing.length === 0 && gone.length === 0,
    `sw-files.js is out of step with the shipped files: run \`node tools/build-sw-list.mjs\` (not listed: ${missing.join(', ') || 'none'}; listed but gone: ${gone.join(', ') || 'none'})`);
  if (onDisk.version !== b.version) console.log(`# app: sw-files.js has an old content hash (${onDisk.version}, now ${b.version}): run node tools/build-sw-list.mjs before shipping`);
  for (const must of ['index.html', 'manifest.webmanifest', 'sw-files.js', 'src/app/main.js', 'src/core/index.js', 'src/meta/index.js',
    'src/render/renderer.js', 'src/render/cars.js', 'src/render/venues/index.js', 'src/audio/index.js', 'src/ui/ui.js', 'src/ui/hud/hud.js',
    'lib/three.module.js', 'lib/three.core.js', 'styles/theme.css', 'styles/components.css', 'styles/hud.css', 'styles/modes.css',
    'icons/icon-192.png', 'icons/icon.svg', 'icons/apple-touch-icon.png']) {
    assert.ok(b.files.includes(must), `${must} is in the list`);
  }
  // R2-APP-07: an icon only the manifest names is fetched by the browser at install, not precached on every first visit
  assert.ok(!b.files.includes('icons/icon-512.png'), 'the 512 px manifest icon is not precached');
  assert.ok(b.manifestIcons.includes('icons/icon-512.png'));
  // every module under src/ is reachable from the app: nothing ships uncached, nothing is dead
  const all = [];
  const walk = (dir) => { for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) { if (e.isDirectory()) walk(`${dir}/${e.name}`); else if (e.name.endsWith('.js')) all.push(`${dir}/${e.name}`); } };
  walk('src');
  const unlisted = all.filter((f) => !b.files.includes(f));
  assert.deepEqual(unlisted, [], 'every src/**/*.js file is in the offline list');
  assert.ok(!b.files.some((f) => f.startsWith('tools/') || f.startsWith('tests/') || f.startsWith('docs/')), 'no dev files ship');
  // the sums the worker checks are the SHA-256 of what ships (index.html as the tool writes it)
  b.files.forEach((f, i) => {
    if (f === 'sw-files.js') { assert.equal(b.sums[i], ''); return; }
    const bytes = f === 'index.html' ? Buffer.from(b.html, 'utf8') : readFileSync(join(ROOT, f));
    assert.equal(b.sums[i], createHash('sha256').update(bytes).digest('hex').slice(0, 12), `sum of ${f}`);
  });
  console.log(`# app: ${b.files.length} shipped files, ${(b.bytes / 1024).toFixed(0)} KB, version ${b.version}`);
});

test('index.html: one modulepreload per module the app imports, after the import map (R1-APP-08)', () => {
  const b = build();
  const html = text('index.html');
  const preloads = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(preloads, b.modules, 'the block is current: run `node tools/build-sw-list.mjs` after adding or removing a module');
  assert.equal(html, b.html);
  assert.ok(preloads.length > 150, `${preloads.length} modules preloaded`);
  assert.equal(new Set(preloads).size, preloads.length, 'no duplicates');
  for (const f of preloads) assert.ok(existsSync(join(ROOT, f)) && b.files.includes(f), `${f} ships`);
  for (const must of ['src/core/index.js', 'src/render/renderer.js', 'lib/three.module.js', 'lib/three.core.js', 'src/render/fx.js', 'src/render/venues/index.js']) {
    assert.ok(preloads.includes(must), `${must} is preloaded`);
  }
  assert.ok(!preloads.includes('src/app/main.js') && !preloads.includes('src/app/boot.js') && !preloads.includes('sw-files.js'), 'scripts are not preloaded');
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('rel="modulepreload"'), 'the import map comes before any module load');
  console.log(`# app: ${preloads.length} modules preloaded`);
});

test('index.html: the boot guard is a classic script that runs first (R1-APP-05)', () => {
  const html = text('index.html');
  const scripts = [...html.matchAll(/<script\b([^>]*)\bsrc="([^"]+)"/g)].map((m) => [m[2], /type="module"/.test(m[1])]);
  assert.deepEqual(scripts, [['src/app/boot.js', false], ['sw-files.js', false], ['src/app/main.js', true]]);
  const guard = text('src/app/boot.js');
  new vm.Script(guard, { filename: 'boot.js' });
  assert.ok(!/=>|\blet\b|\bconst\b|`|\bclass\b/.test(guard.replace(/\/\/.*$/gm, '')), 'old syntax only: it must run where the game cannot');
  assert.ok(/window\.__vlBoot\.started\(\)/.test(text('src/app/main.js').split('\n').slice(0, 30).join('\n')), 'main.js tells the guard it runs, first thing');
});

test('boot guard: a module load error, an early error from the site, or no progress shows #fatal; a started main.js silences it', () => {
  const guard = text('src/app/boot.js');
  const run = (withObserver) => {
    const timers = [];
    let observed = null;
    const listeners = [];
    const el = (tag) => ({ tagName: tag, hidden: true, textContent: '', children: [], parentNode: null, type: '',
      querySelector(sel) { return this[sel] || null; }, appendChild(c) { this.children.push(c); c.parentNode = this; },
      removeChild(c) { c.removed = true; }, addEventListener() {} });
    const fatal = el('DIV');
    fatal.h1 = el('H1');
    fatal.p = el('P');
    fatal.querySelector = (sel) => (sel === 'h1' ? fatal.h1 : sel === 'p' ? fatal.p : (sel === 'button' ? fatal.children[0] || null : null));
    const splash = el('DIV');
    splash.parentNode = { removeChild: (c) => { c.removed = true; } };
    let clock = 0;
    const win = {
      addEventListener: (type, fn) => listeners.push([type, fn]),
      performance: { now: () => clock },
    };
    const Observer = function (fn) { observed = fn; this.observe = () => {}; };
    if (withObserver) win.PerformanceObserver = Observer;
    const ctx = {
      window: win, performance: win.performance, location: { origin: 'https://x.test', reload() {} }, setTimeout: (fn, ms) => { timers.push([clock + ms, fn]); return timers.length; }, clearTimeout: () => {},
      // a browser with ES modules (`noModule` on a script element): boot.js tells a module-less one at once
      document: { getElementById: (id) => (id === 'fatal' ? fatal : id === 'splash' ? splash : null), createElement: (t) => Object.assign(el(t.toUpperCase()), t === 'script' ? { noModule: false } : {}) },
    };
    if (withObserver) ctx.PerformanceObserver = Observer;
    vm.createContext(ctx);
    vm.runInContext(guard, ctx);
    const advance = (ms) => { clock += ms; for (let i = 0; i < timers.length; i++) if (timers[i] && timers[i][0] <= clock) { const f = timers[i][1]; timers[i] = null; f(); } };
    const fire = (e) => { for (const [type, fn] of listeners) if (type === 'error') fn(e); };
    return { win, fatal, splash, advance, fire, download: () => observed && observed() };
  };
  // a module (or one of its imports) failed to load
  let g = run();
  g.fire({ target: { tagName: 'SCRIPT', type: 'module' } });
  assert.equal(g.fatal.hidden, false);
  assert.match(g.fatal.h1.textContent, /could not start/);
  assert.equal(g.splash.removed, true);
  assert.equal(g.fatal.children[0].textContent, 'Reload');
  // a link error of the graph ("does not provide an export named …") before main.js ran
  g = run();
  g.fire({ target: g.win, message: "SyntaxError: The requested module './loop.js' does not provide an export named 'VL_V2'", filename: 'https://x.test/src/app/main.js' });
  assert.equal(g.fatal.hidden, false);
  // another site's script error, or an image that failed, is not ours to judge
  g = run();
  g.fire({ target: g.win, message: 'boom', filename: 'chrome-extension://abc/x.js' });
  g.fire({ target: { tagName: 'IMG' } });
  assert.equal(g.fatal.hidden, true);
  // nothing for 15 s: the page never got going
  g.advance(15000);
  assert.equal(g.fatal.hidden, false);
  // a slow first visit that keeps downloading is still loading, not broken
  g = run(true);
  for (let t = 0; t < 40000; t += 2000) { g.download(); g.advance(2000); }
  assert.equal(g.fatal.hidden, true, 'files still arriving at 40 s');
  g.advance(5000);
  assert.equal(g.fatal.hidden, false, 'then 4 s of silence');
  // main.js started: errors and timeouts are main.js's business from then on
  g = run();
  g.win.__vlBoot.started();
  g.fire({ target: { tagName: 'SCRIPT', type: 'module' } });
  g.advance(60000);
  assert.equal(g.fatal.hidden, true);
  assert.equal(typeof g.win.__vlBoot.fatal, 'function');
});

test('index.html: import map, canvas, UI root, stylesheets, no inline handlers', () => {
  const html = text('index.html');
  assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'no inline event handlers');
  assert.ok(!/<script(?![^>]*\b(src|type="importmap"))[^>]*>/.test(html), 'no inline scripts besides the import map');
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(map.imports.three, './lib/three.module.js');
  for (const id of ['scene', 'hud', 'ui', 'splash', 'fatal']) assert.ok(new RegExp(`id="${id}"`).test(html), `#${id}`);
  assert.ok(/<canvas id="scene"/.test(html));
  for (const css of ['theme', 'components', 'modes', 'hud']) assert.ok(html.includes(`href="styles/${css}.css"`), `${css}.css is linked`);
  assert.ok(/<script type="module" src="src\/app\/main\.js">/.test(html));
  assert.ok(html.indexOf('src="sw-files.js"') < html.indexOf('src="src/app/main.js"'), 'the file list loads before the app');
  assert.ok(/viewport-fit=cover/.test(html) && /rel="manifest"/.test(html) && /apple-touch-icon/.test(html));
  assert.ok(!/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, '').replace(/xmlns="[^"]+"/g, '')), 'no external requests');
});

test('manifest and icons', () => {
  const man = JSON.parse(text('manifest.webmanifest'));
  const html = text('index.html');
  assert.equal(man.name, 'Voltline');
  assert.equal(man.start_url, './');
  assert.equal(man.scope, './');
  assert.ok(['fullscreen', 'standalone'].includes(man.display));
  assert.ok(man.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any') && man.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(man.icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512'));
  for (const icon of man.icons) {
    assert.ok(existsSync(join(ROOT, icon.src)), `${icon.src} exists`);
    if (icon.type === 'image/png') assert.deepEqual(pngSize(icon.src), icon.sizes.split('x').map(Number), `${icon.src} is ${icon.sizes}`);
  }
  assert.deepEqual(pngSize('icons/apple-touch-icon.png'), [180, 180]);
  // R2-APP-07: one file per size serves "any" and "maskable" (separate entries, no "any maskable", no byte copies)
  assert.ok(man.icons.every((i) => !/\s/.test(String(i.purpose || 'any'))), 'one purpose per entry');
  const maskable = man.icons.filter((i) => i.purpose === 'maskable');
  assert.ok(maskable.length >= 1 && maskable.every((i) => man.icons.some((a) => a.purpose === 'any' && a.src === i.src)), 'maskable entries reuse the "any" files');
  const pngs = readdirSync(join(ROOT, 'icons')).filter((f) => f.endsWith('.png'));
  const digests = pngs.map((f) => createHash('sha256').update(readFileSync(join(ROOT, 'icons', f))).digest('hex'));
  assert.equal(new Set(digests).size, pngs.length, `no two icon PNGs are byte-identical (${pngs.join(', ')})`);
  for (const f of pngs) {
    // FIX(release): the manifest's store screenshots live in icons/ too
    const used = man.icons.some((i) => i.src === `icons/${f}`) || (man.screenshots || []).some((i) => i.src === `icons/${f}`) || html.includes(`icons/${f}`);
    assert.ok(used, `icons/${f} is used by the manifest or index.html`);
  }
  // FIX(release): install-sheet screenshots exist, are as large as they say, and two or more are narrow (phone)
  const shots = man.screenshots || [];
  assert.ok(shots.filter((s) => s.form_factor === 'narrow').length >= 2, 'two or more narrow screenshots');
  for (const s of shots) {
    assert.ok(existsSync(join(ROOT, s.src)), `${s.src} exists`);
    assert.deepEqual(pngSize(s.src), s.sizes.split('x').map(Number), `${s.src} is ${s.sizes}`);
  }
  // the apple-touch-icon stays 24-bit RGB (colour type 2); the manifest PNGs may be palette images (type 3)
  assert.equal(readFileSync(join(ROOT, 'icons/apple-touch-icon.png'))[25], 2, 'apple-touch-icon is RGB');
  const svg = text('icons/icon.svg');
  assert.ok(svg.startsWith('<svg') && !/<image|href=/.test(svg), 'the icon is self-contained vector art');
});

test('optional modules: found through the file list, attached, and absent ones cost nothing', async () => {
  assert.equal(shippedFiles(), null);
  assert.equal(hasFile('src/render/fx.js'), false);
  assert.equal(hasFile('src/render/venues/index.js', true), true, 'without a list, modules known at integration time are assumed');
  globalThis.__VL_FILES = { version: 't', files: ['src/render/venues/index.js'] };
  try {
    assert.equal(hasFile('src/render/venues/index.js'), true);
    assert.equal(hasFile('src/render/fx.js'), false);
    const venues = {};
    const renderer = { registerVenue: (id, m) => { venues[id] = m; }, addSystem: () => {} };
    const report = await attachRenderPlugins(renderer);
    assert.deepEqual(report.loaded, ['venues']);
    assert.deepEqual(report.failed, []);
    assert.ok(report.absent.includes('fx') || existsSync(join(ROOT, 'src/render/fx.js')));
    assert.ok(Object.keys(venues).length >= 6, 'six venues registered');
    // a listed module that is broken is reported, not thrown
    globalThis.__VL_FILES.files.push('src/render/fx.js');
    const fx = RENDER_PLUGINS.find((p) => p.id === 'fx');
    assert.equal(fx.attach({}, { renderer }), 'no registerFx / installFx / createFx export');
    let added = 0;
    assert.equal(fx.attach({ createFx: () => ({ frame() {} }) }, { renderer: { addSystem: () => { added++; } } }), null);
    assert.equal(added, 1);
    let got = null;
    assert.equal(fx.attach({ registerFx: (r) => { got = r; } }, { renderer }), null);
    assert.equal(got, renderer);
  } finally {
    delete globalThis.__VL_FILES;
  }
});

test('URL switches; ?today= counts only with debug or shot (R1-APP-02)', () => {
  const f = parseFlags('?shot=1&track=T6R&venue=icecave&t=22.5&cam=overhead&car=glint&q=med');
  assert.deepEqual({ shot: f.shot, debug: f.debug, track: f.track, venue: f.venue, t: f.t, cam: f.cam, car: f.car, q: f.q },
    { shot: true, debug: false, track: 'T6R', venue: 'icecave', t: 22.5, cam: 'overhead', car: 'glint', q: 'med' });
  const d = parseFlags('?debug=1&cam=sideways&q=ultra&today=2026-12-24&nosw=1');
  assert.equal(d.debug, true);
  assert.equal(d.cam, 'chase');
  assert.equal(d.q, null);
  assert.equal(d.today, '2026-12-24');
  assert.equal(d.nosw, true);
  assert.equal(parseFlags('').shot, false);
  assert.equal(parseFlags('?today=tomorrow').today, null);
  // a shared link must not move a player's calendar
  assert.equal(parseFlags('?today=2099-01-01').today, null);
  assert.equal(parseFlags('?nosw=1&today=2099-01-01').today, null);
  assert.equal(parseFlags('?debug=0&today=2099-01-01').today, null);
  assert.equal(parseFlags('?shot=1&today=2099-01-01').today, '2099-01-01');
  assert.equal(parseFlags('?shot=1&cam=trackside').cam, 'trackside');
});

test('src/app: file sizes and storage keys', () => {
  for (const f of readdirSync(join(ROOT, 'src/app'))) {
    const src = text(`src/app/${f}`);
    assert.ok(src.split('\n').length <= 900, `${f} is under 900 lines`);
    for (const m of src.matchAll(/(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\(\s*'([^']+)'/g)) assert.ok(m[1].startsWith('voltline.'), `${f}: key ${m[1]}`);
    for (const m of src.matchAll(/'(voltline[^']*)'/g)) assert.ok(/^voltline[.-]/.test(m[1]), `${f}: ${m[1]}`);
  }
});
