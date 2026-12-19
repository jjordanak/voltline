// Voltline — boot guard. A CLASSIC script (not a module), loaded by index.html before everything else, in plain
// old syntax so that it runs on any browser, including one that cannot run the game at all.
//
// Everything the game does starts in src/app/main.js, a module. If that module graph cannot be fetched, linked or
// evaluated (a file missing from the network or the cache, a version mix, a browser without import maps), main.js
// never runs and nothing would ever replace the boot splash. This script shows the #fatal box:
//   - for good (an ERROR) when the browser cannot run modules at all, when a module script reports a load error
//     (the `error` event of a <script type="module">), or when an uncaught error from this site happens before
//     main.js has started (link and parse errors of the graph);
//   - as a GUESS (a STALL) when main.js has not started 15 s after the page began and nothing has finished
//     downloading for a while: 4 s when every module file of the page has arrived, 30 s while one of them (a
//     modulepreload, or main.js itself) is still on its way, since a slow first visit can go that long between two
//     finished files (R3-SE-03: a 24 s trickle of lib/three.core.js). A stall is only a guess: when main.js starts
//     after all, `started()` takes the box away again and brings the splash back (R1-APP-05).
// main.js calls `window.__vlBoot.started()` as its first statement and owns every failure after that (its own
// fatal(), which also uses `window.__vlBoot.fatal`, always an error).

(function () {
  'use strict';
  var START_MS = 15000;     // main.js should have started this long after the page began
  var QUIET_MS = 4000;      // ... else: nothing finished for this long, with every module file of the page arrived
  var STALL_MS = 30000;     // ... or for this long while one is still on its way
  var started = false;
  var shown = '';           // '' | 'stall' (a guess, undone when main.js starts) | 'error' (for good)
  var lastActivity = 0;
  var timer = 0;
  var ended = {};           // absolute URL -> true once its <link> / <script> reported load or error
  var now = function () { return window.performance && performance.now ? performance.now() : new Date().getTime(); };

  // The resource timing buffer (250 entries by default) must hold every file of the page: entries tell which module
  // files had already arrived before this script was running.
  try { if (window.performance && performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(1000); } catch (err) { /* keep the default */ }

  function feature(test) {
    try { return !!test(); } catch (err) { return false; }
  }
  // A browser that ignores <link rel="modulepreload"> never fetches those files: they are not "on their way".
  var canPreload = feature(function () { var l = document.createElement('link'); return l.relList && l.relList.supports && l.relList.supports('modulepreload'); });
  // A browser without ES modules ignores <script type="module"> entirely: nothing will ever happen.
  var hasModules = feature(function () { return 'noModule' in document.createElement('script'); });

  function show(kind, title, text, withReload) {
    var box = document.getElementById('fatal');
    if (!box) return;
    shown = kind;
    var h = box.querySelector('h1');
    var p = box.querySelector('p');
    if (h) h.textContent = title;
    if (p) p.textContent = text;
    var old = box.querySelector('button');
    if (withReload && !old) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Reload';
      b.addEventListener('click', function () { location.reload(); });
      box.appendChild(b);
    } else if (!withReload && old && old.parentNode) {
      old.parentNode.removeChild(old);
    }
    box.hidden = false;
    var splash = document.getElementById('splash');
    if (!splash) return;
    if (kind === 'stall') splash.hidden = true;          // kept: started() may bring it back
    else if (splash.parentNode) splash.parentNode.removeChild(splash);
  }

  // A stall that turned out to be a slow start: main.js runs, so the box goes and the splash is back until the title.
  function unstall() {
    if (shown !== 'stall') return;
    shown = '';
    var box = document.getElementById('fatal');
    if (box) box.hidden = true;
    var splash = document.getElementById('splash');
    if (splash) splash.hidden = false;
  }

  function cannotStart() {
    if (started || shown === 'error') return;
    show('error', 'Voltline could not start',
      'Part of the game did not load. Reload the page; if this keeps happening, update your browser ' +
      '(Voltline needs a current Chrome, Safari, Firefox or Edge).', true);
  }

  function stalled(waiting) {
    if (started || shown) return;
    if (waiting) {
      show('stall', 'Voltline is still loading',
        'The connection is slow or has stopped. The game starts by itself as soon as the download finishes; ' +
        'reload the page if nothing happens.', true);
    } else {
      show('stall', 'Voltline could not start',
        'The game did not start. Reload the page; if this keeps happening, update your browser ' +
        '(Voltline needs a current Chrome, Safari, Firefox or Edge).', true);
    }
  }

  function sameSite(file) {
    return !file || String(file).indexOf(location.origin) === 0;
  }

  function settled(el) {
    var t = el && el.tagName;
    if (t !== 'LINK' && t !== 'SCRIPT') return;
    var url = t === 'LINK' ? el.href : el.src;
    if (url) ended[url] = true;
    lastActivity = now();
  }

  // Capture phase: neither a script's nor a link's load / error event bubbles.
  window.addEventListener('error', function (e) {
    var t = e && e.target;
    if (t && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) settled(t);
    if (started || shown === 'error') return;
    if (t && t.tagName === 'SCRIPT') {
      if (t.type === 'module') cannotStart();
      return;
    }
    if (e && typeof e.message === 'string' && sameSite(e.filename)) cannotStart();
  }, true);
  window.addEventListener('load', function (e) { settled(e && e.target); }, true);

  // Downloads still arriving = still loading.
  try {
    if (window.PerformanceObserver) {
      new PerformanceObserver(function () { lastActivity = now(); }).observe({ type: 'resource', buffered: true });
    }
  } catch (err) { /* no observer: the load events above and the first timeout decide */ }

  function arrived(url) {
    if (!url || ended[url]) return true;
    try {
      return !(window.performance && performance.getEntriesByName) || performance.getEntriesByName(url).length > 0;
    } catch (err) { return true; }
  }

  /** How many module files of the page (modulepreloads, module scripts) are still on their way. */
  function outstanding() {
    if (!document.querySelectorAll) return 0;
    var n = 0;
    var i;
    var links = canPreload ? document.querySelectorAll('link[rel="modulepreload"]') : [];
    for (i = 0; i < links.length; i++) if (!arrived(links[i].href)) n++;
    var scripts = document.querySelectorAll('script[type="module"][src]');
    for (i = 0; i < scripts.length; i++) if (!arrived(scripts[i].src)) n++;
    return n;
  }

  function watch() {
    timer = 0;
    if (started || shown) return;
    var waiting = outstanding();
    if (now() - lastActivity < (waiting ? STALL_MS : QUIET_MS)) { timer = setTimeout(watch, 1000); return; }
    stalled(waiting > 0);
  }

  window.__vlBoot = {
    /** main.js runs: from here on it reports its own failures, and a stall box shown meanwhile goes away. */
    started: function () {
      started = true;
      if (timer) clearTimeout(timer);
      timer = 0;
      unstall();
    },
    /** Show the #fatal box for good (also used by main.js). */
    fatal: function (title, text, withReload) { show('error', title, text, withReload); },
    /** @returns {string} '' | 'stall' | 'error' (scripted checks) */
    state: function () { return shown; },
  };

  if (!hasModules) { cannotStart(); return; }
  timer = setTimeout(watch, Math.max(0, START_MS - now()));
}());
