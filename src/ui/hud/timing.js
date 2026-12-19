// Voltline HUD — lap timing helpers. Pure (no DOM).
//
// createLapDelta(): live delta against the driver's own best lap of this session. The lap clock is recorded
// every 10 m of the lap; the delta is "my lap clock now − the best lap's clock at this same distance".
// A ghost delta supplied by the session (03 §4.4) takes precedence in the HUD; this is the fallback that works
// in every mode with no ghost at all.

const STEP = 10;

/**
 * Create a live lap-delta tracker for one car.
 * @param {number} L track length, metres
 * @returns {{ update: (car: object, lapEnded: boolean, wasBest: boolean) => void, delta: () => number|null,
 *   hasBest: () => boolean, reset: () => void }}
 *   update(car, lapEnded, wasBest): once per frame with the snapshot car; `lapEnded` when a `lap` event of this
 *   car arrived this frame, `wasBest` when that lap was its best (and not a Time Attack out-lap);
 *   delta(): seconds against the best lap at the present distance (negative = ahead), null while unknown
 */
export function createLapDelta(L) {
  const n = Math.ceil(L / STEP) + 2;
  let cur = new Float64Array(n).fill(NaN);
  let best = new Float64Array(n).fill(NaN);
  let haveBest = false;
  let lastDist = NaN;
  let lastT = 0;
  let lap = -1;
  let value = null;

  function reset() {
    cur.fill(NaN);
    best.fill(NaN);
    haveBest = false;
    lastDist = NaN;
    lap = -1;
    value = null;
  }

  function update(car, lapEnded, wasBest) {
    if (lapEnded || car.lapsDone !== lap) {
      if (lapEnded && wasBest) {
        // Close the trace: the line is at distance L, reached at the lap time. The mark after the last full
        // 10 m is set so that interpolating the final part-segment ends exactly there.
        const kL = Math.floor(L / STEP);
        const rest = L - kL * STEP;
        if (car.lastLap > 0 && cur[kL] === cur[kL] && rest > 1e-6) cur[kL + 1] = cur[kL] + ((car.lastLap - cur[kL]) / rest) * STEP;
        const tmp = best;
        best = cur;
        cur = tmp;
        haveBest = true;
      }
      cur.fill(NaN);
      lap = car.lapsDone;
      if (lapEnded) {
        // A flying lap starts on the line with its clock at zero.
        cur[0] = 0;
        lastDist = 0;
        lastT = 0;
      } else {
        lastDist = NaN;                 // first sight (the grid): the first sample only sets the reference
      }
    }
    const dist = car.p - car.lapsDone * L;
    const t = car.lapTime;
    value = null;
    if (car.mode === 'GRID' || car.finished) return;
    if (lastDist === lastDist && dist > lastDist) {
      const k0 = Math.floor(lastDist / STEP);
      const k1 = Math.floor(dist / STEP);
      const span = dist - lastDist;
      for (let j = k0 + 1; j <= k1; j++) {
        if (j < 0 || j >= n) continue;
        cur[j] = lastT + (t - lastT) * ((j * STEP - lastDist) / span);
      }
    }
    lastDist = dist;
    lastT = t;
    if (!haveBest || dist < 0) return;
    const k = Math.floor(dist / STEP);
    if (k + 1 >= n) return;
    const b0 = best[k];
    const b1 = best[k + 1];
    if (b0 === b0) value = t - (b1 === b1 ? b0 + (b1 - b0) * ((dist - k * STEP) / STEP) : b0);
  }

  return { update, delta: () => value, hasBest: () => haveBest, reset };
}

/**
 * Medal reached by a lap time (02 §1.3: bronze, silver, gold, volt = 1…4; 0 = none). The one medal compare of the UI
 * (HUD panel, "X MEDAL" banner, results lap badges): meta's `lapWithin` (src/meta/data/ref.js), a plain
 * `lap <= limit` for a real lap and a real threshold, as core `medalsFor` uses. Meta's medal is the one paid, and it
 * keeps the half-millisecond margin of the stored REF lap in its thresholds (`lapLimit`), not in the compare.
 * tests/ui/final-ui.test.mjs checks that this, meta `medalForLap` and core `medalsFor` agree on boundary laps (R3-SE-02).
 * @param {number} lap seconds (0 or less = no lap)
 * @param {{ bronze?: number, silver?: number, gold?: number, volt?: number }|null} medals thresholds, seconds
 * @returns {number} 0…4
 */
export function medalOf(lap, medals) {
  if (!medals || !(lap > 0)) return 0;
  if (medals.volt > 0 && lap <= medals.volt) return 4;
  if (medals.gold > 0 && lap <= medals.gold) return 3;
  if (medals.silver > 0 && lap <= medals.silver) return 2;
  if (medals.bronze > 0 && lap <= medals.bronze) return 1;
  return 0;
}

/** Medal keys by level 1…4 (index 0 unused). */
export const MEDAL_KEYS = Object.freeze(['', 'bronze', 'silver', 'gold', 'volt']);
/** Medal letters by level (04 §2.1: never colour alone). */
export const MEDAL_LETTERS = Object.freeze(['', 'B', 'S', 'G', 'V']);
