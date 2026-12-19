// Voltline app — the debug and screenshot contract of SPEC §6.
//
//   ?debug=1   window.__vl = { app, meta, race, renderer, info, ready, start(spec), fastForward(seconds), setBot(on),
//              setCamera(name), grant({ coins, stars, unlockAll }), goto(screen) }  plus state(), session, ui, hud,
//              persist, loop, audio, plugins, errors
//   ?shot=1&track=<slot|layout id>&venue=<id>&t=<race seconds>&cam=chase|far|overhead|trackside&car=<carId>&q=low|med|high
//              boots straight into an all-AI race, fast-forwards the sim to `t` (seconds since GO; negative = during
//              the countdown) without rendering, renders `frames` (3) frames whose render time comes from sim time
//              only, then sets window.__vl.ready = true. The same URL gives the same picture.
//              Extras: seed=<n> cars=<1..6> hud=1 (the race HUD over the picture, animations off) frames=<n>
//
// Other switches read here: nosw=1 (no service worker; unregisters one that exists), today=YYYY-MM-DD (the app's
// calendar date, for testing day rolls and Daily Challenges). `today` counts ONLY together with debug=1 or shot=1
// (a shared link must not move a player's calendar), and then the app runs on an in-memory copy of the stored save
// (src/app/persist.js `sandboxStorage`): nothing of the test date ever reaches localStorage.

const CAMS = ['chase', 'far', 'overhead', 'trackside'];
const QUALITIES = ['low', 'med', 'high', 'auto'];

/**
 * Parse the app's URL switches.
 * @param {string} search location.search
 * @returns {{ debug: boolean, shot: boolean, nosw: boolean, today: string|null, track: string, venue: string,
 *   t: number, cam: string, car: string, q: string|null, seed: number, cars: number, hud: boolean, frames: number }}
 */
export function parseFlags(search) {
  const p = new URLSearchParams(search || '');
  const on = (k) => p.has(k) && p.get(k) !== '0' && p.get(k) !== 'false';
  const num = (k, dflt) => (p.has(k) && p.get(k) !== '' && Number.isFinite(Number(p.get(k))) ? Number(p.get(k)) : dflt);
  const cam = p.get('cam');
  const q = p.get('q');
  const today = p.get('today');
  const debug = on('debug');
  const shot = on('shot');
  return {
    debug,
    shot,
    nosw: on('nosw'),
    today: (debug || shot) && today && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : null,
    track: p.get('track') || 'T1',
    venue: p.get('venue') || '',
    t: num('t', 12),
    cam: CAMS.includes(cam) ? cam : 'chase',
    car: p.get('car') || '',
    q: QUALITIES.includes(q) ? q : null,
    seed: Math.max(0, Math.floor(num('seed', 1))) >>> 0,
    cars: Math.max(1, Math.min(6, Math.round(num('cars', 6)))),
    hud: on('hud'),
    frames: Math.max(1, Math.min(10, Math.round(num('frames', 3)))),
  };
}

/**
 * Install `window.__vl`.
 * @param {object} c { app, meta, session, ui, hud, persist, loop, renderer, audio, plugins, today, errors }
 * @returns {object} the __vl object
 */
export function installDebug(c) {
  const { session, ui, persist, renderer, meta } = c;
  const vl = (typeof window !== 'undefined' && window.__vl) || {};
  Object.assign(vl, {
    app: c.app, meta, renderer, info: renderer ? renderer.info : null, ready: false,
    session, ui, hud: c.hud, persist, loop: c.loop, audio: c.audio, plugins: c.plugins, errors: c.errors || [],

    /**
     * Start any event the menus can start (through the UI, so Retry and the pause sheet know it).
     * @param {object} spec { kind: 'tutorial' | 'career' | 'timeAttack' | 'daily' | 'ranked' | 'ghost' | 'versus' | 'quick', … }
     * @returns {Promise<boolean>}
     */
    start(spec) { return ui.startEvent(spec); },
    /**
     * Step the sim on stage without rendering, then draw one frame.
     * @param {number} seconds sim seconds
     * @returns {{ ticks: number, time: number, state: string }|null}
     */
    fastForward(seconds) {
      const out = session.fastForward(Number(seconds) || 0);
      session.frame(1, 1 / 60);
      return out;
    },
    /** @param {boolean} on the bot drives the player's car */
    setBot(on) { session.setBot(on !== false); return on !== false; },
    /** @param {string} name chase | far | overhead (and any camera a later build adds) */
    setCamera(name) { session.setCamera(name, { fixed: true }); return name; },
    /**
     * Hand out progress without racing (meta.debugGrant).
     * @param {{ coins?: number, stars?: number, unlockAll?: boolean }} what
     * @returns {{ coins: number, stars: number }}
     */
    grant(what) {
      persist.write(meta.debugGrant(persist.save, what || {}, c.today()));
      ui.refresh();
      return { coins: persist.save.wallet.coins, stars: meta.totalStars(persist.save) };
    },
    /**
     * Open a menu screen.
     * @param {string} screen 'title' | 'home' | any registered screen name
     * @param {object} [params]
     * @returns {string}
     */
    goto(screen, params) {
      if (session.live) session.quit();
      if (screen === 'title') ui.showTitle();
      else if (screen === 'home' || !screen) ui.showHome();
      else { ui.showMenus(); ui.go(screen, params || {}); }
      return ui.current() ? ui.current().name : '';
    },
    /**
     * A JSON-able summary for scripted checks.
     * @returns {object}
     */
    state() {
      const r = session.run;
      const cur = r && r.cur;
      const me = cur ? cur.cars[r.focusIndex] : null;
      const save = persist.save;
      const top = ui.current();
      return {
        mode: ui.mode, screen: top ? top.name : null, live: session.live, paused: session.paused, role: r ? r.role : null,
        kind: r ? r.plan.kind : null, raceState: cur ? cur.state : null, time: cur ? Math.round(cur.time * 1000) / 1000 : null,
        pos: me ? me.pos : null, lap: me ? me.lapsDone : null, v: me ? Math.round(me.v * 10) / 10 : null,
        cars: cur ? cur.cars.length : 0, trackId: r ? r.track.id : null, venue: renderer && renderer.info ? renderer.info.venue : null,
        coins: save.wallet.coins, stars: meta.totalStars(save), rev: save.rev, tutorialDone: save.tutorial.done,
        hudShown: !!(c.hud && c.hud.root && !c.hud.root.hidden), fps: renderer && renderer.info ? renderer.info.fps : 0,
        tier: renderer && renderer.info ? renderer.info.tier : null, frames: c.loop ? c.loop.stats.frames : 0,
        steps: c.loop ? c.loop.stats.steps : 0, plugins: c.plugins ? { loaded: c.plugins.loaded, absent: c.plugins.absent, failed: c.plugins.failed } : null,
        errors: (c.errors || []).slice(0, 5),
      };
    },
  });
  // `race` is whatever is on stage right now
  Object.defineProperty(vl, 'race', { configurable: true, enumerable: true, get: () => session.race });
  if (typeof window !== 'undefined') window.__vl = vl;
  return vl;
}

/**
 * The ?shot=1 flow (SPEC §6). The frame loop must not be running.
 * @param {object} c { session, renderer, hud } as for installDebug
 * @param {object} flags from parseFlags
 * @returns {Promise<object>} { track, venue, time, frames }
 */
export async function runShot(c, flags) {
  const { session, renderer } = c;
  if (typeof document !== 'undefined') document.documentElement.classList.add('vl-shot');
  renderer.setQuality(flags.q && flags.q !== 'auto' ? flags.q : 'high');
  let plan;
  const spec = { kind: 'demo', track: flags.track, venue: flags.venue || undefined, car: flags.car || undefined, seed: flags.seed, cars: flags.cars };
  try {
    plan = session.buildPlan(spec);
  } catch (e) {
    console.warn(`[voltline] ${e.message}; using T1`);
    plan = session.buildPlan({ ...spec, track: 'T1' });
  }
  const r = await session.stage(plan, 'demo', { hud: flags.hud, camera: flags.cam, fixedCamera: true });
  if (!r) throw new Error('shot: the race did not load');
  // t is race time: the sim starts 3 s before GO
  const lead = -r.race.time;
  session.fastForward(Math.max(0, flags.t + lead));
  for (let i = 0; i < flags.frames; i++) session.frame(1, 1 / 60);
  return { track: r.track.id, venue: renderer.info.venue, time: r.race.time, frames: flags.frames };
}
