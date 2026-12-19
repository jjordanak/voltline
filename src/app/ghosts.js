// Voltline app — ghost cars of a Time Attack session (03 §4.4): up to two recorded laps replayed next to the
// player. Ghosts never exist in the sim; this module turns `player.poseAt(t)` (src/core/ghost) into extra cars
// on the snapshots that go to the renderer, and into the HUD's live delta and minimap dots.
//
//   const set = createGhostSet(track, plan.ghosts);
//   set.renderCars()                    → car specs to append to renderer.loadRace({ cars })
//   per tick:   set.tick(cur, events, playerIndex)      starts the ghosts on every line crossing, fills the pair
//   per frame:  renderer.frame({ prev: set.view(prev), cur: set.view(cur), … });  hud.update(cur, ev, set.hud(cur))
//   after a recorded lap: set.offerLap(lap, stats) replaces the "session" ghost when the lap is quicker
//
// A descriptor (plan.ghosts[i]): { slot: 'a'|'b', kind: 'fixed'|'session', carId, label, color, player|null }.

import { createPlayer, newPose } from '../core/ghost/index.js';

/** Ghost car ids by slot. */
export const GHOST_IDS = Object.freeze({ a: 'ghost:a', b: 'ghost:b' });

function blankCar(id, index) {
  return {
    id, index, driver: 'ghost', carId: null, mode: 'RACING', ghost: true, removed: false, finished: false,
    p: 0, s: 0, lane: 0, d: 0, v: 0, aLong: 0, throttle: false, motor: 0, brakeLvl: 0, rho: 0, edge: 0, over: 0, stab: 1,
    phi: 0, load: 1, draft: 0, draftTarget: null, cu: 0, boosting: false, boostT: 0,
    lc: { state: 'IDLE', dir: 0, count: 0, u: 0, from: 0, to: 0, slope: 0 },
    onStrip: false, onSlick: false, light: false, lapsDone: 0, lastLap: 0, bestLap: 0, pos: 0, warp: 0,
  };
}

/**
 * Create the ghost set of a session.
 * @param {object} track compiled Track of the race
 * @param {object[]} list ghost descriptors (may be empty)
 * @returns {object} see the file header
 */
export function createGhostSet(track, list) {
  const L = track.L;
  const slots = (list || []).slice(0, 2).map((g, i) => ({
    slot: g.slot || (i === 0 ? 'a' : 'b'), id: GHOST_IDS[g.slot] || `ghost:${i}`, kind: g.kind || 'fixed', carId: g.carId,
    label: g.label || 'Ghost', color: g.color || '#F3F6FF', player: g.player || null,
    pose: newPose(), shown: false, warp: 0,
    // one car object per snapshot buffer (the sim alternates two)
    carsBySnap: new Map(),
  }));
  const views = new Map();     // sim snapshot object → wrapper with the ghost cars appended
  let t0 = null;               // sim time at which the current timed lap started (null: ghosts hidden)
  let lineP = 0;               // the player's progress at that line crossing
  let running = false;
  const hudOut = { ghost: { delta: null, label: '', cars: [] } };
  const hudDots = slots.map(() => ({ s: 0, d: 0 }));

  function carFor(slot, snapshot, index) {
    let c = slot.carsBySnap.get(snapshot);
    if (!c) {
      c = blankCar(slot.id, index);
      c.carId = slot.carId;
      slot.carsBySnap.set(snapshot, c);
    }
    c.index = index;
    return c;
  }

  function fill(slot, snapshot, index) {
    if (!running || !slot.player || t0 === null) return null;
    const pose = slot.player.poseAt(snapshot.time - t0, slot.pose);
    if (!pose.visible || !pose.started || pose.deslotted) return null;
    const c = carFor(slot, snapshot, index);
    c.p = pose.p;
    c.s = pose.s;
    c.lane = pose.lane;
    c.d = pose.d;
    c.v = pose.v;
    c.rho = pose.rho;
    c.edge = pose.edge;
    c.over = pose.over;
    c.stab = pose.stab;
    c.phi = pose.phi;
    c.brakeLvl = pose.brake ? 1 : 0;
    c.throttle = !pose.brake;
    c.motor = pose.brake ? 0 : 1;
    c.boosting = pose.boosting;
    c.boostT = pose.boostT;
    c.lc.slope = pose.slope;
    c.lc.state = pose.changing ? 'CHANGING' : 'IDLE';
    c.warp = slot.warp; // FIX(review-render): bumped at every restart, so the renderer does not lerp across the jump
    return c;
  }

  return {
    /** @returns {number} how many ghost slots exist (0 = nothing to do) */
    count: slots.length,
    /** @returns {object[]} render car specs (hologram cars) for renderer.loadRace */
    renderCars() {
      return slots.map((g) => ({ id: g.id, carId: g.carId, isGhost: true, ghostColor: g.color, glow: g.color }));
    },
    /** @returns {{ id: string, label: string, color: string, lapTime: number }[]} */
    describe() {
      return slots.map((g) => ({ id: g.id, slot: g.slot, label: g.label, color: g.color, lapTime: g.player ? g.player.lapTime : 0 }));
    },

    /**
     * Advance with the sim: (re)start the ghosts when the player crosses the line into a timed lap, hide them
     * when the session is over, and build the ghost cars of this snapshot.
     * @param {object} cur snapshot after the step
     * @param {object[]} events events of the step
     * @param {number} playerIndex car index of the player
     * @returns {void}
     */
    tick(cur, events, playerIndex) {
      if (!slots.length) return;
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (e.ci !== playerIndex) continue;
        if (e.type === 'lap') {
          const car = cur.cars[playerIndex];
          t0 = typeof e.at === 'number' ? e.at : cur.time;
          lineP = Math.floor((car.p + 0.5) / L) * L;
          running = !car.finished;
          for (const g of slots) g.warp++; // FIX(review-render): the ghosts restart at the line (a teleport)
        } else if (e.type === 'finish') {
          running = false;
        }
      }
      let view = views.get(cur);
      if (!view) {
        view = Object.create(cur);
        view.cars = [];
        views.set(cur, view);
      }
      const out = view.cars;
      const n = cur.cars.length;
      out.length = n;
      for (let i = 0; i < n; i++) out[i] = cur.cars[i];
      for (const g of slots) {
        const c = fill(g, cur, out.length);
        g.shown = !!c;
        if (c) out.push(c);
      }
    },

    /**
     * The snapshot the renderer should draw: the sim snapshot plus the ghost cars captured for it.
     * @param {object} snapshot a sim snapshot that went through `tick`
     * @returns {object}
     */
    view(snapshot) {
      return views.get(snapshot) || snapshot;
    },

    /**
     * The HUD's `extra` for this frame: the live delta against slot A (slot B if A is empty) and ghost dots.
     * @param {object} cur
     * @param {number} playerIndex
     * @returns {{ ghost: { delta: number|null, label: string, cars: { s: number, d: number }[] } }}
     */
    hud(cur, playerIndex) {
      const g = hudOut.ghost;
      g.cars.length = 0;
      g.delta = null;
      g.label = '';
      if (!running || t0 === null) return hudOut;
      const car = cur.cars[playerIndex];
      const ref = slots.find((x) => x.player) || null;
      if (ref && car && car.mode !== 'DESLOTTED') {
        const p = car.p - lineP;
        if (p > 1) g.delta = (cur.time - t0) - ref.player.timeAtProgress(p);
        g.label = ref.label;
      }
      for (let i = 0; i < slots.length; i++) {
        if (!slots[i].shown) continue;
        hudDots[i].s = slots[i].pose.s;
        hudDots[i].d = slots[i].pose.d;
        g.cars.push(hudDots[i]);
      }
      return hudOut;
    },

    /**
     * A lap the player just completed: which ghosts did it beat? Laps count in whole milliseconds, as the official
     * result does (core/ghost `ghostOutcome`): a lap that rounds to the ghost's time is a tie, not a win (R2-APP-06).
     * @param {number} lapTime seconds
     * @returns {{ label: string, margin: number, slot: string }[]} margin in seconds (a whole number of ms)
     */
    beatenBy(lapTime) {
      const out = [];
      if (!(lapTime > 0)) return out;
      const mine = Math.round(lapTime * 1000);
      for (const g of slots) {
        if (!g.player || !(g.player.lapTime > 0)) continue;
        const ghostMs = g.player.ghost && g.player.ghost.lapMs > 0 ? g.player.ghost.lapMs : Math.round(g.player.lapTime * 1000);
        if (mine < ghostMs) out.push({ label: g.label, margin: (ghostMs - mine) / 1000, slot: g.slot });
      }
      return out;
    },

    /**
     * Offer a freshly recorded lap to the "session" ghost: it takes over when it is quicker than what is there.
     * @param {{ ok: boolean, lapTime: number, trace: object }} lap from the recorder
     * @param {object} stats the player's CarStats / EffectiveStats (slide and boost telemetry of the replay)
     * @returns {boolean} true if the ghost was replaced
     */
    offerLap(lap, stats) {
      if (!lap || !lap.ok || !lap.trace) return false;
      const g = slots.find((x) => x.kind === 'session');
      if (!g) return false;
      if (g.player && g.player.lapTime > 0 && lap.lapTime >= g.player.lapTime) return false;
      try {
        g.player = createPlayer(lap.trace, track, { stats });
      } catch (e) {
        return false;
      }
      return true;
    },

    /** Hide every ghost (pause is not needed: they follow sim time). @returns {void} */
    stop() { running = false; },
  };
}
