// Voltline app — the session: every way a race starts and everything that happens until the results are on
// screen (SPEC §5 app/session). It turns a start spec into a plan (plans.js, plansModes.js), stages it (sim,
// AI drivers, ghost players, renderer views, HUD, audio), steps it from the fixed-step loop, and when the sim
// says DONE commits the RaceResult through meta and hands the breakdown to the UI.
//
// One run is "on stage" at a time, in one of three roles:
//   live    the player is racing: HUD, input, audio, storage writes held
//   parade  the race is over (or was quit): the same sim keeps rolling behind the results / menus
//   demo    an all-AI race behind the title screen (attract mode) and for ?shot=1
// The menus ask for a backdrop (`attract` | `showroom` | `track`); `showroom` uses renderer.showroom when a
// build has it and otherwise keeps a race on stage.
//
// Every dependency is injected, so the whole controller runs under `node --test` with fakes (tests/app).

import { DT, createRace } from '../core/index.js';
import { driversForRace, NEUTRAL_PERSONA } from '../core/ai/index.js';
import { createRecorder } from '../core/ghost/index.js';
import { createCoach } from '../ui/hud/coach.js';
import { createGhostSet } from './ghosts.js';
import { tutorialPlan, careerPlan, quickPlan, demoPlan } from './plans.js';
import { timeAttackPlan, dailyPlan, rankedPlan, ghostPlan, versusPlan, dailyRefStep, resumeRanked } from './plansModes.js';
import { renderCarsFor, hudConfigFor, makeViews, applyLayout, applyMotion, REDUCED_MOTION } from './raceView.js';

/** Sim seconds the finished race stays on screen (flag, position stamp) before the results appear. */
export const FINISH_HOLD_S = 2.0;
/** Skill of the bot that drives the player's car under `setBot(true)` and after a quit. */
export const BOT_SKILL = 0.92;
/** Fast-forward: the HUD is fed every this many ticks so that it never misses an event. */
const FF_HUD_TICKS = 12;
/** Attract mode: sim seconds between camera cuts. */
const DEMO_CUT_S = 13;
// FIX(fx): the trackside cameras of 04 §9.6 (src/render/cameras.js director) join the attract cycle; without the
// effects system (which runs the director) 'trackside' is replaced by 'far' in demoCut.
const DEMO_CAMERAS = ['far', 'trackside', 'chase', 'trackside', 'far', 'overhead'];
/** Sim seconds a finished race may keep parading behind the menus before a fresh demo race replaces it. */
const PARADE_MAX_S = 30;
/**
 * Menus (attract, results parade, the garage showroom while nobody drags it) are drawn at most this often (R1-APP-10:
 * mostly covered by screens, and players spend a long time there on battery). Races are drawn at display rate.
 */
export const MENU_FRAME_S = 1 / 30;
/** The showroom keeps the display rate this long after the last drag (the spin settles). */
const SHOWROOM_SETTLE_S = 1.0;
const COACH_STEPS = { hold: '1 / 3', corner: '2 / 3', lane: '3 / 3' };
const SOLO = { TA: true, EDGE: true, RUSH: true };

/**
 * Create the session controller.
 * @param {object} d dependencies
 * @param {object} d.meta src/meta namespace
 * @param {object} d.persist from createPersist
 * @param {object} d.renderer from createRenderer (loadRace, frame, setCamera, …)
 * @param {object} [d.audio] from createAudio
 * @param {object} d.ui from createUI
 * @param {object} d.hud from createHud
 * @param {object} d.input from createInput
 * @param {() => object} d.settings current settings
 * @param {() => string} d.today local day key
 * @param {(live: boolean) => void} [d.onLive] a race took / released the screen (wake lock)
 * @param {() => void} [d.beforeStart] called before any event is built (day roll, stale check)
 * @returns {object} the session (see the returned object)
 */
export function createSession(d) {
  const M = d.meta;
  const { persist, renderer, ui, hud, input } = d;
  const audio = d.audio || null;
  const env = {
    meta: M, persist, today: d.today, settings: d.settings,
    get ghosts() { return ui && ui.modes && ui.modes.ghosts ? ui.modes.ghosts : null; },
  };
  let run = null;
  let token = 0;
  let chain = Promise.resolve();
  let wanted = 'attract';
  let wantedParams = null;
  let inShowroom = false;
  let demoLoading = false;
  let liveStages = 0;            // live races being built or loaded: Start pressed, not on screen yet (R3-SE-05)
  let demoCount = 0;
  let botDefault = false;
  let cameraName = 'chase';
  let vs = null;                 // { spec, series } while a versus series is being played
  let frameNo = 0;
  const neutral = { throttle: false, lane: 0, boost: false };
  const delayed = { throttle: false, lane: 0, boost: false };
  const listeners = { end: [] };

  const safe = (fn, ...args) => { try { return fn(...args); } catch (e) { console.error(e); return undefined; } };

  // The renderer's documented extension point (addSystem → load(ctx)) hands out the camera rigs of the race on
  // stage. The app only needs them to snap the cameras after a fast-forward: the sim has jumped, the springs
  // must not spend the next second catching up.
  let rigs = null;
  if (renderer.addSystem) renderer.addSystem({ load(ctx) { rigs = ctx && ctx.rigs ? ctx.rigs : null; }, unload() { rigs = null; } });
  function snapCameras() {
    if (rigs) for (const rig of rigs) if (rig && rig.snap) rig.snap();
  }
  const sound = (call, arg) => { if (audio && audio[call]) safe(() => audio[call](arg)); };

  // Effects options that follow the settings. "Reduce flashing" scales every full-screen flash (fx forwards it to
  // the renderer's own GO / boost flashes: renderer.setFlashScale) and the spark-glow flicker; "Reduce motion"
  // thins the top-speed lines (the camera half of it is on the views: raceView.js applyMotion).
  let fxLines = null;                                       // fx's own top-speed-line gain, read once
  function applyFxSettings(s) {
    const flash = s && s.reduceFlash ? 0.3 : 1;
    const fx = renderer.fx;
    if (fx && fx.setOptions) {
      if (fxLines === null) fxLines = fx.options && typeof fx.options.topSpeedLines === 'number' ? fx.options.topSpeedLines : -1;
      const o = { flash };
      if (fxLines >= 0) o.topSpeedLines = fxLines * (s && s.reduceMotion ? REDUCED_MOTION.topSpeedLines : 1);
      safe(() => fx.setOptions(o));
    } else if (renderer.setFlashScale) safe(() => renderer.setFlashScale(flash));
  }

  function buildPlan(spec) {
    switch (spec.kind) {
      case 'tutorial': return tutorialPlan(env, spec);
      case 'career': return careerPlan(env, spec);
      case 'timeAttack':
      case 'ta': return timeAttackPlan(env, spec);
      case 'daily': return dailyPlan(env, countDailyAttempt(spec));
      case 'ranked': return rankedPlan(env, spec);
      case 'ghost': return ghostPlan(env, spec);
      case 'quick': return quickPlan(env, spec);
      case 'demo': return demoPlan(env, spec);
      default: throw new Error(`Unknown event kind "${spec.kind}"`);
    }
  }

  // The Daily card counts the attempt before it calls startEvent (`spec.attempt`); Retry and Restart do not,
  // so those are counted here (03 §6.3: every start is an attempt).
  function countDailyAttempt(spec) {
    if (spec.attempt !== undefined || !M.dailyAttemptStart) return spec;
    const out = safe(() => M.dailyAttemptStart(persist.save, d.today()));
    if (out && out.ok) {
      persist.write(out.save);
      return { ...spec, attempt: out.attempt === undefined ? true : out.attempt };
    }
    return spec;
  }

  // ---- staging ---------------------------------------------------------------------------------------------------------

  /**
   * Put a plan on stage. Loads are serialised; a newer request supersedes the ones still waiting.
   * @param {object} plan
   * @param {'live'|'demo'} role
   * @param {{ hud?: boolean, warm?: boolean, camera?: string, fixedCamera?: boolean }} [o]
   * @returns {Promise<object|null>} the run, or null when it was superseded
   */
  function stage(plan, role, o = {}) {
    const my = ++token;
    const old = run && run.role === 'live' ? run : null;
    if (old) old.paused = true;                               // the old race stops the moment a new one is asked for
    const job = chain.then(() => (my === token ? doStage(plan, role, o, my) : null));
    chain = job.catch(() => {
      // the new race could not be built: do not leave the old one frozen with no way out
      if (old && run === old && old.role === 'live') toParade(old);
      return null;
    });
    if (role === 'live') {
      liveStages++;
      const settle = () => { liveStages--; };
      job.then(settle, settle);
    }
    return job;
  }

  async function doStage(plan, role, o, my) {
    leaveShowroom();
    const race = createRace(plan.config);
    const live = role === 'live';
    const humans = [];
    race.config.cars.forEach((c, i) => { if (String(c.driver || '').indexOf('human') === 0) humans.push(i); });
    const solo = SOLO[race.mode] === true || race.config.cars.length === 1;
    const drivers = driversForRace(race, {
      human: () => (solo ? { kind: 'ref', variant: race.mode === 'EDGE' ? 'edge' : undefined }
        : { kind: 'ai', driverId: 'bot', skill: BOT_SKILL, persona: NEUTRAL_PERSONA }),
    });
    const ghostSet = createGhostSet(race.track, plan.ghosts || []);
    const focusIndex = humans.length ? humans[0] : Math.max(0, race.carIndex(plan.hud && plan.hud.focus !== undefined ? plan.hud.focus : race.carIds[0]));
    const r = {
      plan, role, race, track: race.track, drivers, humans, focusIndex, ghostSet,
      prev: null, cur: null, events: [], carry: [],
      paused: false, started: false, doneTick: -1, finished: false, presented: false, payload: null,
      bot: botDefault || !live, camera: o.camera || (live ? cameraName : 'far'), views: null, hudOn: false,
      recorder: null, coach: null, tips: !!(plan.opts && plan.opts.tips), cutAt: DEMO_CUT_S, cutIndex: 0,
      fixedCamera: !!o.fixedCamera, layoutDirty: false, resumeOnRestore: false,
      listener: humans.length > 1 ? humans.map((i) => race.carIds[i]) : race.carIds[focusIndex],
      startDelay: (plan.opts && plan.opts.startDelay) || null,
    };
    const showHud = live || !!o.hud;
    if (showHud) {
      hud.show(hudConfigFor(plan, race, { input: live ? input : null, settings: d.settings(), onPause: requestPause }));
      r.hudOn = true;
    } else hud.hide();
    const nViews = live && humans.length > 1 ? 2 : 1;
    r.views = makeViews(nViews, nViews > 1 ? humans.map((i) => race.carIds[i]) : [race.carIds[focusIndex]], r.camera, { reduceMotion: !!d.settings().reduceMotion });
    if (r.hudOn) applyLayout(r.views, hud.layout(), race.carIds);
    if (audio && live && audio.tick) safe(() => audio.tick(1.5));
    try {
      await renderer.loadRace({
        track: race.track, venueId: plan.venueId || race.track.venue, cars: renderCarsFor(plan, race, ghostSet),
        seed: plan.config.seed, views: r.views,
      });
    } catch (e) {
      loadFailed(r, my);
      throw e;
    }
    if (my !== token) return null;
    if (renderer.setCamera) for (let i = 0; i < nViews; i++) renderer.setCamera(null, i);
    if (renderer.setHud) renderer.setHud(showHud);            // the halo and lane chevrons on the road belong to the HUD
    applyFxSettings(d.settings());
    r.prev = race.snapshot();
    r.cur = r.prev;
    run = r;
    if (live) goLive(r, o);
    else if (audio) { sound('stopRace'); }
    return r;
  }

  // R2-APP-12: the renderer could not build the race. Its HUD was shown before the load (the views take their layout
  // from it) and must not stay over the menus, and the renderer has already unloaded whatever was on stage, so that
  // run cannot be drawn any more. A failed live start puts a fresh demo race behind the menus (the caller's error
  // path shows the toast); a failed demo leaves the stage empty rather than retrying in a loop.
  function loadFailed(r, my) {
    if (r.hudOn) {
      r.hudOn = false;
      safe(() => hud.hide());
      if (renderer.setHud) safe(() => renderer.setHud(false));
    }
    if (my !== token) return;                                 // a newer stage is on its way: it sets the stage up
    const old = run;
    if (old && old.role === 'live') toParade(old);            // what stage()'s catch would do; the scene is gone
    run = null;
    if (r.role === 'live') Promise.resolve().then(() => { if (!run && !demoLoading) applyBackdrop(); });
  }

  function goLive(r, o) {
    const plan = r.plan;
    if (plan.opts.record) r.recorder = createRecorder(r.track, { car: r.focusIndex });
    if (plan.opts.coach) {
      r.coach = createCoach({
        track: r.track, stats: r.race.stats[r.focusIndex], carIndex: r.focusIndex,
        onPrompt: (id, opts) => safe(() => ui.tutorial.prompt(id, { ...(opts || {}), step: COACH_STEPS[id] })),
        onHide: (id) => safe(() => ui.tutorial.hide(id)),
      });
    }
    if (plan.arm) safe(() => plan.arm());
    persist.hold(true);
    input.setEnabled(!r.bot);
    if (audio) {
      safe(() => audio.setRace && audio.setRace({ trackLength: r.track.L, cars: plan.cars.map((c) => ({ id: c.id, carId: c.carId })) }));
      safe(() => audio.setMusic({ venueId: plan.venueId || r.track.venue, state: 'race' }));
    }
    ui.showHud();
    if (o.warm !== false) frame(0, 0);          // compile shaders before the countdown clock starts
    if (d.onLive) safe(d.onLive, true);
  }

  // FIX(review-ui) R1-UI-06: the HUD's divider says which player held pause, so the sheet faces them.
  // R2-APP-01: in the finish hold the race is already scored: the pause button brings the results instead.
  function requestPause(player) {
    if (run && run.role === 'live' && run.finished) { api.pause(); return; }
    if (vs && ui.modes && ui.modes.versusPause) ui.modes.versusPause(player === 1 ? 1 : 0);
    else ui.pause();
  }

  const contextLost = () => !!(renderer.info && renderer.info.contextLost);

  // ---- the tick --------------------------------------------------------------------------------------------------------

  function humanInput(r, k, snap) {
    const inp = input.sample(k);
    const delay = r.startDelay ? r.startDelay[k] || 0 : 0;
    if (delay > 0 && snap.time < delay) {
      delayed.throttle = false;
      delayed.lane = inp.lane;
      delayed.boost = false;
      return delayed;
    }
    return inp;
  }

  function stepRun(r) {
    const race = r.race;
    const snap = race.snapshot();
    const inputs = r.drivers.inputs(snap);
    if (r.role === 'live' && !r.bot) {
      for (let k = 0; k < r.humans.length; k++) inputs[r.humans[k]] = r.finished ? neutral : humanInput(r, k, snap);
    }
    race.step(inputs);
    r.prev = r.cur;
    r.cur = race.snapshot();
    const ev = race.drainEvents();
    const me = r.focusIndex;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      r.events.push(e);
      if (r.role !== 'live') continue;
      if (e.type === 'go') {
        r.started = true;
        if (r.plan.go) safe(() => r.plan.go());
      } else if (r.tips && e.ci === me) {
        if (e.type === 'cellFilled' && e.cells >= 3) tip('boost');
        else if (e.type === 'draftEnter') tip('draft');
        else if (e.type === 'deslot') tip('deslot');
      } else if (r.tips && e.type === 'countdown' && e.n === 3) {
        if (race.mode === 'ELIM') tip('elimination');
        else if (race.mode === 'EDGE') tip('edge');
      }
      if (e.type === 'lap' && e.ci === me && !e.outLap && r.ghostSet.count) ghostBanner(r, e);
    }
    if (r.recorder) {
      const lap = r.recorder.push(r.cur, ev);
      if (lap && lap.ok) r.ghostSet.offerLap(lap, race.stats[me]);
    }
    if (r.ghostSet.count) r.ghostSet.tick(r.cur, ev, me);
    if (r.coach) r.coach.update(r.cur, ev);
    if (r.role === 'demo' && r.cur.time > r.cutAt && !r.fixedCamera) demoCut(r);
    if (race.state === 'DONE') {
      if (r.doneTick < 0) {
        r.doneTick = race.tick;
        if (r.role === 'live') finishLive(r);
      } else if (r.role === 'live' && !r.presented && (race.tick - r.doneTick) * DT >= (race.mode === 'ELIM' ? 0.8 : FINISH_HOLD_S)) {
        present(r);
      } else if (r.role !== 'live' && !r.fixedCamera && wanted !== 'track' && (race.tick - r.doneTick) * DT > PARADE_MAX_S) {
        ensureDemo(true);          // a finished race is a dull backdrop: put a fresh one on once the menus idle
      }
    }
  }

  function tip(id) {
    if (ui.tutorial && ui.tutorial.tip) safe(() => ui.tutorial.tip(id));
  }

  function ghostBanner(r, e) {
    const car = r.cur.cars[r.focusIndex];
    const lapTime = typeof e.time === 'number' && e.time > 0 && e.time < 3600 ? e.time : car.lastLap;
    const beaten = r.ghostSet.beatenBy(lapTime);
    if (!beaten.length || !hud.banner) return;
    const b = beaten[beaten.length - 1];
    safe(() => hud.banner({ text: 'Ghost beaten', sub: `${b.label} · −${b.margin.toFixed(3)}`, tone: 'green', duration: 1.8 }));
    sound('ui', 'ghost.beaten');
  }

  function demoCut(r) {
    r.cutAt = r.cur.time + DEMO_CUT_S;
    r.cutIndex = (r.cutIndex + 1) % DEMO_CAMERAS.length;
    r.camera = DEMO_CAMERAS[r.cutIndex];
    if (r.camera === 'trackside' && !renderer.fx) r.camera = 'far'; // FIX(fx)
    // follow whoever is leading, or a car in the pack on alternate cuts
    const order = r.cur.order || [];
    const pick = order.length ? order[r.cutIndex % 2 === 0 ? 0 : Math.min(order.length - 1, 2)] : 0;
    r.focusIndex = pick;
    r.views[0].carId = r.race.carIds[pick];
    r.views[0].camera = r.camera;
  }

  // ---- finishing -------------------------------------------------------------------------------------------------------

  function finishLive(r) {
    r.finished = true;
    input.setEnabled(false);
    if (r.recorder) {
      const lap = safe(() => r.recorder.flush());
      if (lap && lap.ok) r.ghostSet.offerLap(lap, r.race.stats[r.focusIndex]);
    }
    persist.hold(false);
    try {
      r.payload = r.plan.finish(r);
    } catch (e) {
      console.error(e);
      r.payload = r.plan.kind === 'versus' ? null : { result: r.race.result(r.focusIndex), commit: { ok: false, reason: 'bad_result' }, field: [], spec: r.plan.spec, title: r.plan.title };
    }
  }

  function present(r) {
    r.presented = true;
    toParade(r);
    sound('setMusic', { state: 'results' });
    for (const fn of listeners.end) safe(fn, r);
    if (r.plan.kind === 'versus') { afterVersusRace(r); return; }
    if (r.payload) ui.showResults(r.payload);
    else ui.showMenus();
  }

  function toParade(r) {
    if (r.role !== 'live') return;
    r.role = 'parade';
    r.bot = true;
    r.paused = false;
    r.camera = renderer.fx ? 'trackside' : 'far';             // FIX(fx): results backdrop = trackside cameras (04 §9.6)
    for (const v of r.views) v.camera = r.camera;
    r.ghostSet.stop();
    r.recorder = null;
    r.coach = null;
    input.setEnabled(false);
    hud.hide();
    r.hudOn = false;
    if (renderer.setHud) renderer.setHud(false);
    if (renderer.setBrakeMarker) renderer.setBrakeMarker(null);
    sound('stopRace');
    persist.hold(false);
    if (d.onLive) safe(d.onLive, false);
  }

  // ---- versus series (03 §7) ------------------------------------------------------------------------------------------

  async function playVersus(spec, series) {
    vs = { spec, series };
    const mine = vs;
    const plan = versusPlan(env, series, spec);
    const ready = ui.modes && ui.modes.versusReady ? await ui.modes.versusReady({ series, config: plan.config }) : true;
    if (vs !== mine) return;
    if (!ready) { vs = null; return; }
    await stage(plan, 'live');
  }

  async function afterVersusRace(r) {
    const mine = vs;
    if (!mine || !r.payload) { ui.showMenus(); return; }
    const race = r.payload;
    const series = M.versusSeries(mine.series, { winner: race.winner, positions: race.positions });
    mine.series = series;
    if (series.done) {
      const vc = M.versusCommit(series);
      if (vc) {
        const out = safe(() => M.commitResult(persist.save, vc.result, { today: d.today(), extra: vc.extra }));
        if (out && out.ok) persist.write(out.save);
      }
    }
    const choice = ui.modes && ui.modes.versusResult
      ? await ui.modes.versusResult({ series, race: { winner: race.winner, positions: race.positions, fieldSize: race.fieldSize, gap: race.gap, photo: race.photo } })
      : 'exit';
    if (vs !== mine) return;           // a rematch (the UI calls startEvent itself) or another start took over
    if (choice === 'next' && !series.done) { safe(() => playVersus(mine.spec, series).catch(reportError)); return; }
    vs = null;
  }

  function reportError(e) {
    console.error(e);
    safe(() => ui.hideVeil());
    safe(() => ui.toasts.push({ icon: 'info', accent: 'var(--vl-red)', title: 'Could not start', sub: String(e && e.message ? e.message : e), coins: 0 }));
    safe(() => ui.showMenus());
  }

  // ---- backdrops -------------------------------------------------------------------------------------------------------

  const hasShowroom = () => typeof renderer.showroom === 'function' && typeof renderer.showroomFrame === 'function';

  function currentLook() {
    const save = persist.save;
    const carId = (wantedParams && wantedParams.carId) || save.garage.current;
    let look = null;
    try { look = M.carLook ? M.carLook(save, carId) : null; } catch (e) { look = null; }
    return { carId, ...(look || {}) };
  }

  function leaveShowroom() {
    inShowroom = false;
  }

  function pickDemoTrack() {
    let top = 1;
    try { top = Math.max(1, M.highestLeague(persist.save) || 1); } catch (e) { top = 1; }
    const slots = M.SLOTS.filter((s) => s.league <= top).map((s) => s.slot);
    const day = Math.floor(Date.now() / 86400000);
    return slots[(day + demoCount) % slots.length] || 'T1';
  }

  function ensureDemo(force) {
    if (demoLoading) return;
    if (!force && run && run.role === 'demo') return;
    if (run && run.role === 'live') return;
    demoLoading = true;
    const spec = { kind: 'demo', track: pickDemoTrack(), seed: (Date.now() >>> 0) ^ (demoCount * 7919) };
    demoCount++;
    let job;
    try { job = stage(demoPlan(env, spec), 'demo'); } catch (e) { demoLoading = false; console.error(e); return; }
    job.catch((e) => console.error(e)).then(() => { demoLoading = false; });
  }

  function applyBackdrop() {
    if (run && run.role === 'live') return;
    sound('setMusic', wanted === 'track' ? { state: 'results' } : { venueId: 'menu', state: 'menu' });
    if (wanted === 'showroom' && hasShowroom()) {
      inShowroom = true;
      // FIX(fx): `fallback` — the garage has already put its own look on the stage (focus preset, silhouette, paint
      // preview) by the time its backdrop is applied; the saved car must not replace it (src/render/showroom.js).
      safe(() => renderer.showroom({ ...currentLook(), fallback: true }));
      return;
    }
    leaveShowroom();
    // Whatever race is on stage stays (no reload hitch on the way back to a menu); with nothing there, a demo.
    if (!run) ensureDemo(false);
  }

  // ---- frames ----------------------------------------------------------------------------------------------------------

  // Menu frame budget (MENU_FRAME_S): time owed since the last menu draw, and the last showroom drag.
  let menuOwed = 0;
  let sinceDrag = Infinity;
  const dragging = (drag) => !!drag && (!!drag.active || (drag.dx || 0) !== 0 || (drag.dy || 0) !== 0);

  /**
   * Draw one frame of whatever is on stage.
   * @param {number} alpha interpolation between the last two sim ticks
   * @param {number} realDt real seconds since the previous call
   * @param {{ loop?: boolean }} [o] loop: called by the display loop, so menus may skip frames (MENU_FRAME_S);
   *   direct calls (fast-forward, ?shot=1) always draw
   * @returns {void}
   */
  function frame(alpha, realDt, o) {
    frameNo++;
    const budgeted = !!(o && o.loop);
    if (inShowroom && hasShowroom()) {
      const drag = ui.modes && ui.modes.showroomDrag ? safe(() => ui.modes.showroomDrag()) : null;
      sinceDrag = dragging(drag) ? 0 : sinceDrag + realDt;
      if (budgeted && sinceDrag > SHOWROOM_SETTLE_S && !menuDue(realDt)) return;
      // FIX(fx): the garage's free area, so the car is framed clear of its panel (null elsewhere: 04 §9.9 framing)
      const rect = ui.modes && ui.modes.showroomRect ? safe(() => ui.modes.showroomRect()) : null;
      const dt = takeOwed(realDt);
      safe(() => renderer.showroomFrame(dt, drag || undefined, rect || undefined));
      return;
    }
    const r = run;
    if (!r || !r.cur) return;
    // R3-SE-13: the finish hold counts sim ticks, and no tick runs while the WebGL context is lost (canStep), so a
    // loss in the hold would freeze it over a black canvas. The race is scored already and the results screen is
    // DOM: it comes now, as for a pause in the hold (R2-APP-01).
    if (r.role === 'live' && r.finished && !r.presented && contextLost()) { present(r); return; }
    if (r.paused && frameNo % 4 !== 0) return;               // a paused scene is redrawn at a quarter of the rate
    const menu = budgeted && r.role !== 'live';
    if (menu && !menuDue(realDt)) return;                    // the race behind the menus: at most MENU_FRAME_S
    if (budgeted) realDt = takeOwed(realDt);
    if (r.hudOn && (frameNo % 30 === 0 || r.layoutDirty)) {
      applyLayout(r.views, hud.layout(), r.race.carIds);
      r.layoutDirty = false;
    }
    if (r.carry.length) {
      for (const e of r.carry) r.events.push(e);
      r.carry.length = 0;
    }
    const live = r.role === 'live';
    const me = r.cur.cars[r.focusIndex];
    if (live && renderer.setBrakeMarker && r.humans.length === 1) {
      const bp = d.settings().brakeMarker === true && hud.brakePoint ? hud.brakePoint(me, 0) : -1;
      renderer.setBrakeMarker(bp >= 0 ? { s: bp, d: me.d } : null);
    }
    const lostBefore = contextLost();
    renderer.frame({
      prev: r.ghostSet.count ? r.ghostSet.view(r.prev) : r.prev, cur: r.ghostSet.count ? r.ghostSet.view(r.cur) : r.cur,
      alpha: r.cur === r.prev ? 1 : alpha, events: r.events, realDt, views: r.views,
      idle: r.paused || menu, // FIX(review-render): throttled redraws (pause, menus) must not feed the quality governor
    });
    if (r.hudOn) hud.update(r.cur, r.events, r.ghostSet.count ? r.ghostSet.hud(r.cur, r.focusIndex) : undefined);
    if (live && audio && !r.paused) safe(() => audio.frame({ cur: r.cur, events: r.events, listenerCarId: r.listener, realDt }));
    r.events.length = 0;
    // R2-APP-02: Resume was pressed while the WebGL context was lost: the race goes on once a frame has been drawn
    if (r.resumeOnRestore && live && !lostBefore && !contextLost()) {
      r.resumeOnRestore = false;
      api.resume();
    }
  }

  // Menu frames: true when MENU_FRAME_S has passed since the last menu draw (a 4 ms margin keeps a 60 Hz display at
  // exactly every second frame). The owed time is handed to the renderer, so animation keeps real speed.
  function menuDue(realDt) {
    menuOwed += realDt > 0 ? realDt : 0;
    return menuOwed >= MENU_FRAME_S - 0.004;
  }
  function takeOwed(realDt) {
    const dt = menuOwed > realDt ? menuOwed : realDt;
    menuOwed = 0;
    return dt;
  }

  // Headless consumption of the event queue (fast-forward): the HUD sees everything, sound and picture do not.
  // A `deslot` whose car is still off the track is kept for the next real frame so that its tumble is drawn.
  function drainHeadless(r) {
    if (r.hudOn) hud.update(r.cur, r.events, r.ghostSet.count ? r.ghostSet.hud(r.cur, r.focusIndex) : undefined);
    for (const e of r.events) if (e.type === 'deslot') r.carry.push(e);
    for (let i = r.carry.length - 1; i >= 0; i--) {
      const c = r.cur.cars[r.carry[i].ci];
      if (!c || c.mode !== 'DESLOTTED') r.carry.splice(i, 1);
    }
    r.events.length = 0;
  }

  // ---- public ----------------------------------------------------------------------------------------------------------

  const api = {
    /** @returns {object|null} the run on stage: { plan, role, race, cur, … } */
    get run() { return run; },
    /** @returns {object|null} the race on stage (from createRace) */
    get race() { return run ? run.race : null; },
    /** @returns {boolean} a race with the player in it is on stage */
    get live() { return !!run && run.role === 'live'; },
    /** @returns {boolean} that race is paused */
    get paused() { return !!run && run.role === 'live' && run.paused; },
    /** @returns {boolean} that race is over and scored, its results not yet on screen (the finish hold) */
    get finished() { return !!run && run.role === 'live' && run.finished; },
    /** @returns {boolean} a race with the player in it is being built or loaded (Start pressed, not live yet) */
    get starting() { return liveStages > 0; },
    /** @returns {object|null} the versus series being played */
    get versus() { return vs; },
    stage,
    buildPlan,

    /**
     * Start an event (the UI's `app.startEvent`). Resolves once the race is on screen (versus: once the READY
     * screen is up). Throws an Error with a player-readable message when the event cannot start.
     * @param {object} spec { kind: 'tutorial'|'career'|'timeAttack'|'daily'|'ranked'|'ghost'|'versus'|'quick'|'demo', … }
     * @returns {Promise<boolean>}
     */
    async start(spec) {
      if (!spec || !spec.kind) return false;
      if (d.beforeStart) safe(d.beforeStart);
      if (run && run.role === 'live') toParade(run);
      if (spec.kind === 'versus') {
        const series = M.versusSeriesStart(persist.save, spec.setup);
        playVersus(spec, series).catch(reportError);
        return true;
      }
      vs = null;
      const plan = buildPlan(spec);
      const r = await stage(plan, spec.kind === 'demo' ? 'demo' : 'live', spec.kind === 'demo' ? { hud: !!spec.hud, camera: spec.cam } : {});
      return !!r;
    },

    /** One fixed sim tick (called by the loop). @returns {void} */
    tick() {
      const r = run;
      if (!r || r.paused) return;
      stepRun(r);
    },
    /**
     * Whether sim time may advance this frame. Never while the WebGL context is lost (R2-APP-02): nothing of the
     * race could be seen, whether the loss came during the race or before it went live.
     * @returns {boolean}
     */
    canStep() { return !!run && !run.paused && !inShowroom && !contextLost(); },
    frame,

    /**
     * Pause the live race (the UI opens the sheet). A race in its finish hold is already scored and cannot be
     * paused: its results come at once instead (R2-APP-01), and the caller must not open a pause sheet.
     * @returns {boolean} true when the race is paused (now or already), false when there is nothing to pause
     */
    pause() {
      const r = run;
      if (!r || r.role !== 'live') return false;
      if (r.finished) {
        if (!r.presented) present(r);
        return false;
      }
      if (r.paused) { r.resumeOnRestore = false; return true; }  // Resume was waiting for the picture: not any more
      r.paused = true;
      input.setEnabled(false);
      sound('setMusic', { state: 'paused' });
      persist.hold(false);
      if (d.onLive) safe(d.onLive, false);
      return true;
    },
    /**
     * Resume the paused race. While the WebGL context is lost the race stays paused and goes on by itself once the
     * context is back and a frame has been drawn (R2-APP-02); pausing again cancels that.
     * @returns {boolean} true when the race runs again now
     */
    resume() {
      const r = run;
      if (!r || r.role !== 'live' || !r.paused) return false;
      if (contextLost()) {
        if (!r.resumeOnRestore) {
          r.resumeOnRestore = true;
          safe(() => ui.toasts.push({ icon: 'info', accent: 'var(--vl-arc)', title: 'Restoring graphics', sub: 'The race goes on as soon as the picture is back', coins: 0 }));
        }
        return false;
      }
      r.resumeOnRestore = false;
      r.paused = false;
      persist.hold(true);
      input.setEnabled(!r.bot && !r.finished);
      sound('setMusic', { state: 'race' });
      if (d.onLive) safe(d.onLive, true);
      return true;
    },
    /**
     * Restart the live event (not in ranked). The unfinished run commits nothing. In the finish hold the run is
     * already scored: its results come instead (R2-APP-01; the results screen has Retry).
     * @returns {Promise<boolean>}
     */
    async restart() {
      const r = run;
      if (!r || r.role !== 'live' || !r.plan.opts.restart) return false;
      if (r.finished) { if (!r.presented) present(r); return false; }
      safe(() => ui.showVeil('Restarting'));
      try {
        const plan = r.plan.kind === 'versus' && vs ? versusPlan(env, vs.series, vs.spec) : buildPlan({ ...r.plan.spec, attempt: undefined });
        persist.hold(false);
        await stage(plan, 'live');
        return true;
      } catch (e) {
        reportError(e);
        return false;
      }
    },
    /**
     * Quit the live event: nothing is committed (a started ranked race is forfeited). The sim keeps running
     * behind the menus with a bot in the player's car. A run in its finish hold is already scored: its results
     * come instead (R2-APP-01).
     * @returns {void}
     */
    quit() {
      const r = run;
      if (!r || r.role !== 'live') return;
      if (r.finished) { if (!r.presented) present(r); return; }
      if (r.plan.opts.ranked) safe(() => (r.started ? r.plan.forfeit() : r.plan.disarm()));
      vs = null;
      toParade(r);
      safe(() => ui.tutorial.hide());
      sound('setMusic', { venueId: 'menu', state: 'menu' });
    },
    /**
     * Forfeit a ranked race from the pause menu (03 §3.4).
     * @returns {{ ok: boolean, summary: object|null }}
     */
    forfeit() {
      const r = run;
      if (!r || r.role !== 'live' || !r.plan.opts.ranked || r.finished) { api.quit(); return { ok: false, summary: null }; }
      let out = { ok: true, summary: null };
      if (r.started) out = safe(() => r.plan.forfeit()) || { ok: false, summary: null };
      else safe(() => r.plan.disarm());
      toParade(r);
      sound('setMusic', { venueId: 'menu', state: 'menu' });
      return out;
    },

    /**
     * What the menus want behind them.
     * @param {'attract'|'showroom'|'track'|string} name
     * @param {object} [params]
     * @returns {void}
     */
    setBackdrop(name, params) {
      wanted = name === 'showroom' || name === 'track' ? name : 'attract';
      wantedParams = params || null;
      applyBackdrop();
    },

    /**
     * The bot drives the player's car(s) (debug, smoke test). Applies to this and to later races.
     * @param {boolean} on
     * @returns {void}
     */
    setBot(on) {
      botDefault = !!on;
      if (run && run.role === 'live') {
        run.bot = botDefault;
        input.setEnabled(!run.bot && !run.paused && !run.finished);
      }
    },
    /**
     * Camera of the player's view: 'chase' | 'far' | 'overhead' (and any mode a later build adds).
     * @param {string} name
     * @param {{ fixed?: boolean }} [o] fixed: the attract mode stops cutting between cameras
     * @returns {void}
     */
    setCamera(name, o = {}) {
      cameraName = name || 'chase';
      if (!run) return;
      run.camera = cameraName;
      for (const v of run.views) v.camera = cameraName;
      if (o.fixed) run.fixedCamera = true;
    },
    /**
     * Step the sim on stage without rendering (debug, smoke test, ?shot=1). Ignores pause.
     * @param {number} seconds sim seconds
     * @returns {{ ticks: number, time: number, state: string }|null}
     */
    fastForward(seconds) {
      const r = run;
      if (!r) return null;
      const n = Math.max(0, Math.round(seconds / DT));
      let done = 0;
      for (let i = 0; i < n && run === r; i++) {
        stepRun(r);
        done++;
        if (i % FF_HUD_TICKS === FF_HUD_TICKS - 1) drainHeadless(r);
      }
      drainHeadless(r);
      snapCameras();
      return { ticks: done, time: r.race.time, state: r.race.state };
    },

    /** The HUD or the canvas changed size. @returns {void} */
    resize() {
      if (run) run.layoutDirty = true;
    },
    /**
     * Settings changed: input options now, HUD options by rebuilding the HUD of a live race.
     * @param {object} s all settings
     * @param {object} [before] the settings before the change
     * @returns {void}
     */
    applySettings(s, before) {
      input.setOptions({ haptics: s.haptics !== false, buttons: s.touchButtons !== false, leftHanded: !!s.leftHanded, sensitivity: s.sensitivity > 0 ? s.sensitivity : 1 });
      const r = run;
      // Camera and effects follow at once, live race or not (the pause sheet has a Settings button).
      const changed = (k) => !before || !!s[k] !== !!before[k];
      if (r && r.views && changed('reduceMotion')) applyMotion(r.views, !!s.reduceMotion);
      if (changed('reduceFlash') || changed('reduceMotion')) applyFxSettings(s);
      if (!r || r.role !== 'live' || !before) return;
      const keys = ['touchButtons', 'leftHanded', 'reduceFlash', 'highContrast', 'brakeCue'];
      if (keys.some((k) => !!s[k] !== !!before[k])) {
        hud.show(hudConfigFor(r.plan, r.race, { input, settings: s, onPause: requestPause }));
        r.layoutDirty = true;
      }
    },

    /**
     * The Daily's REF block for the Daily card, computed in slices (one REF run per timer turn: an Edge Run day
     * needs DAILY_EDGE_RUNS of them, R2-APP-03) so the card stays responsive while it shows "surveying".
     * @param {string} dayKey
     * @returns {Promise<object|null>}
     */
    dailyRef(dayKey) {
      return new Promise((resolve) => {
        const slice = () => {
          const out = safe(() => dailyRefStep(env, dayKey));
          if (!out || out.done) resolve(out && out.ref ? out.ref : null);
          else setTimeout(slice, 0);
        };
        setTimeout(slice, 0);
      });
    },
    /** A pending ranked race found at boot. @returns {{ action: string, summary: object|null }|null} */
    resumeRanked() { return resumeRanked(env); },

    /**
     * Subscribe to 'end' (a live race was presented: results are on screen).
     * @param {'end'} evt
     * @param {(run: object) => void} fn
     * @returns {void}
     */
    on(evt, fn) { if (listeners[evt]) listeners[evt].push(fn); },
  };
  return api;
}
