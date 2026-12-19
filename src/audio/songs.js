// Voltline audio — the music data: one song per venue (key, tempo, chord progression, patch) and the pattern tables
// the sequencer in music.js reads. Pure data and pure functions; importable in Node.
//
// Keys and tempi are 04 §6.4–6.9: workshop D dorian 112, arcade A minor 128, rooftop F♯ minor 122, canyon
// E Phrygian dominant 104, icecave C♯ minor 134, finale D minor 140. The menu has its own slower take on D dorian.
//
// Pattern strings have 16 characters, one per sixteenth note. Drums: '.' rest, '1'-'9' velocity. Bass: 'r' root,
// 'f' fifth, 'o' octave, 'u' third, 'l' the scale note below the root, '.' no new note. Arp masks: 'x' plays.
// Lead rhythms: a digit starts a note that many sixteenths long.

/** Scale interval sets, semitones above the tonic. */
export const SCALES = Object.freeze({
  dorian: [0, 2, 3, 5, 7, 9, 10],
  minor: [0, 2, 3, 5, 7, 8, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
});

/** Music states, quietest to busiest. `paused` is an overlay handled by the sequencer. */
export const MUSIC_STATES = Object.freeze(['menu', 'grid', 'racing', 'final', 'results']);

/** Layer order used everywhere: gains, solo, reports. */
export const LAYERS = Object.freeze(['drums', 'bass', 'pad', 'arp', 'lead']);

/**
 * Per-state mix. `lay` = layer gains in LAYERS order; a pair [lo, hi] is interpolated by intensity 0..1.
 * `tone` = cutoff of the low-pass over the whole music bus (Hz), `tempo` = multiplier on the song's BPM.
 * While racing the music sits under the cars (R1-AUDIO-01, racing −4 dB and final −6 dB from the first mix): at the
 * shipped volumes its RMS stays below the sound effects' in `racing` and `final`, and at full volumes the final lap
 * peaks at about 0.7 before the limiter. The final lap lifts by density, tempo and an open filter at about the
 * racing level (equal at intensity 1, under 1 dB louder from the back of the field).
 */
export const STATE_MIX = Object.freeze({
  menu: { out: 0.8, lay: [0.45, 0.7, 1, 0.6, 0.5], tone: 6500, tempo: 0.88 },
  grid: { out: 0.8, lay: [0.7, 0.9, 0.6, 0.45, 0], tone: [900, 3200], tempo: 1 },
  racing: { out: 0.47, lay: [1, 1, 0.75, [0.6, 0.85], [0, 1]], tone: [3200, 12000], tempo: 1 },
  final: { out: 0.41, lay: [1, 1, 0.85, 1, 1], tone: 16000, tempo: 1.05 },
  results: { out: 0.63, lay: [0.5, 0.7, 1, 0.6, [0.2, 0.8]], tone: 7000, tempo: 0.88 },
});

/** Drum patterns by style and state: k kick, s snare, h closed hat, o open hat, hi = hat used at intensity ≥ 0.6. */
export const DRUMS = Object.freeze({
  four: {
    menu: { k: '7.......7.......', s: '................', h: '..4...4...4...4.' },
    grid: { k: '8.......8.......', s: '................', h: '4.2.4.2.4.2.4.2.' },
    racing: { k: '9...9...9...9...', s: '....8.......8...', h: '..6...6...6...6.', hi: '5263526352635263' },
    final: { k: '9...9...9..69...', s: '....8.......8..5', h: '6363636363636363', o: '..............7.' },
    results: { k: '8.........6.....', s: '........6.......', h: '..3...3...3...3.' },
  },
  half: {
    menu: { k: '7...............', s: '................', h: '....3.......3...' },
    grid: { k: '8.........5.....', s: '................', h: '3...3...3...3...' },
    racing: { k: '9.....6...8.....', s: '........8.......', h: '5.3.5.3.5.3.5.3.', hi: '5.3.5.3.5.3.5.35' },
    final: { k: '9..6..6...8..6..', s: '........8.....5.', h: '5353535353535353', o: '......6.........' },
    results: { k: '7...............', s: '........5.......', h: '....3.......3...' },
  },
  break: {
    menu: { k: '7.....5.........', s: '................', h: '..4...4...4...4.' },
    grid: { k: '8.....6.........', s: '................', h: '4.3.4.3.4.3.4.3.' },
    racing: { k: '9.....7...9.....', s: '....8.......8...', h: '5.5.5.5.5.5.5.5.', hi: '5353535353535353' },
    final: { k: '9..7..7...9..7..', s: '....8..5....8.55', h: '6353635363536353', o: '..6.......6.....' },
    results: { k: '8.....5.........', s: '........6.......', h: '..3...3...3...3.' },
  },
  sparse: {
    menu: { k: '6...............', s: '................', h: '....3.......3.3.' },
    grid: { k: '8...............', s: '................', h: '3.3.3.3.3.3.3.3.' },
    racing: { k: '9.......9..7....', s: '....7.......7...', h: '6.4.6.4.6.4.6.4.', hi: '6464646464646464' },
    final: { k: '9...9...9..79...', s: '....8.......8.6.', h: '7474747474747474', o: '......5.......5.' },
    results: { k: '7...............', s: '........5.......', h: '....3.......3...' },
  },
  shuffle: {
    menu: { k: '6.......6.......', s: '................', h: '..4...4...4...4.' },
    grid: { k: '8.......8.......', s: '................', h: '4...4...4...4...' },
    racing: { k: '9......6..9.....', s: '....8.......8...', h: '6.4.6.4.6.4.6.4.', hi: '6.4.6.4.6.4.6.46' },
    final: { k: '9..6...6..9...6.', s: '....8.......8.66', h: '6464646464646464', o: '..........6.....' },
    results: { k: '7.......6.......', s: '........5.......', h: '..3...3...3...3.' },
  },
});

/** Snare fills for the last four sixteenths of a phrase (racing and final only). */
export const FILLS = Object.freeze(['8.88', '.888', '6878', '..68']);

/** Bass patterns by style and state, with the gate (sounding fraction of each note's slot). */
export const BASS = Object.freeze({
  drive: {
    menu: ['r.......r...f...', 0.9],
    grid: ['r...r...r...r...', 0.45],
    racing: ['r.r.r.o.r.r.r.o.', 0.6],
    final: ['rrrorrrorrrorrfo', 0.55],
    results: ['r.......f.......', 0.95],
  },
  roll: {
    menu: ['r.......u...f...', 0.9],
    grid: ['r...r...r...r...', 0.45],
    racing: ['r..r..o.r..f..o.', 0.65],
    final: ['r.ro.rf.r.ro.rfo', 0.6],
    results: ['r...........f...', 0.95],
  },
  drone: {
    menu: ['r...............', 0.95],
    grid: ['r.......r.......', 0.6],
    racing: ['r.....r.r...l.r.', 0.7],
    final: ['r..r..r.r..rl.r.', 0.65],
    results: ['r...............', 0.95],
  },
  pulse: {
    menu: ['r.......r.......', 0.9],
    grid: ['r.r.r.r.r.r.r.r.', 0.35],
    racing: ['r.r.o.r.r.r.o.f.', 0.5],
    final: ['rrorrrorrrorrfro', 0.5],
    results: ['r.......o.......', 0.95],
  },
});

/** Scale-step offset from the chord root for each bass letter. */
export const BASS_STEP = Object.freeze({ r: 0, f: 4, o: 7, u: 2, l: -1 });

/** Arpeggio orders: indices into the chord ladder [root, 3rd, 5th, octave, 10th, 12th], one per sixteenth. */
export const ARP_ORDER = Object.freeze({
  up: [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3],
  updown: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 2, 1, 0, 1, 2, 1],
  skip: [0, 2, 1, 3, 0, 2, 1, 3, 4, 2, 1, 3, 0, 2, 1, 3],
  octave: [0, 3, 1, 3, 2, 3, 1, 3, 0, 3, 1, 3, 2, 4, 3, 1],
  cascade: [4, 3, 2, 1, 3, 2, 1, 0, 4, 3, 2, 1, 3, 2, 1, 0],
});

/** Scale steps above the chord root for each rung of the ladder. */
export const ARP_LADDER = Object.freeze([0, 2, 4, 7, 9, 11]);

/** Arp masks per state where the song does not bring its own (racing uses the song's). */
export const ARP_MASK = Object.freeze({
  menu: 'x...x...x...x...',
  grid: 'x.x.x.x.x.x.x.x.',
  final: 'xxxxxxxxxxxxxxxx',
  results: 'x...x...x...x.x.',
});

/** Lead rhythm pools: each string is one bar. */
export const LEAD_RHYTHMS = Object.freeze({
  lyrical: ['4...4...6.....2.', '6.....2.4...4...', '3..3..2.8.......', '8.......4...4...'],
  driving: ['2.2.4...2.2.4...', '3..3..2.3..3..2.', '2.2.2.2.4...4...', '4...2.2.3..3..2.'],
  sparse: ['8.......8.......', '6.....2.8.......', '4...4...8.......', '........4...4...'],
  syncop: ['3..3..2.2.2.4...', '2.4...2.3..3..2.', '..2.2.4...2.4...', '3..3..2.8.......'],
});

/** Pad gate pattern for the 'stab' style (one character per sixteenth). */
export const PAD_STAB = 'x..x..x.x..x..x.';

const BASE_PATCH = {
  bass: { type: 'sawtooth', sub: 0.5, cutoff: 500, env: 1400, decay: 0.12, q: 3, style: 'drive' },
  pad: { type: 'sawtooth', cutoff: 1500, q: 0.8, detune: 9, gate: 'hold', lo: 57 },
  arp: { type: 'square', fmRatio: 2, fmIndex: 0, decay: 0.12, cutoff: 3500, q: 1, pan: -0.3, send: 0.3, lo: 69, order: 'up', mask: 'xxx.xxx.xxx.xxx.' },
  lead: { type: 'sawtooth', detune: 8, cutoff: 2800, q: 1.2, vibRate: 5.5, vibDepth: 8, pan: 0.25, send: 0.3, glide: 0.015, attack: 0.012, pool: 'lyrical', lo: 67, hi: 86 },
  drums: { style: 'four', kick: [150, 48, 0.22], snare: [200, 1900, 0.8, 0.14], hat: [8500, 0.028] },
  delay: { steps: 3, fb: 0.35, tone: 2800, level: 0.5 },
};

function patch(over) {
  const p = {};
  for (const k of Object.keys(BASE_PATCH)) p[k] = Object.assign({}, BASE_PATCH[k], over[k] || {});
  return p;
}

const WORKSHOP_PATCH = {
  bass: { type: 'square', sub: 0.5, cutoff: 420, env: 900, decay: 0.12, q: 2, style: 'roll' },
  pad: { type: 'triangle', cutoff: 1800, q: 0.7, detune: 6, gate: 'hold', lo: 57 },
  arp: { type: 'triangle', fmRatio: 2, fmIndex: 1.2, decay: 0.16, cutoff: 3200, lo: 69, order: 'updown', mask: 'x.xxx.x.x.xxx.x.' },
  lead: { type: 'square', detune: 5, cutoff: 2400, q: 1.5, vibRate: 5.5, vibDepth: 7, glide: 0.012, pool: 'lyrical', lo: 66, hi: 86 },
  drums: { style: 'shuffle', kick: [140, 50, 0.2], snare: [200, 1700, 0.9, 0.13], hat: [7500, 0.028] },
  delay: { steps: 3, fb: 0.3, tone: 2400, level: 0.45 },
};

/**
 * The songs. `root` is the tonic as a MIDI note in the bass octave; `prog` is a list of four-bar phrases of chord
 * roots as scale degrees (0-based); `penta` is the five-note set sound effects and stingers are tuned to; `mix` is
 * the per-layer level correction that brings this patch to the common balance (racing, intensity 1, default music
 * volume, RMS before the limiter: drums -33.1 dB, bass -32.2, pad -35.6, arp -35.6, lead -34.1, together -26.9;
 * measured by tools/audio-check.html, "Music layers alone", and to be re-derived whenever a patch changes: new mix
 * = old mix x 10^((target - measured) / 20)).
 */
export const SONGS = Object.freeze({
  menu: {
    id: 'menu', name: 'Garage', bpm: 108, root: 38, scale: SCALES.dorian, penta: [0, 3, 5, 7, 10], swing: 0.12,
    prog: [[0, 3, 0, 6], [0, 3, 2, 6]],
    mix: { drums: 1.15, bass: 0.63, pad: 0.88, arp: 1.29, lead: 0.82 },
    patch: patch(Object.assign({}, WORKSHOP_PATCH, { arp: Object.assign({}, WORKSHOP_PATCH.arp, { order: 'up', decay: 0.22 }) })),
  },
  workshop: {
    id: 'workshop', name: 'The Workbench', bpm: 112, root: 38, scale: SCALES.dorian, penta: [0, 3, 5, 7, 10], swing: 0.2,
    prog: [[0, 3, 0, 6], [0, 3, 2, 6]],
    mix: { drums: 1.15, bass: 0.63, pad: 0.88, arp: 1.43, lead: 0.8 },
    patch: patch(WORKSHOP_PATCH),
  },
  arcade: {
    id: 'arcade', name: 'Neon Arcade', bpm: 128, root: 45, scale: SCALES.minor, penta: [0, 3, 5, 7, 10], swing: 0,
    prog: [[0, 5, 2, 6], [0, 5, 3, 6]],
    mix: { drums: 0.86, bass: 0.69, pad: 1.19, arp: 1.1, lead: 0.77 },
    patch: patch({
      bass: { type: 'square', sub: 0.3, cutoff: 700, env: 1500, decay: 0.1, q: 3, style: 'drive' },
      pad: { type: 'sawtooth', cutoff: 1500, detune: 9, gate: 'pump', lo: 57 },
      arp: { type: 'square', fmIndex: 0, decay: 0.09, cutoff: 4200, lo: 69, order: 'octave', mask: 'xxx.xxx.xxx.xxx.' },
      lead: { type: 'square', detune: 8, cutoff: 3200, q: 1, vibRate: 6, vibDepth: 8, glide: 0.008, pool: 'driving', lo: 69, hi: 88 },
      drums: { style: 'four', kick: [160, 48, 0.2], snare: [210, 2200, 0.8, 0.12], hat: [8500, 0.025] },
      delay: { steps: 3, fb: 0.35, tone: 3000, level: 0.5 },
    }),
  },
  rooftop: {
    id: 'rooftop', name: 'Night Rooftop', bpm: 122, root: 42, scale: SCALES.minor, penta: [0, 3, 5, 7, 10], swing: 0,
    prog: [[0, 5, 3, 6], [0, 6, 5, 6]],
    mix: { drums: 0.99, bass: 0.91, pad: 1.19, arp: 1.62, lead: 1.4 },
    patch: patch({
      bass: { type: 'sawtooth', sub: 0.5, cutoff: 480, env: 1400, decay: 0.14, q: 4, style: 'drive' },
      pad: { type: 'sawtooth', cutoff: 1700, detune: 11, gate: 'pump', lo: 54 },
      arp: { type: 'sawtooth', fmIndex: 0, decay: 0.13, cutoff: 2600, q: 3, lo: 66, order: 'up', mask: 'x.xxx.xxx.xxx.xx' },
      lead: { type: 'sawtooth', detune: 10, cutoff: 2800, vibRate: 5, vibDepth: 9, glide: 0.03, attack: 0.02, pool: 'lyrical', lo: 66, hi: 85 },
      drums: { style: 'break', kick: [150, 45, 0.24], snare: [180, 1900, 0.7, 0.17], hat: [9000, 0.03] },
      delay: { steps: 3, fb: 0.4, tone: 2600, level: 0.55 },
    }),
  },
  canyon: {
    id: 'canyon', name: 'Dusk Canyon', bpm: 104, root: 40, scale: SCALES.phrygianDominant, penta: [0, 4, 5, 7, 10], swing: 0,
    prog: [[0, 1, 0, 6], [0, 1, 3, 0]],
    mix: { drums: 1.05, bass: 0.76, pad: 1.05, arp: 1.82, lead: 1.16 },
    patch: patch({
      bass: { type: 'triangle', sub: 0.6, cutoff: 500, env: 500, decay: 0.2, q: 1, style: 'drone' },
      pad: { type: 'sawtooth', cutoff: 1100, q: 0.6, detune: 8, gate: 'hold', lo: 52 },
      arp: { type: 'triangle', fmRatio: 1, fmIndex: 1.8, decay: 0.2, cutoff: 3500, lo: 64, order: 'skip', mask: 'x..x..x.x..x..x.' },
      lead: { type: 'triangle', detune: 4, cutoff: 2600, vibRate: 5, vibDepth: 14, glide: 0.05, attack: 0.015, pool: 'syncop', lo: 64, hi: 83 },
      drums: { style: 'half', kick: [120, 45, 0.3], snare: [160, 1400, 0.7, 0.2], hat: [6000, 0.04] },
      delay: { steps: 6, fb: 0.42, tone: 2000, level: 0.6 },
    }),
  },
  icecave: {
    id: 'icecave', name: 'Glacier Cave', bpm: 134, root: 37, scale: SCALES.minor, penta: [0, 3, 5, 7, 10], swing: 0,
    prog: [[0, 3, 5, 4], [0, 5, 3, 4]],
    mix: { drums: 1.07, bass: 0.9, pad: 0.88, arp: 0.93, lead: 0.98 },
    patch: patch({
      bass: { type: 'sawtooth', sub: 0.6, cutoff: 380, env: 800, decay: 0.09, q: 2, style: 'pulse' },
      pad: { type: 'triangle', cutoff: 2600, q: 0.7, detune: 5, gate: 'hold', lo: 61 },
      arp: { type: 'sine', fmRatio: 3.5, fmIndex: 2.2, decay: 0.22, cutoff: 7000, lo: 73, order: 'cascade', mask: 'x.x.x.xxx.x.x.xx' },
      lead: { type: 'sine', detune: 3, cutoff: 5000, vibRate: 4.5, vibDepth: 6, glide: 0.02, pool: 'sparse', lo: 73, hi: 92 },
      drums: { style: 'sparse', kick: [130, 50, 0.18], snare: [230, 3000, 1.2, 0.1], hat: [10500, 0.02] },
      delay: { steps: 3, fb: 0.5, tone: 4200, level: 0.65 },
    }),
  },
  finale: {
    id: 'finale', name: 'Finals Night', bpm: 140, root: 38, scale: SCALES.minor, penta: [0, 3, 5, 7, 10], swing: 0,
    prog: [[0, 6, 5, 4], [0, 5, 2, 6]],
    mix: { drums: 0.79, bass: 0.9, pad: 1.74, arp: 1.64, lead: 1.35 },
    patch: patch({
      bass: { type: 'sawtooth', sub: 0.5, cutoff: 600, env: 2000, decay: 0.1, q: 4, style: 'drive' },
      pad: { type: 'sawtooth', cutoff: 2000, detune: 12, gate: 'stab', lo: 57 },
      arp: { type: 'sawtooth', fmIndex: 0, decay: 0.1, cutoff: 3600, q: 2, lo: 69, order: 'octave', mask: 'xxxxxxx.xxxxxxx.' },
      lead: { type: 'sawtooth', detune: 12, cutoff: 3400, vibRate: 6, vibDepth: 8, glide: 0.015, pool: 'driving', lo: 69, hi: 88 },
      drums: { style: 'four', kick: [165, 46, 0.22], snare: [200, 2000, 0.8, 0.15], hat: [9000, 0.025] },
      delay: { steps: 3, fb: 0.35, tone: 3000, level: 0.5 },
    }),
  },
});

/**
 * Song for a venue id (unknown ids fall back to the menu song).
 * @param {string} venueId
 * @returns {object}
 */
export function songFor(venueId) {
  return SONGS[venueId] || SONGS.menu;
}

/**
 * Semitones above the tonic of scale degree `deg` (any integer; 7 degrees per octave).
 * @param {number[]} scale
 * @param {number} deg
 * @returns {number}
 */
export function semis(scale, deg) {
  const o = Math.floor(deg / 7);
  return 12 * o + scale[deg - 7 * o];
}

/**
 * Fold a MIDI note into [lo, hi] by octaves.
 * @param {number} m
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
export function fold(m, lo, hi) {
  let x = m;
  while (x < lo) x += 12;
  while (x > hi) x -= 12;
  return x;
}

const CHORD_TONES = [0, 2, 4, 7, 9];

/**
 * Generate a one-bar lead motif: a rhythm from the pool and a stepwise walk in chord-relative scale steps that
 * lands on chord tones on the beat. `ending` makes the last note the chord root or its octave.
 * @param {import('../core/prng.js').Rng} rng
 * @param {string} pool key of LEAD_RHYTHMS
 * @param {boolean} [ending]
 * @returns {{ step: number, len: number, deg: number }[]}
 */
export function makeMotif(rng, pool, ending = false) {
  const rhythm = rng.pick(LEAD_RHYTHMS[pool] || LEAD_RHYTHMS.lyrical);
  const notes = [];
  let d = rng.pick([4, 7, 2, 4]);
  for (let i = 0; i < 16; i++) {
    const ch = rhythm[i];
    if (ch === '.') continue;
    if (notes.length) d += rng.weighted([[-2, 2], [-1, 4], [1, 4], [2, 2], [0, 1], [3, 1], [-3, 1]]);
    if (d < 0) d = 1;
    if (d > 9) d = 8;
    if (i % 4 === 0 && CHORD_TONES.indexOf(d) < 0) {
      let best = CHORD_TONES[0];
      for (const c of CHORD_TONES) if (Math.abs(c - d) < Math.abs(best - d)) best = c;
      d = best;
    }
    notes.push({ step: i, len: Number(ch), deg: d });
  }
  if (ending && notes.length) notes[notes.length - 1].deg = notes[notes.length - 1].deg >= 5 ? 7 : 0;
  return notes;
}
