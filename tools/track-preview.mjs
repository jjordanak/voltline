#!/usr/bin/env node
// Voltline — top-down track previews.
//
//   node tools/track-preview.mjs                 every layout + 12 generated tracks + two contact sheets
//   node tools/track-preview.mjs --only fire_escape [--variants]
//   node tools/track-preview.mjs --gen 12 [--seed 1] [--tier 5]
//   node tools/track-preview.mjs --out /tmp/voltline/tracks
//
// Writes PNGs to /tmp/voltline/tracks/ (rasterised by Python PIL; Node only computes the drawing list).
// What the picture shows: deck coloured by height (drawn low to high, so a bridge covers what it crosses),
// deck edges tinted orange where banked (magenta where off-camber), lane centre lines, cyan lane dividers in
// lane-change zones, yellow charge strips, pink slick patches, white-edged tunnel, red centreline on crests,
// the start line, grid slots and direction arrow, corner numbers coloured by severity, bridge labels, and a
// height profile along the lap with zones (cyan), corners (grey) and features per lane underneath.
// Tracks that fail validation are still drawn, with their errors printed in red.

import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { compileTrack, poseAt, LAYOUT_LIST, generateTrackDef } from '../src/core/track/index.js';

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : dflt;
};
const flag = (name) => args.includes('--' + name);
const OUT = arg('out', '/tmp/voltline/tracks');
const ONLY = arg('only', null);
const GEN = flag('no-gen') || (ONLY && !flag('gen')) ? 0 : Number(arg('gen', 12));
const SEED0 = Number(arg('seed', 1));
const TIER = arg('tier', null);

const BG = '#0d1117';
const SEV = ['#7ee787', '#b8e05a', '#ffd23f', '#ff9a3c', '#ff5d5d'];

function hex(r, g, b) {
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + h(r) + h(g) + h(b);
}
function mix(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return hex(pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t);
}
function deckColour(z, zMin, zMax) {
  const span = Math.max(6, zMax - zMin);
  const t = Math.max(0, Math.min(1, (z - zMin) / span));
  return t < 0.5 ? mix('#27303d', '#3f5f96', t * 2) : mix('#3f5f96', '#9fc0ff', (t - 0.5) * 2);
}

/**
 * Drawing list for one track inside the rectangle (x0, y0, w, h).
 * @returns {any[]} ops for the PIL renderer
 */
function drawTrack(track, x0, y0, w, h, compact) {
  const ops = [];
  const titleH = compact ? 18 : 44;
  const profH = compact ? 0 : 120;
  const pad = compact ? 8 : 26;
  const b = track.bounds;
  const m = track.deckHalf + (compact ? 6 : 16);
  const bw = b.maxX - b.minX + 2 * m;
  const bh = b.maxY - b.minY + 2 * m;
  const aw = w - 2 * pad;
  const ah = h - titleH - profH - 2 * pad;
  const sc = Math.min(aw / bw, ah / bh);
  const ox = x0 + pad + (aw - bw * sc) / 2;
  const oy = y0 + titleH + pad + (ah - bh * sc) / 2;
  const X = (x) => ox + (x - (b.minX - m)) * sc;
  const Y = (y) => oy + ((b.maxY + m) - y) * sc;
  const { N, ds, L, lanes, deckHalf } = track;
  const pose = {};
  const P = (s, d) => { poseAt(track, s, d, pose); return [X(pose.x), Y(pose.y)]; };
  const inRange = (list, s) => list.some((r) => s >= r.s0 && s < r.s1);
  const zones = track.zones;
  const tunnels = track.features.filter((f) => f.type === 'tunnel');
  const crests = track.hazards.filter((q) => q.type === 'crest');

  // Slices, drawn low to high.
  const order = [];
  for (let i = 0; i < N; i++) order.push(i);
  const zMid = (i) => 0.5 * (track.z[i] + track.z[(i + 1) % N]);
  order.sort((p, q) => (zMid(p) - zMid(q)) || (p - q));
  const lw = compact ? 1 : 1.5;
  for (const i of order) {
    const sa = i * ds;
    const sb = (i + 1) * ds;
    const sm = sa + 0.5 * ds;
    const l0 = P(sa, deckHalf);
    const r0 = P(sa, -deckHalf);
    const l1 = P(sb, deckHalf);
    const r1 = P(sb, -deckHalf);
    ops.push(['p', deckColour(zMid(i), track.zMin, track.zMax), [...l0, ...l1, ...r1, ...r0]]);
    const tb = track.tanBank[i];
    let edge = '#aab4c2';
    if (tb !== 0) {
      const helpful = tb * (track.kPhys[i] >= 0 ? 1 : -1) >= 0;
      edge = mix('#aab4c2', helpful ? '#ff8a1f' : '#ff2fd0', Math.min(1, Math.abs(tb) / 0.36 + 0.35));
    }
    const tun = inRange(tunnels, sm);
    ops.push(['l', tun ? '#ffffff' : edge, tun ? lw * 2.2 : lw, [...l0, ...l1]]);
    ops.push(['l', tun ? '#ffffff' : edge, tun ? lw * 2.2 : lw, [...r0, ...r1]]);
    const inZone = inRange(zones, sm);
    for (let l = 0; l < lanes; l++) {
      const d = track.offsets[l];
      let col = '#5b6779';
      let wd = compact ? 0.8 : 1;
      if (track.strip[l][i]) { col = '#ffd23f'; wd = Math.max(2, 1.7 * sc); } else if (track.surf[l][i] < 1) { col = '#ff4fa3'; wd = Math.max(2, 1.7 * sc); }
      ops.push(['l', col, wd, [...P(sa, d), ...P(sb, d)]]);
      if (inZone && l > 0 && (Math.floor(sm / 4) % 2 === 0)) {
        const dd = d + 1.5;
        ops.push(['l', '#35e0ff', compact ? 1 : 1.6, [...P(sa, dd), ...P(sb, dd)]]);
      }
    }
    if (inRange(crests, sm)) ops.push(['l', '#ff3b3b', compact ? 1.5 : 3, [...P(sa, 0), ...P(sb, 0)]]);
  }
  // Start line, arrow, grid.
  ops.push(['l', '#ffffff', compact ? 2 : 4, [...P(0, deckHalf + 2), ...P(0, -deckHalf - 2)]]);
  if (!compact) {
    const a0 = P(8, 0);
    const a1 = P(22, 0);
    const a2 = P(17, 2.2);
    const a3 = P(17, -2.2);
    ops.push(['l', '#ffffff', 2, [...a0, ...a1]], ['l', '#ffffff', 2, [...a2, ...a1, ...a3]]);
    for (const g of track.grid) {
      const d = track.offsets[g.lane];
      ops.push(['p', '#e6edf3', [...P(g.s - 2, d + 0.9), ...P(g.s + 2, d + 0.9), ...P(g.s + 2, d - 0.9), ...P(g.s - 2, d - 0.9)]]);
    }
    // Corner labels on the outside of the apex.
    for (const c of track.corners) {
      const p = P(c.sApex, -c.dir * (deckHalf + 9));
      ops.push(['t', SEV[c.severity - 1], 13, p[0], p[1], `${c.id}`, 'mm']);
    }
    for (const br of track.bridges) {
      const p = P(br.sUpper + 2 * deckHalf + 14, deckHalf + 16);
      ops.push(['t', '#9fc0ff', 12, p[0], p[1], `over +${br.clearance.toFixed(1)} m`, 'mm']);
    }
    for (const hz of track.hazards) {
      if (hz.type !== 'pinch') continue;
      const p = P(0.5 * (hz.s0 + hz.s1), -(deckHalf + 12));
      ops.push(['t', '#ff4fa3', 12, p[0], p[1], `pinch (lane ${hz.lane} clean)`, 'mm']);
    }
    // Station ticks every 100 m.
    for (let s = 100; s < L - 30; s += 100) {
      const p = P(s, deckHalf + 5);
      ops.push(['l', '#6e7b8c', 1, [...P(s, deckHalf), ...P(s, deckHalf + 2.5)]]);
      ops.push(['t', '#6e7b8c', 10, p[0], p[1], String(s), 'mm']);
    }
    // Scale bar.
    const bx = x0 + pad;
    const by = y0 + h - profH - 10;
    ops.push(['l', '#e6edf3', 2, [bx, by, bx + 100 * sc, by]], ['t', '#e6edf3', 11, bx + 100 * sc + 6, by, '100 m', 'lm']);
  }
  // Title.
  const sev = track.corners.map((c) => c.severity).join('');
  const v = (track.variant.reverse ? ' R' : '') + (track.variant.mirror ? ' M' : '');
  if (compact) {
    ops.push(['t', track.errors ? '#ff5d5d' : '#e6edf3', 11, x0 + 6, y0 + 9, `${track.id}${v}  ${track.L.toFixed(0)} m  ${lanes}L  z${track.zones.length}  ${sev}${track.errors ? '  INVALID' : ''}`, 'lm']);
  } else {
    ops.push(['t', '#e6edf3', 17, x0 + pad, y0 + 14, `${track.name}${v}  (${track.id}${track.slot ? ', ' + track.slot : ''}${track.venue ? ', ' + track.venue : ''})`, 'lm']);
    ops.push(['t', '#9aa7b8', 12, x0 + pad, y0 + 34,
      `L ${track.L.toFixed(1)} m · ${lanes} lanes · turning ${track.turning} · ${track.zones.length} zones · ${track.corners.length} corners (severity ${sev}) · `
      + `z ${track.zMin.toFixed(1)}…${track.zMax.toFixed(1)} m · grip ${track.trackGrip} · difficulty ${track.difficulty} · ${track.bridges.length} overlap region(s)`, 'lm']);
    if (track.errors) {
      track.errors.slice(0, 6).forEach((e, k) => ops.push(['t', '#ff5d5d', 11, x0 + pad, y0 + titleH + 12 + 14 * k, `${e.code}: ${e.msg}`.slice(0, 170), 'lm']));
    }
  }
  // Height profile.
  if (profH) {
    const px0 = x0 + pad + 30;
    const pw = w - 2 * pad - 40;
    const base = y0 + h - 34;
    const top = y0 + h - profH + 12;
    const zLo = Math.min(0, track.zMin);
    const zHi = Math.max(zLo + 6, track.zMax);
    const SX = (s) => px0 + (s / L) * pw;
    const SY = (zz) => base - ((zz - zLo) / (zHi - zLo)) * (base - top);
    for (const c of track.corners) ops.push(['p', '#1b2330', [SX(c.s0), top - 4, SX(c.s1), top - 4, SX(c.s1), base, SX(c.s0), base]]);
    const poly = [SX(0), base];
    for (let i = 0; i <= N; i++) poly.push(SX(i * ds), SY(track.z[i % N]));
    poly.push(SX(L), base);
    ops.push(['p', '#3f5f96', poly]);
    ops.push(['l', '#6e7b8c', 1, [SX(0), base, SX(L), base]]);
    for (const c of track.corners) ops.push(['t', SEV[c.severity - 1], 9, SX(0.5 * (c.s0 + c.s1)), top - 8, String(c.id), 'mm']);
    for (const q of crests) ops.push(['l', '#ff3b3b', 3, [SX(q.s0), base + 2, SX(q.s1), base + 2]]);
    for (const zn of zones) ops.push(['l', '#35e0ff', 3, [SX(zn.s0), base + 7, SX(zn.s1), base + 7]]);
    for (const br of track.bridges) {
      ops.push(['l', '#9fc0ff', 2, [SX(br.upper[0]), top - 1, SX(br.upper[1]), top - 1]]);
      ops.push(['l', '#56657a', 2, [SX(br.lower[0]), top - 1, SX(br.lower[1]), top - 1]]);
    }
    for (const ft of track.features) {
      const row = base + 12 + (ft.lane < 0 ? lanes : ft.lane) * 4;
      const col = ft.type === 'charge' ? '#ffd23f' : (ft.type === 'slick' ? '#ff4fa3' : '#ffffff');
      ops.push(['l', col, 3, [SX(ft.s0), row, SX(ft.s1), row]]);
    }
    ops.push(['t', '#9aa7b8', 10, px0 - 6, SY(zHi), `${zHi.toFixed(0)} m`, 'rm'], ['t', '#9aa7b8', 10, px0 - 6, SY(zLo), `${zLo.toFixed(0)}`, 'rm']);
    ops.push(['t', '#6e7b8c', 10, px0 - 6, base + 14, 'lanes', 'rm']);
    for (let k = 1; k < 3; k++) ops.push(['l', '#56657a', 1, [SX((L * k) / 3), top, SX((L * k) / 3), base]]);
  }
  return ops;
}

const PY = `
import json, sys
from PIL import Image, ImageDraw, ImageFont
job = json.load(sys.stdin)
S = job['scale']
img = Image.new('RGB', (job['w'] * S, job['h'] * S), job['bg'])
d = ImageDraw.Draw(img)
fonts = {}
def font(size):
    if size not in fonts:
        try:
            fonts[size] = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', size * S)
        except Exception:
            fonts[size] = ImageFont.load_default(size * S)
    return fonts[size]
for op in job['ops']:
    k = op[0]
    if k == 'p':
        d.polygon([v * S for v in op[2]], fill=op[1])
    elif k == 'l':
        d.line([v * S for v in op[3]], fill=op[1], width=max(1, int(round(op[2] * S))))
    elif k == 't':
        d.text((op[3] * S, op[4] * S), op[5], fill=op[1], font=font(op[2]), anchor=op[6])
img = img.resize((job['w'], job['h']), Image.LANCZOS)
img.save(job['out'])
`;

function render(out, w, h, ops) {
  const job = JSON.stringify({ out, w, h, scale: 2, bg: BG, ops });
  const r = spawnSync('python3', ['-c', PY], { input: job, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('PIL renderer failed: ' + (r.stderr || r.error));
}

function compile(def, variant) {
  return compileTrack(def, { ...variant, strict: false });
}

function summary(t) {
  const v = (t.variant.reverse ? 'R' : '') + (t.variant.mirror ? 'M' : '');
  return `${(t.id + (v ? ':' + v : '')).padEnd(26)} L ${t.L.toFixed(1).padStart(7)}  lanes ${t.lanes}  zones ${t.zones.length}  corners ${String(t.corners.length).padStart(2)}  `
    + `bridges ${t.bridges.length}  z ${t.zMin.toFixed(1)}…${t.zMax.toFixed(1)}  ${t.errors ? 'INVALID: ' + t.errors.map((e) => e.code).join(',') : 'ok'}`;
}

function sheet(file, tracks, cols) {
  const cw = 420;
  const ch = 330;
  const rows = Math.ceil(tracks.length / cols);
  const ops = [];
  tracks.forEach((t, k) => {
    const x0 = (k % cols) * cw;
    const y0 = Math.floor(k / cols) * ch;
    ops.push(...drawTrack(t, x0, y0, cw, ch, true));
    ops.push(['l', '#222b38', 1, [x0, y0, x0 + cw, y0, x0 + cw, y0 + ch, x0, y0 + ch, x0, y0]]);
  });
  render(file, cols * cw, rows * ch, ops);
}

mkdirSync(OUT, { recursive: true });
const made = [];

// Layouts.
const layoutTracks = [];
for (const def of LAYOUT_LIST) {
  if (ONLY && def.id !== ONLY) continue;
  const variants = flag('variants') ? [{}, { reverse: true }, { mirror: true }] : [{}];
  for (const v of variants) {
    const t = compile(def, v);
    const name = def.id + (v.reverse ? '_r' : '') + (v.mirror ? '_m' : '');
    render(`${OUT}/${name}.png`, 1100, 860, drawTrack(t, 0, 0, 1100, 860, false));
    console.log(summary(t));
    if (t.errors) for (const e of t.errors) console.log(`    ${e.code}: ${e.msg}`);
    made.push(`${OUT}/${name}.png`);
    if (!v.reverse && !v.mirror) layoutTracks.push(t);
  }
}
if (!ONLY && layoutTracks.length) {
  sheet(`${OUT}/sheet-layouts.png`, layoutTracks, 4);
  made.push(`${OUT}/sheet-layouts.png`);
}

// Generated tracks.
if (GEN > 0) {
  const tiers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 5, 8];
  const tops = [46, 46, 46, 56.6, 56.6, 56.6, 67.3, 67.3, 72.2, 72.2, 82.4, 64];
  const gens = [];
  for (let k = 0; k < GEN; k++) {
    const tier = TIER ? Number(TIER) : tiers[k % tiers.length];
    const spec = { seed: SEED0 + k, tier, vTopRef: tops[k % tops.length] };
    const def = generateTrackDef(spec);
    const t = compile(def, {});
    const name = `gen_${String(k + 1).padStart(2, '0')}`;
    render(`${OUT}/${name}.png`, 1100, 860, drawTrack(t, 0, 0, 1100, 860, false));
    console.log(summary(t) + `   [seed ${spec.seed} tier ${tier} vTop ${spec.vTopRef}]`);
    if (t.errors) for (const e of t.errors) console.log(`    ${e.code}: ${e.msg}`);
    made.push(`${OUT}/${name}.png`);
    gens.push(t);
  }
  sheet(`${OUT}/sheet-generated.png`, gens, 4);
  made.push(`${OUT}/sheet-generated.png`);
}
console.log(`wrote ${made.length} PNG(s) to ${OUT}`);
