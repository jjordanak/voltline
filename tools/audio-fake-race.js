// Voltline audio tooling — a scripted 26-second "race" that produces snapshots (01 §15.3) and events (01 §15.4)
// without the sim. It visits every continuous state the audio reacts to (grid hum, launch, acceleration, lift,
// the edge band, over the limit, draft, boost, charge strip, a crest, a deslot and re-slot, the finish) and fires
// every event type audio.frame() handles, at fixed times. Used by tools/preview/audio.html (the telemetry sweep
// button) and by tools/audio-check.js (the offline mix render). Not physics: the numbers are keyframes.

const L = 420;
const GO_AT = 4;

/** Piecewise-linear keyframes: `k` = [[t, value], ...] sorted by t. */
function kf(k, t) {
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i][0]) {
      const a = k[i - 1];
      const b = k[i];
      return a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0] || 1);
    }
  }
  return k[k.length - 1][1];
}
const within = (t, spans) => spans.some((s) => t >= s[0] && t < s[1]);

const ME = {
  v: [[4, 0], [5, 20], [6.5, 36], [8, 45], [9, 34], [10, 30], [11, 31], [13, 44], [14.2, 56], [15, 48], [16.5, 46], [17, 47],
    [17.99, 44], [18, 0], [19.8, 0], [21, 25], [23, 42], [24, 30], [26, 15]],
  throttle: [[3.3, 8], [9.6, 18], [19.8, 23]],
  edge: [[8.2, 0], [9, 0.6], [10, 0.95], [10.6, 1], [11, 0.3], [11.3, 0], [17, 0], [17.4, 1], [17.99, 1], [18, 0]],
  over: [[10, 0], [10.6, 0.5], [10.9, 0], [17.3, 0], [17.99, 1], [18, 0]],
  draft: [[11.2, 0], [11.6, 0.8], [12.6, 0.8], [12.9, 0]],
  load: [[15.9, 1], [16.1, 0.4], [16.3, 0.4], [16.5, 1]],
  boosting: [[13, 14.2]],
  strip: [[14.5, 15]],
  slick: [[21.3, 21.7]],
  deslotted: [[18, 19.8]],
  lane: [[0, 1], [12, 1], [12.4, 2], [26, 2]],
};

// Gap in metres ahead of the listener (negative = behind), lane, base throttle for each other car.
const OTHERS = [
  { id: 'ai:jun', carId: 'filament', lane: 1, gap: [[0, 7], [10, 9], [11.6, 6], [12.4, 5], [12.8, 0], [14.5, -14], [17.9, -20], [18.6, 12], [26, 60]] },
  { id: 'ai:mika', carId: 'glint', lane: 2, gap: [[0, -7], [15, -6], [15.2, -4.6], [17.9, -8], [18.4, 8], [26, 45]] },
  { id: 'ai:roxy', carId: 'arclight', lane: 0, gap: [[0, -14], [10, -40], [19.8, -12], [20.5, 0], [26, 28]] },
  { id: 'ai:tomas', carId: 'nullpoint', lane: 0, gap: [[0, 14], [26, 190]] },
  { id: 'ai:ines', carId: 'thimble', lane: 2, gap: [[0, -21], [26, -170]] },
];

const EVENTS = [
  [1, { type: 'countdown', n: 3 }],
  [2, { type: 'countdown', n: 2 }],
  [3, { type: 'countdown', n: 1 }],
  [4, { type: 'go' }],
  [4, { type: 'launch', car: 'you', kind: 'PERFECT' }],
  [8.4, { type: 'edgeEnter', car: 'you' }],
  [10.05, { type: 'overLimit', car: 'you', rho: 1.02 }],
  [11, { type: 'cellFilled', car: 'you', cells: 1 }],
  [11.3, { type: 'edgeExit', car: 'you' }],
  [11.4, { type: 'draftEnter', car: 'you', target: 'ai:jun' }],
  [11.5, { type: 'laneArmed', car: 'you', dir: 1, count: 1 }],
  [12, { type: 'laneStart', car: 'you', from: 1, to: 2 }],
  [12.4, { type: 'laneEnd', car: 'you', lane: 2 }],
  [12.8, { type: 'overtake', by: 'you', of: 'ai:jun', boost: false, draft: true }],
  [12.8, { type: 'position', car: 'you', from: 3, to: 2 }],
  [12.9, { type: 'draftExit', car: 'you' }],
  [13, { type: 'boostFire', car: 'you', boostT: 1.2, cu: 100 }],
  [13.6, { type: 'boostFire', car: 'ai:mika', boostT: 1.2, cu: 100 }],
  [14.2, { type: 'boostEnd', car: 'you' }],
  [14.5, { type: 'stripEnter', car: 'you' }],
  [14.9, { type: 'cellFilled', car: 'you', cells: 2 }],
  [15, { type: 'stripExit', car: 'you' }],
  [15.2, { type: 'bump', rear: 'ai:mika', front: 'you', closing: 6, kind: 'bump' }],
  [15.5, { type: 'bump', rear: 'ai:mika', front: 'you', closing: 1, kind: 'push' }],
  [16, { type: 'sector', car: 'you', index: 2, time: 5.1 }],
  [16.5, { type: 'lap', car: 'you', lap: 1, time: 12.5, clean: true, best: true }],
  [16.5, { type: 'finalLap', car: 'you' }],
  [16.9, { type: 'laneStart', car: 'ai:jun', from: 1, to: 0 }],
  [17.35, { type: 'overLimit', car: 'you', rho: 1.05 }],
  [18, { type: 'deslot', car: 'you', v: 44, vFrac: 0.95, side: 1, cause: 'grip', by: null }],
  [18.3, { type: 'position', car: 'you', from: 2, to: 4 }],
  [19.2, { type: 'deslot', car: 'ai:roxy', v: 30, vFrac: 0.6, side: -1, cause: 'grip', by: null }],
  [19.8, { type: 'reslot', car: 'you' }],
  [20.5, { type: 'overtake', by: 'ai:roxy', of: 'you', boost: false, draft: false }],
  [20.5, { type: 'position', car: 'you', from: 4, to: 5 }],
  [20.8, { type: 'sideRub', car: 'you', other: 'ai:roxy' }],
  [21, { type: 'laneDenied', car: 'you', reason: 'blocked' }],
  [21.3, { type: 'slickEnter', car: 'you' }],
  [21.6, { type: 'boostEmpty', car: 'you' }],
  [22, { type: 'laneArmed', car: 'you', dir: -1, count: 2 }],
  [22.3, { type: 'laneCancel', car: 'you' }],
  [23, { type: 'lap', car: 'you', lap: 2, time: 6.5, clean: false, best: false }],
  [23, { type: 'finish', car: 'you', pos: 2, time: 19 }],
  [24, { type: 'raceEnd', at: 20 }],
];

function blankCar(id, index, carId) {
  return {
    id, index, driver: id === 'you' ? 'human:0' : id, carId, mode: 'GRID', ghost: false,
    p: 0, s: 0, lane: 1, d: 0, v: 0, aLong: 0, throttle: false, motor: 0, brakeLvl: 0,
    rho: 0, edge: 0, over: 0, stab: 1, phi: 0, load: 1, draft: 0, draftTarget: null,
    cu: 25, boosting: false, boostT: 0, lc: { state: 'IDLE', dir: 0, count: 0, u: 0, from: 1, to: 1, slope: 0 },
    onStrip: false, onSlick: false, light: false, lapsDone: 0, lastLap: 0, bestLap: 0, pos: index + 1,
  };
}

/**
 * Create the scripted race.
 * @returns {{ duration: number, listener: string, trackLength: number, venueId: string,
 *   cars: { id: string, carId: string }[], step: (dt: number) => { cur: object, events: object[], t: number },
 *   reset: () => void }}
 */
export function createFakeRace() {
  const me = blankCar('you', 0, 'nib');
  const others = OTHERS.map((o, i) => blankCar(o.id, i + 1, o.carId));
  const cars = [me].concat(others);
  const cur = { state: 'GRID', mode: 'RACE', time: -GO_AT, tick: 0, L, lapsTotal: 2, cars };
  let t = 0;
  let next = 0;

  function reset() {
    t = 0;
    next = 0;
    me.p = 0;
    me.motor = 0;
  }

  function step(dt) {
    const t0 = t;
    t += dt;
    const events = [];
    while (next < EVENTS.length && EVENTS[next][0] <= t) {
      events.push(Object.assign({ time: EVENTS[next][0] - GO_AT, tick: Math.round(EVENTS[next][0] * 120) }, EVENTS[next][1]));
      next++;
    }
    cur.time = t - GO_AT;
    cur.tick = Math.round(t * 120);
    cur.state = t < 1 ? 'GRID' : t < GO_AT ? 'COUNTDOWN' : t < 23 ? 'RUNNING' : t < 24 ? 'FINISHING' : 'DONE';

    const off = within(t, ME.deslotted);
    const v = kf(ME.v, t);
    me.aLong = (v - me.v) / Math.max(dt, 1e-3);
    me.v = v;
    me.p += v * dt;
    me.s = me.p % L;
    me.throttle = within(t, ME.throttle);
    me.motor += ((me.throttle ? 1 : 0) - me.motor) * Math.min(1, dt / 0.15);
    me.mode = t < GO_AT ? 'GRID' : off ? 'DESLOTTED' : t >= 23 ? 'FINISHED' : 'RACING';
    me.edge = kf(ME.edge, t);
    me.over = kf(ME.over, t);
    me.rho = 0.85 * Math.min(1, v / 30) + 0.15 * me.edge + 0.5 * me.over;
    me.stab = Math.max(0, 1 - me.over * 1.1);
    me.phi = 9 * me.edge + 8 * me.over;
    me.load = kf(ME.load, t);
    me.draft = kf(ME.draft, t);
    me.draftTarget = me.draft > 0 ? 'ai:jun' : null;
    me.boosting = within(t, ME.boosting);
    me.onStrip = within(t, ME.strip);
    me.onSlick = within(t, ME.slick);
    const lane = kf(ME.lane, t);
    me.lane = Math.round(lane);
    me.d = (1 - lane) * 3;
    me.lapsDone = t >= 23 ? 2 : t >= 16.5 ? 1 : 0;
    me.pos = t < 12.8 ? 3 : t < 18.3 ? 2 : t < 20.5 ? 4 : t < 23 ? 5 : 2;

    for (let i = 0; i < OTHERS.length; i++) {
      const o = OTHERS[i];
      const c = others[i];
      const g0 = kf(o.gap, t0);
      const g1 = kf(o.gap, t);
      const down = o.id === 'ai:roxy' && t >= 19.2 && t < 19.8;
      c.mode = t < GO_AT ? 'GRID' : down ? 'DESLOTTED' : 'RACING';
      c.p = me.p + g1;
      c.s = ((c.p % L) + L) % L;
      c.v = down || t < GO_AT ? 0 : Math.max(0, v + (g1 - g0) / Math.max(dt, 1e-3));
      c.lane = o.lane;
      c.d = (1 - o.lane) * 3;
      c.throttle = t > 3.5 && !down;
      c.motor += ((c.throttle ? 1 : 0) - c.motor) * Math.min(1, dt / 0.15);
      c.boosting = o.id === 'ai:mika' && t >= 13.6 && t < 14.8;
      c.pos = i + 2;
    }
    return { cur, events, t };
  }

  return {
    duration: 26,
    listener: 'you',
    trackLength: L,
    venueId: 'rooftop',
    cars: cars.map((c) => ({ id: c.id, carId: c.carId })),
    step,
    reset,
  };
}
