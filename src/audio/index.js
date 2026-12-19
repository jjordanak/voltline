// Voltline audio — public surface (SPEC §5):
//
//   const audio = createAudio();
//   audio.unlock()                       call from any user gesture; creates and resumes the AudioContext
//   audio.frame({ cur, events, listenerCarId, realDt })   once per rendered frame while a race is on screen
//   audio.ui(name, opts)                 interface sound (uisfx.js lists the names; unknown names are ignored)
//   audio.stinger(name, opts)            reward stinger, ducks the music
//   audio.setMusic({ venueId, intensity, state })
//   audio.setVolumes({ master, music, sfx })               0..1 each; music 0 = music off, master 0 = suspended
//   audio.suspend() / audio.resume()
//   audio.voiced(name)                   whether stinger `name` already played in this race (results screen)
//
// Music `state`: 'menu' | 'grid' | 'racing' | 'final' | 'results' | 'paused' | 'off', or 'race' = automatic: frame()
// then derives grid / racing / final / results from the snapshot and the `finalLap` event, and the intensity from
// the listener's position (and the countdown clock on the grid). `venueId` is one of the six venues, or 'menu'.
//
// Nothing here touches Web Audio before unlock(). The context is suspended while the page is hidden and after
// suspend(); both ramp the output to zero first. Sim events of 01 §15.4 are turned into sound in frame(): the UI
// must not also call ui('race.go') and friends for them (harmless if it does: those cues are rate-limited).

import { createEngine, clamp, CAPS } from './engine.js';
import { createMotors } from './motor.js';
import { createCarFx } from './carfx.js';
import { createSfx } from './sfx.js';
import { createUiSfx, GHOST_MERGE } from './uisfx.js';
import { createMusic } from './music.js';
import { createAmbience } from './ambience.js';

const RACE_STATES = { race: 1, grid: 1, racing: 1, final: 1, results: 1 };
/** The race hooks of 03 §8.9 that are race sounds (sfx.js) rather than interface sounds; `ui(name)` accepts them. */
const RACE_HOOKS = Object.freeze({
  'race.lights': 'beep', 'race.go': 'go', 'race.launchPerfect': 'launchPerfect', 'race.wheelspin': 'wheelspin',
  'race.positionUp': 'positionUp', 'race.positionDown': 'positionDown', 'race.finalLap': 'finalLap',
  'race.elimOut': 'elimOut', 'race.lap': 'lap',
});
/** Lap figures: a ghost-beaten stinger in the same moment plays instead of them (R2-AUDIO-01), hooks included. */
const FIGURES = Object.freeze({ lap: 1, finalLap: 1, finishLine: 1 });
const SELF = Object.freeze({ att: 1, pan: 0, doppler: 1, dist: 0 });
const NOWHERE = Object.freeze({ att: 0, pan: 0, doppler: 1, dist: 1e9 });
/**
 * Sim seconds a change of the listener's position may wait for the overtake that explains it before it is voiced on
 * its own (R1-AUDIO-03). The sim ranks by progress, so the `position` event fires the moment two cars are level and
 * the `overtake` event once one is 2 m clear; side-by-side cars flip the rank back and forth in between.
 */
export const POSITION_SETTLE = 2;
/** Modes with a single real car (01 §13): their finish is a neutral cue, the results screen voices the medal. */
const SOLO_MODES = Object.freeze({ TA: 1, EDGE: 1, RUSH: 1 });
/** A timed mode's last phase (Edge Run, Overtake Rush): the clock at or under this many seconds (music `final`). */
const LAST_SECONDS = 15;
/**
 * Sim seconds a same-lane push may follow the previous one of the same pair and still be the same contact
 * (R2-AUDIO-07). The sim reports a sustained push every PUSH_EVENT_INTERVAL (0.5 s) per pair; the first one plays
 * the push one-shot, the rest keep the listener's contact-scrape loop going (carfx.js) until they stop coming.
 */
export const PUSH_HOLD = 0.65;

/**
 * True in the last LAST_SECONDS of a timed mode (Edge Run, Overtake Rush): the clock counts down from `duration`.
 * @param {object} cur snapshot
 * @returns {boolean}
 */
function inLastSeconds(cur) {
  return cur.duration > 0 && typeof cur.clock === 'number' && cur.clock > 0 && cur.clock <= LAST_SECONDS;
}

/**
 * Create the audio system.
 * @param {{ context?: BaseAudioContext, tap?: boolean, autoUnlock?: boolean }} [opts]
 *   context: use this context instead of creating one on unlock() (the offline check passes an OfflineAudioContext);
 *   tap: with a 4-channel offline context, also write the pre-limiter sum to channels 2-3;
 *   autoUnlock: listen for the first pointer / key gesture on window and unlock then (default true in a browser).
 * @returns {object} audio: unlock, frame, ui, stinger, setMusic, setVolumes, suspend, resume, plus setRace, tick,
 *   info, trim, dispose and the internals under `_`
 */
export function createAudio(opts = {}) {
  const eng = createEngine();
  const motors = createMotors(eng);
  const carfx = createCarFx(eng);
  const sfx = createSfx(eng);
  const uis = createUiSfx(eng, sfx);
  const music = createMusic(eng);
  const amb = createAmbience(eng);

  const want = { venueId: 'menu', state: 'off', intensity: 0.6 };
  // lastCue: the last-15-seconds cue of a timed mode has been played (or let pass) this run (R2-AUDIO-04).
  const auto = { phase: 'grid', k: 0, finalLap: false, lastTime: -1e9, lastCue: false };
  // Same-lane pushes: sim time of the last push event per pair (rear|front), and per listener slot the sim time the
  // contact-scrape loop holds until and its level (R2-AUDIO-07).
  const pushPairs = new Map();
  const scrape = [{ until: -1e9, k: 0 }, { until: -1e9, k: 0 }];
  // The listener's position as last announced by a tone, and since when (sim time) the real one has differed from
  // it in the same direction (R1-AUDIO-03).
  const posVoice = { voiced: 0, since: -1, dir: 0 };
  // Facts about the current frame that the event handlers need.
  const cue = { posTones: false, solo: false };
  const hasDoc = typeof document !== 'undefined';
  const hasWin = typeof window !== 'undefined';
  let owned = false;
  let offline = false;
  let disposed = false;
  let userSuspended = false;
  let hidden = hasDoc ? !!document.hidden : false;
  let timer = null;
  let suspendTimer = null;
  let raceLive = false;
  let lastFrameWall = 0;
  let lastFrameCtx = -1;
  let trackLength = 0;
  let inferredLength = 0;
  let warned = false;

  const wall = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // ---- music and ambience wiring -----------------------------------------------------------------------------------
  function applyMusic(o, prevState, venueChanged) {
    if (!eng.ready) return;
    const st = want.state;
    if (st === 'race') {
      if (prevState !== 'race' || venueChanged) {
        auto.phase = 'grid';
        auto.k = 0;
        auto.finalLap = false;
        music.set({ venueId: want.venueId, state: 'grid', intensity: 0 });
      } else {
        music.set({ state: auto.phase });
      }
    } else {
      music.set({ venueId: want.venueId, state: st, intensity: want.intensity });
    }
    const key = music.key();
    sfx.setKey(key.root, key.penta);
    if (st !== 'paused') amb.set({ venueId: want.venueId, level: RACE_STATES[st] ? 1 : 0 });
  }

  /**
   * Choose the song (venue), the music state and the intensity. Any subset of the keys may be given.
   * @param {{ venueId?: string, intensity?: number, state?: string }} o
   */
  function setMusic(o = {}) {
    const prev = want.state;
    const venueChanged = o.venueId !== undefined && o.venueId !== want.venueId;
    if (o.venueId !== undefined) want.venueId = o.venueId;
    if (typeof o.intensity === 'number' && isFinite(o.intensity)) want.intensity = clamp(o.intensity, 0, 1);
    if (o.state === 'paused') {
      if (eng.ready) music.set({ state: 'paused' });
      want.paused = true;
      return;
    }
    if (o.state !== undefined) want.state = o.state;
    want.paused = false;
    applyMusic(o, prev, venueChanged);
  }

  // ---- context lifecycle -------------------------------------------------------------------------------------------
  function tick(lookahead) {
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    music.tick(now, lookahead);
    amb.tick(now, lookahead);
    eng.prune(now);
    if (raceLive && !offline && wall() - lastFrameWall > 300) {
      // The race stopped feeding frames (pause, results, a stalled tab): no car may keep droning.
      motors.silence();
      carfx.silence();
      raceLive = false;
    }
    if (!raceLive) {
      motors.idle(now);
      carfx.idle(now);
      eng.edgeDuck(0);
    }
  }

  function startTimer() {
    if (timer === null && !offline && !disposed) timer = setInterval(tick, 50);
  }
  function stopTimer() {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function onReady() {
    offline = typeof eng.ctx.startRendering === 'function';
    const prev = want.state;
    if (want.state !== 'off') applyMusic({}, prev === 'race' ? 'off' : prev, true);
    if (want.paused) music.set({ state: 'paused' });
  }

  /**
   * Whether the context should be running: not suspended by the app, the page visible, and the master volume up.
   * Master 0 suspends the context like a hidden page does, so a silent output costs nothing (R2-AUDIO-05).
   */
  const shouldRun = () => !userSuspended && !hidden && eng.volumes.master > 0;

  function applyRunState() {
    if (!eng.ready || offline || disposed) return;
    const ctx = eng.ctx;
    if (suspendTimer !== null) clearTimeout(suspendTimer);
    suspendTimer = null;
    if (!shouldRun()) {
      stopTimer();
      if (ctx.state === 'running') {
        eng.fadeMaster(false);
        motors.silence();
        carfx.silence();
        raceLive = false;
        suspendTimer = setTimeout(() => {
          suspendTimer = null;
          if (!shouldRun() && ctx.state === 'running') ctx.suspend().catch(() => {});
        }, 70);
      }
      return;
    }
    const go = () => {
      if (!shouldRun() || disposed) return;
      eng.fadeMaster(true);
      startTimer();
    };
    if (ctx.state !== 'running') ctx.resume().then(go, () => {});
    else go();
  }

  /**
   * Create (first call) and resume the AudioContext. Must be called from a user gesture; safe to call on every one.
   * @returns {Promise<boolean>} true when the context is running
   */
  function unlock() {
    if (disposed) return Promise.resolve(false);
    if (!eng.ready) {
      const AC = hasWin ? window.AudioContext || window.webkitAudioContext : null;
      if (!AC) return Promise.resolve(false);
      let ctx;
      try {
        ctx = new AC({ latencyHint: 'interactive' });
      } catch (err) {
        try {
          ctx = new AC();
        } catch (err2) {
          return Promise.resolve(false);
        }
      }
      owned = true;
      eng.attach(ctx);
      onReady();
    }
    const ctx = eng.ctx;
    if (offline) return Promise.resolve(true);
    try {
      // Older iOS only unlocks when a source is started inside the gesture.
      const b = ctx.createBufferSource();
      b.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      b.connect(ctx.destination);
      b.start(0);
    } catch (err) {
      // not fatal
    }
    if (!shouldRun()) {
      // Created inside the gesture (that is what unlocks it on iOS), but suspended, hidden or at master 0: it waits
      // suspended until resume(), the page coming back or the master volume going up.
      applyRunState();
      return Promise.resolve(false);
    }
    if (ctx.state === 'running') {
      startTimer();
      return Promise.resolve(true);
    }
    return ctx.resume().then(
      () => {
        if (shouldRun()) {
          eng.fadeMaster(true);
          startTimer();
        }
        return ctx.state === 'running';
      },
      () => false,
    );
  }

  /**
   * User volumes, 0..1 each (square-law taper, engine.js volumeGains). Music 0 takes the music graph off the bus and
   * stops scheduling it; master 0 suspends the context; raising either brings it back (R2-AUDIO-05).
   * @param {{ master?: number, music?: number, sfx?: number }} v
   */
  function setVolumes(v) {
    eng.setVolumes(v || {});
    music.mute(!(eng.volumes.music > 0));
    applyRunState();
  }

  /** Stop all sound and suspend the context (the output ramps down first). */
  function suspend() {
    userSuspended = true;
    applyRunState();
  }
  /** Undo suspend(). The context only runs again if the page is visible. */
  function resume() {
    userSuspended = false;
    applyRunState();
  }

  const onVisibility = () => {
    hidden = !!document.hidden;
    applyRunState();
  };
  const onPageHide = () => {
    hidden = true;
    applyRunState();
  };
  const onGesture = () => {
    if (!eng.ready || (eng.ctx.state !== 'running' && shouldRun())) unlock();
  };
  const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'];
  if (hasDoc && !opts.context) {
    document.addEventListener('visibilitychange', onVisibility);
    if (hasWin) {
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('pageshow', onVisibility);
      if (opts.autoUnlock !== false) for (const g of GESTURES) window.addEventListener(g, onGesture, { capture: true, passive: true });
    }
  }

  // ---- listeners and distances -------------------------------------------------------------------------------------
  const byId = new Map();
  const relCache = new Map();
  let listeners = [];

  function relTo(car, me) {
    let gap = (car.p || 0) - (me.p || 0);
    const L = trackLength || inferredLength;
    if (L > 0) {
      gap = ((gap % L) + L) % L;
      if (gap > L / 2) gap -= L;
    }
    // Metres to the listener's right: `d` grows to the left (04 §1.2); lane index grows to the right.
    const lat = typeof car.d === 'number' && typeof me.d === 'number' ? -(car.d - me.d) : ((car.lane || 0) - (me.lane || 0)) * 3;
    const dist = Math.sqrt(gap * gap + lat * lat);
    const closing = gap > 0 ? (me.v || 0) - (car.v || 0) : (car.v || 0) - (me.v || 0);
    return {
      att: 1 / (1 + (dist / 14) * (dist / 14)),
      pan: clamp(lat / 9, -0.7, 0.7) / (1 + Math.abs(gap) / 40),
      doppler: 1 + clamp(closing / 343, -0.1, 0.1),
      dist,
    };
  }

  /** Where car `id` is relative to the nearest listener. */
  function relOf(id) {
    if (listeners.indexOf(id) >= 0) return SELF;
    let r = relCache.get(id);
    if (r) return r;
    const car = byId.get(id);
    r = NOWHERE;
    if (car) {
      for (let i = 0; i < listeners.length; i++) {
        const me = byId.get(listeners[i]);
        if (!me) continue;
        const x = relTo(car, me);
        if (x.dist < r.dist) r = x;
      }
    }
    relCache.set(id, r);
    return r;
  }
  const isMe = (id) => listeners.indexOf(id) >= 0;

  // ---- events → sound (01 §15.4) -----------------------------------------------------------------------------------
  function onEvent(e, finishing, startingFinal, time) {
    const type = e.type || e.t || e.name;
    switch (type) {
      case 'countdown':
        sfx.play('beep');
        break;
      case 'go':
        sfx.play('go');
        eng.duck(0.6, 0.25, 0.2);
        break;
      case 'launch': {
        if (!isMe(e.car)) break;
        const kind = String(e.kind || '').toUpperCase();
        if (kind === 'PERFECT') sfx.play('launchPerfect');
        else if (kind === 'HELD') sfx.play('wheelspin');
        break;
      }
      case 'overLimit':
        if (isMe(e.car)) sfx.play('overLimit');
        break;
      case 'deslot':
        if (isMe(e.car)) {
          // `side` is +1 when the car leaves to the left (01 §15.4).
          sfx.play('crash', { vFrac: e.vFrac, pan: listeners.length === 1 ? -0.3 * (e.side || 0) : 0 });
          eng.duck(0.3, 1.1, 0.5);
        } else {
          const r = relOf(e.car);
          sfx.play('crashFar', { gain: Math.min(1, r.att * 1.3), pan: r.pan });
        }
        break;
      case 'reslot':
        if (isMe(e.car)) sfx.play('reslot');
        else {
          const r = relOf(e.car);
          sfx.play('reslot', { gain: r.att * 0.6, pan: r.pan });
        }
        break;
      case 'ghostEnd':
        if (isMe(e.car)) sfx.play('ghostEnd');
        break;
      case 'laneArmed':
        if (isMe(e.car)) sfx.play('laneArmed', { dir: e.dir, count: e.count });
        break;
      case 'laneCancel':
        if (isMe(e.car)) sfx.play('laneCancel');
        break;
      case 'laneStart': {
        const dir = e.to > e.from ? 1 : -1;
        if (isMe(e.car)) sfx.play('laneClick', { dir });
        else {
          const r = relOf(e.car);
          if (r.att > 0.2) sfx.play('laneClick', { dir, gain: r.att * 0.5, pan: r.pan });
        }
        break;
      }
      case 'laneEnd':
        if (isMe(e.car)) sfx.play('laneSeat');
        break;
      case 'laneDenied':
        if (isMe(e.car)) sfx.play('denied');
        break;
      case 'sideRub': {
        const mine = isMe(e.car) || isMe(e.other);
        const r = mine ? relOf(isMe(e.car) ? e.other : e.car) : relOf(e.car);
        sfx.play('rub', { gain: mine ? 1 : r.att, pan: mine ? clamp(r.pan * 3, -0.5, 0.5) : r.pan });
        break;
      }
      case 'bump': {
        const mine = isMe(e.rear) || isMe(e.front);
        const r = mine ? SELF : relOf(e.front);
        if (e.kind === 'push') {
          // A sustained push: the one-shot on first contact, then the listener's scrape loop while the pushes keep
          // coming (R2-AUDIO-07); another pair's sustained push is heard once.
          const t = Number.isFinite(e.simTime) ? e.simTime : time;
          const key = e.rear + '|' + e.front;
          const last = pushPairs.get(key);
          pushPairs.set(key, t);
          if (mine) {
            const slot = isMe(e.rear) ? listeners.indexOf(e.rear) : listeners.indexOf(e.front);
            const sc = scrape[slot];
            if (sc) {
              sc.until = t + PUSH_HOLD;
              sc.k = clamp(0.55 + (e.closing || 0) / 4, 0.55, 1);
            }
          }
          if (last === undefined || t - last > PUSH_HOLD || t < last) {
            sfx.play('push', { intensity: (e.closing || 0) / 12, gain: mine ? 1 : r.att, pan: r.pan });
          }
          break;
        }
        sfx.play('bump', { intensity: (e.closing || 0) / 12, gain: mine ? 1 : r.att, pan: r.pan });
        break;
      }
      case 'draftEnter':
        if (isMe(e.car)) sfx.play('draftIn');
        break;
      case 'boostFire':
        if (isMe(e.car)) {
          sfx.play('boostFire');
          eng.duck(0.7, 0.35, 0.3);
        } else {
          const r = relOf(e.car);
          sfx.play('boostFar', { gain: r.att, pan: r.pan });
        }
        break;
      case 'boostEnd':
        if (isMe(e.car)) sfx.play('boostEnd');
        break;
      case 'boostEmpty':
        if (isMe(e.car)) sfx.play('boostEmpty');
        break;
      case 'cellFilled':
        if (isMe(e.car)) sfx.play('cell', { cells: e.cells });
        break;
      case 'stripEnter':
        if (isMe(e.car)) sfx.play('strip');
        break;
      case 'slickEnter':
        if (isMe(e.car)) sfx.play('slick');
        break;
      case 'sector':
        if (isMe(e.car)) sfx.play('sector');
        break;
      case 'lap':
        // Not on the finish line (the finish stinger plays) nor at the start of the final lap (its own call plays);
        // a first lap is always the "best" one, so the best-lap figure needs a lap to beat. A ghost-beaten stinger
        // on the same lap plays instead of the figure (lapFigure, R2-AUDIO-01).
        if (isMe(e.car) && !finishing && !startingFinal) uis.lapFigure('lap', { best: !!e.best && e.lap >= 2 });
        break;
      case 'finalLap':
        if (isMe(e.car)) {
          uis.lapFigure('finalLap');
          auto.finalLap = true;
        }
        break;
      case 'overtake':
        // 03 §8.4: one rising tone per pass by the player, one falling tone when passed. The pass is what is voiced;
        // the `position` event that came 2 m earlier is folded into it (passTone / settlePosition).
        if (isMe(e.by)) {
          if (cue.posTones) passTone(1);
          sfx.play('whoosh', { pan: clamp(relOf(e.of).pan * 3, -0.6, 0.6) });
          amb.cheer(0.6);
        } else if (isMe(e.of)) {
          if (cue.posTones) passTone(-1);
          sfx.play('whoosh', { pan: clamp(relOf(e.by).pan * 3, -0.6, 0.6) });
          amb.cheer(0.35);
        } else {
          amb.cheer(0.25);
        }
        break;
      case 'position':
        // Voiced from the snapshot by settlePosition(): a change that no overtake explains within POSITION_SETTLE
        // (a car ahead deslotted, the listener's own deslot), and never a flip that is undone in time.
        break;
      case 'finish':
        if (isMe(e.car)) {
          if (cue.solo) {
            // A solo run has nobody to beat: a neutral finish, the results screen voices the medal (R1-AUDIO-04).
            // A ghost beaten on the last lap is voiced by its stinger instead (R2-AUDIO-01).
            uis.lapFigure('finishLine');
            uis.noteFinish();
            eng.duck(0.6, 0.8, 0.4);
            amb.cheer(0.5);
          } else {
            uis.stinger('finish', { pos: e.pos, car: e.car });
            amb.cheer(1);
          }
        } else if (e.pos === 1 && !cue.solo) {
          amb.cheer(0.8);
        }
        break;
      case 'eliminated':
        sfx.play(isMe(e.car) ? 'elimOut' : 'elimOther');
        break;
      case 'edgeCorner':
        if (isMe(e.car)) sfx.play('edgeScore', { M: e.M, heat: e.heat });
        break;
      case 'rushPass':
        sfx.play('rushPass', { count: e.count });
        break;
      default:
        break;
    }
  }

  /** Voice one pass by (+1) or of (−1) the listener, unless a settled position change already said it. */
  function passTone(dir) {
    const me = byId.get(listeners[0]);
    const p = posVoice;
    if (!me || !(me.pos > 0) || !p.voiced) {
      sfx.play(dir > 0 ? 'positionUp' : 'positionDown');
      return;
    }
    if (dir > 0 ? me.pos < p.voiced : me.pos > p.voiced) {
      sfx.play(dir > 0 ? 'positionUp' : 'positionDown');
      p.voiced -= dir;
      if (p.voiced === me.pos) {
        p.since = -1;
        p.dir = 0;
      }
    }
  }

  /**
   * Once per frame after the events: voice a position change that has held for POSITION_SETTLE with no overtake to
   * carry it (one tone for the net change), and keep the voiced position in step on the grid, after the finish
   * and whenever position tones are off (Versus, Overtake Rush).
   */
  function settlePosition(me, time) {
    const p = posVoice;
    const live = cue.posTones && me && me.pos > 0 && time >= 0 && (me.mode === 'RACING' || me.mode === 'DESLOTTED');
    if (!live || !p.voiced) {
      p.voiced = me && me.pos > 0 ? me.pos : 0;
      p.since = -1;
      p.dir = 0;
      return;
    }
    const d = me.pos - p.voiced;
    if (d === 0) {
      p.since = -1;
      p.dir = 0;
      return;
    }
    const dir = d < 0 ? 1 : -1;
    if (p.since < 0 || p.dir !== dir) {
      p.since = time;
      p.dir = dir;
    } else if (time - p.since >= POSITION_SETTLE) {
      sfx.play(dir > 0 ? 'positionUp' : 'positionDown');
      p.voiced = me.pos;
      p.since = -1;
      p.dir = 0;
    }
  }

  /**
   * Edge Run and Overtake Rush have no final lap: the cue plays once per run when the clock enters its last
   * LAST_SECONDS, where the music goes `final`, for the listener while still racing (R2-AUDIO-04). Joining later
   * than 5 s past that point (a hidden tab) lets it pass silently.
   */
  function lastSecondsCue(cur, me) {
    if (auto.lastCue || !inLastSeconds(cur)) return;
    auto.lastCue = true;
    const racing = me && (me.mode === 'RACING' || me.mode === 'DESLOTTED');
    if (racing && cur.clock > LAST_SECONDS - 5) uis.lapFigure('finalLap');
  }

  /** Per-race memory outside the music: finish guards and played stingers, pushes, the last-seconds cue. */
  function forgetRace() {
    uis.newRace();
    auto.lastCue = false;
    pushPairs.clear();
    for (const sc of scrape) {
      sc.until = -1e9;
      sc.k = 0;
    }
  }

  function autoMusic(cur, cars) {
    const time = typeof cur.time === 'number' ? cur.time : 0;
    const st = cur.state;
    // Versus has two listeners: the race music holds until both are done (R1-AUDIO-05). `best` is the best place
    // among the listeners still racing, `bestAll` among all of them.
    let done = listeners.length > 0;
    let best = 0;
    let bestAll = 0;
    for (let i = 0; i < listeners.length; i++) {
      const c = byId.get(listeners[i]);
      if (!c) continue;
      const out = c.mode === 'FINISHED' || c.mode === 'ELIMINATED';
      if (!out) done = false;
      if (c.pos > 0) {
        if (!out && (!best || c.pos < best)) best = c.pos;
        if (!bestAll || c.pos < bestAll) bestAll = c.pos;
      }
    }
    let phase;
    if (st === 'GRID' || st === 'COUNTDOWN' || time < 0) phase = 'grid';
    else if (st === 'DONE' || done) phase = 'results';
    else {
      // The last lap, or the last 15 seconds of a timed mode (Edge Run, Overtake Rush).
      phase = auto.finalLap || inLastSeconds(cur) ? 'final' : 'racing';
    }
    let k;
    if (phase === 'grid') k = time > -3.2 && time < 0 ? clamp(1 + time / 3, 0, 1) : 0;
    else if (phase === 'results') k = bestAll ? (bestAll <= 3 ? 0.9 : 0.4) : 0.5;
    else {
      let field = 0;
      for (let i = 0; i < cars.length; i++) if (cars[i].mode !== 'ELIMINATED' && cars[i].driver !== 'traffic') field++;
      const pos = best || bestAll || 1;
      k = field > 1 ? clamp(1 - (0.65 * (pos - 1)) / (field - 1), 0.35, 1) : 0.8;
    }
    if (phase !== auto.phase) {
      music.set({ state: phase, intensity: k, hard: phase === 'racing' && auto.phase === 'grid' });
      auto.phase = phase;
      auto.k = k;
    } else if (Math.abs(k - auto.k) > 0.04) {
      music.set({ intensity: k });
      auto.k = k;
    }
  }

  /**
   * Per-frame update while a race is on screen.
   * @param {{ cur: object, events?: object[], listenerCarId?: string|string[], realDt?: number, trackLength?: number }} f
   *   cur: the latest snapshot (01 §15.3: `{ state, time, cars: [...] }`); events: everything drained since the last
   *   frame; listenerCarId: the player's car (an array of two ids in Versus); realDt: seconds since the last frame;
   *   trackLength: optional lap length in metres (otherwise inferred after the first lap), used to wrap gaps
   */
  function frame(f) {
    if (!eng.ready || !f || !f.cur || disposed) return;
    if (!offline && eng.ctx.state !== 'running') return;
    const cur = f.cur;
    const cars = Array.isArray(cur) ? cur : cur.cars || [];
    const now = eng.ctx.currentTime;
    const dt = clamp(typeof f.realDt === 'number' && f.realDt > 0 ? f.realDt : lastFrameCtx < 0 ? 1 / 60 : now - lastFrameCtx, 0.001, 0.1);
    lastFrameCtx = now;

    byId.clear();
    relCache.clear();
    for (let i = 0; i < cars.length; i++) byId.set(cars[i].id, cars[i]);
    const ids = Array.isArray(f.listenerCarId) ? f.listenerCarId : f.listenerCarId !== undefined && f.listenerCarId !== null ? [f.listenerCarId] : [];
    listeners = [];
    for (let i = 0; i < ids.length && listeners.length < CAPS.listeners; i++) if (byId.has(ids[i])) listeners.push(ids[i]);
    if (!listeners.length && cars.length) listeners.push(cars[0].id);

    // New race on the same audio object: forget the previous one.
    const time = typeof cur.time === 'number' ? cur.time : 0;
    if (time < auto.lastTime - 0.5) {
      auto.finalLap = false;
      inferredLength = 0;
      posVoice.voiced = 0;
      forgetRace();
    }
    auto.lastTime = time;
    if (typeof f.trackLength === 'number' && f.trackLength > 0) trackLength = f.trackLength;
    else if (typeof cur.L === 'number' && cur.L > 0) trackLength = cur.L;
    else if (typeof cur.trackLength === 'number' && cur.trackLength > 0) trackLength = cur.trackLength;
    if (!trackLength && !inferredLength) {
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (c.lapsDone >= 1 && typeof c.s === 'number' && c.p > 0) {
          const est = (c.p - c.s) / c.lapsDone;
          if (est > 100 && est < 6000) inferredLength = est;
          break;
        }
      }
    }

    // One real car (Rush traffic does not count): a solo run. Position tones: one listener, not in Rush, where every
    // pass of traffic is voiced by rushPass.
    let real = 0;
    for (let i = 0; i < cars.length; i++) if (cars[i].driver !== 'traffic') real++;
    const rush = cur.mode === 'RUSH' || !!cur.rush;
    cue.solo = !!SOLO_MODES[cur.mode] || rush || real === 1;
    cue.posTones = listeners.length === 1 && !rush;

    const events = f.events || [];
    let finishing = false;
    let startingFinal = false;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      const type = e.type || e.t || e.name;
      if (type === 'finish' && isMe(e.car)) finishing = true;
      if (type === 'finalLap' && isMe(e.car)) startingFinal = true;
    }
    for (let i = 0; i < events.length; i++) {
      try {
        onEvent(events[i], finishing, startingFinal, time);
      } catch (err) {
        if (!warned && typeof console !== 'undefined') console.warn('[audio] event failed', events[i], err);
        warned = true;
      }
    }

    settlePosition(byId.get(listeners[0]), time);
    lastSecondsCue(cur, byId.get(listeners[0]));
    motors.update(cars, listeners, relOf, now, dt);
    // The music dips under the listener's grip-edge sounds, deepest at the limit and past it (R1-AUDIO-01).
    let edge = 0;
    const own = listeners.length > 1 ? Math.SQRT1_2 : 1;
    for (let i = 0; i < listeners.length; i++) {
      const c = byId.get(listeners[i]);
      const sc = scrape[i];
      carfx.update(i, c, now, dt, own, time < sc.until ? sc.k : 0);
      if (c && c.mode === 'RACING') edge = Math.max(edge, clamp((c.edge || 0) + 4 * (c.over || 0), 0, 1));
    }
    eng.edgeDuck(edge);
    if (want.state === 'race' && !want.paused) autoMusic(cur, cars);
    raceLive = true;
    lastFrameWall = wall();
    tick(0.2);
  }

  /**
   * Optional race facts that are not in the snapshot.
   * @param {{ trackLength?: number, cars?: { id: string, carId: string }[] }} info
   */
  function setRace(info = {}) {
    trackLength = typeof info.trackLength === 'number' && info.trackLength > 0 ? info.trackLength : 0;
    inferredLength = 0;
    auto.finalLap = false;
    auto.lastTime = -1e9;
    posVoice.voiced = 0;
    forgetRace();
    if (info.cars) for (const c of info.cars) if (c && c.id && c.carId) motors.setCharacter(c.id, c.carId);
  }

  /** Stop the cars' sounds now (leaving a race). Music and UI sounds are untouched. */
  function stopRace() {
    motors.silence();
    carfx.silence();
    eng.edgeDuck(0);
    raceLive = false;
  }

  /**
   * Node and voice accounting.
   * @returns {object}
   */
  function info() {
    const st = eng.stats;
    return {
      ready: eng.ready,
      state: eng.ready ? eng.ctx.state : 'none',
      sampleRate: eng.sampleRate,
      nodes: {
        persistent: st.persistent, transient: st.shotNodes, total: st.persistent + st.shotNodes, peak: st.peakNodes,
        music: music.nodeCount(), motors: motors.nodeCount(), carfx: carfx.nodeCount(), ambience: amb.nodeCount(),
      },
      voices: Object.assign({ peak: st.peakShots, played: st.played, stolen: st.stolen, dropped: st.dropped }, eng.ready ? eng.voiceCount() : {}),
      caps: CAPS,
      music: music.info(),
      ambience: amb.info(),
      volumes: Object.assign({}, eng.volumes),
      suspended: userSuspended,
      hidden,
    };
  }

  /**
   * Debug: scale whole parts of the mix (automated check, preview page). Keys: motors, carfx, world, ui, amb.
   * @param {Record<string, number>} levels linear gains
   */
  function trim(levels) {
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    for (const k of Object.keys(levels)) if (eng[k] && eng[k].gain) eng[k].gain.setTargetAtTime(levels[k], now, 0.02);
  }

  /** Release everything: timers, listeners and (if created here) the context. */
  function dispose() {
    disposed = true;
    stopTimer();
    if (suspendTimer !== null) clearTimeout(suspendTimer);
    if (hasDoc && !opts.context) {
      document.removeEventListener('visibilitychange', onVisibility);
      if (hasWin) {
        window.removeEventListener('pagehide', onPageHide);
        window.removeEventListener('pageshow', onVisibility);
        for (const g of GESTURES) window.removeEventListener(g, onGesture, { capture: true });
      }
    }
    if (owned && eng.ctx && eng.ctx.close) eng.ctx.close().catch(() => {});
  }

  if (opts.context) {
    eng.attach(opts.context, { tap: !!opts.tap });
    onReady();
  }

  // While the context waits suspended (master 0, hidden, suspend()) its clock stands still: a sound started then
  // would be held and play late, in a burst with the others, when it runs again. Such sounds are not started.
  const held = () => eng.ready && !offline && !shouldRun();
  /** A race hook of 03 §8.9 played from the UI: the sfx recipe, through lapFigure for the lap figures. */
  const hook = (name, o) => {
    const r = RACE_HOOKS[name];
    if (!r) return false;
    return FIGURES[r] ? uis.lapFigure(r, o) : sfx.play(r, o);
  };

  return {
    unlock,
    frame,
    ui: (name, o) => !held() && (uis.ui(name, o) || hook(name, o)),
    stinger: (name, o) => !held() && uis.stinger(name, o),
    /** Whether stinger `name` has played since the race began (setRace): the results screen skips a repeat. */
    voiced: (name) => uis.voiced(name),
    setMusic,
    setVolumes,
    suspend,
    resume,
    setRace,
    stopRace,
    tick,
    info,
    trim,
    dispose,
    /** Play a race sound by recipe name (preview page and tests). */
    sfx: (name, o) => !held() && sfx.play(name, o),
    names: { sfx: sfx.names, ui: uis.uiNames, stingers: uis.stingerNames },
    _: { eng, motors, carfx, sfx, uis, music, amb },
  };
}

export { CAPS, VOLUME_DEFAULTS, SFX_REF, volumeGains } from './engine.js';
export { GHOST_MERGE };
export { SONGS, MUSIC_STATES, LAYERS } from './songs.js';
