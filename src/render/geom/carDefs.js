// Voltline render — the ten car definitions (04 §5.4, silhouettes from 02 §3.2). Pure data, no Three.js.
//
// Section rows are `[x, w, yb, ys, yr, wr]` in metres, rear to front (04 §5.2). Part positions are `(x, y, z)`,
// sizes `(length x, height y, width z)`; `mirror` duplicates a part at −z. Every shape here is original: no car
// is modelled on a real vehicle.

const box = (c, s, mat, o) => ({ t: 'box', c, s, mat, ...o });
const wedge = (c, s, dir, mat, o) => ({ t: 'wedge', c, s, dir, mat, ...o });
const cyl = (c, r, len, axis, mat, o) => ({ t: 'cyl', c, r, len, axis, mat, ...o });
const disc = (c, r, facing, mat, o) => ({ t: 'disc', c, r, facing, mat, ...o });
const sph = (c, rad, mat, o) => ({ t: 'sph', c, rad, mat, ...o });
const bar = (a, b, thick, mat, o) => ({ t: 'bar', a, b, thick, mat, ...o });
const M = { mirror: true };
// Squared wheel-arch flare round a wheel at x (radius r): outline in the side view relative to the wheel centre.
const boxFlare = (x, r, w, top, mat, o) => ({
  t: 'flare', x, cy: r, band: o?.band ?? 0.09, z0: o?.z0 ?? 0.80, z1: o?.z1 ?? 0.90, mat, mirror: true, crease: 30,
  pts: [[-w, r - 0.06], [-w, top - 0.14], [-w + 0.14, top], [w - 0.14, top], [w, top - 0.14], [w, r - 0.06]],
});

const nib = {
  // A one-box wedge: short bonnet, long raked screen, and a roof that keeps climbing to an upright tail
  // (the tallest point of the car is at the back, which is what tells it from the Skitter at a glance).
  id: 'nib', name: 'Nib', classId: 'C', subdiv: 1, crease: 40,
  lofts: [{
    rows: [
      [-2.00, 0.80, 0.34, 0.78, 0.82, 0.62],
      [-1.90, 0.86, 0.22, 0.88, 1.42, 0.66], // upright tail
      [-1.20, 0.90, 0.18, 0.88, 1.46, 0.68], // roof peak, far back
      [-0.30, 0.90, 0.18, 0.84, 1.37, 0.68],
      [0.55, 0.90, 0.18, 0.78, 1.15, 0.64], // top of the screen
      [1.25, 0.89, 0.18, 0.72, 0.76, 0.68], // windscreen base, well forward
      [1.65, 0.86, 0.20, 0.62, 0.65, 0.66],
      [1.92, 0.80, 0.24, 0.52, 0.54, 0.60],
      [2.00, 0.74, 0.30, 0.46, 0.48, 0.52],
    ],
    sideGlass: [-1.66, 0.98], screens: [[0.55, 1.25], [-2.00, -1.90]], pillars: [-0.46],
  }],
  wheels: {
    style: 'disc5', tint: 'rim',
    front: { x: 1.28, r: 0.31, width: 0.26, track: 1.56 },
    rear: { x: -1.30, r: 0.31, width: 0.26, track: 1.56 },
  },
  parts: [
    // Two oversized round lamps in chrome pods that grow out of the bonnet.
    cyl([1.80, 0.50, 0.48], 0.19, 0.42, 'x', 'chrome', M),
    disc([2.012, 0.50, 0.48], 0.165, '+x', 'head', M),
    box([-2.01, 0.72, 0], [0.04, 0.07, 1.30], 'tail'),
    box([0, 0.24, 0.905], [1.9, 0.04, 0.02], 'strip', M),
    box([1.02, 0.84, 0.86], [0.12, 0.08, 0.08], 'paint', M),
    box([2.02, 0.30, 0], [0.06, 0.10, 1.20], 'trim'),
    box([-2.02, 0.36, 0], [0.06, 0.10, 1.50], 'trim'),
  ],
  number: { side: [0.10, 0.54, 0.22], top: [-0.75, 0, 0.30] },
  doors: [-0.46, 0.86],
};

const thimble = {
  id: 'thimble', name: 'Thimble', classId: 'C', subdiv: 2, crease: 70,
  lofts: [{
    rows: [
      [-2.00, 0.50, 0.40, 0.62, 0.66, 0.40],
      [-1.80, 0.66, 0.26, 0.74, 0.80, 0.46],
      [-1.30, 0.76, 0.20, 0.80, 1.20, 0.50],
      [-0.70, 0.78, 0.18, 0.80, 1.46, 0.54],
      [-0.10, 0.78, 0.18, 0.78, 1.52, 0.56],
      [0.50, 0.78, 0.18, 0.76, 1.40, 0.52],
      [1.00, 0.76, 0.20, 0.74, 0.98, 0.50],
      [1.35, 0.72, 0.22, 0.70, 0.73, 0.50],
      [1.80, 0.62, 0.28, 0.62, 0.65, 0.42],
      [2.00, 0.46, 0.38, 0.54, 0.56, 0.30],
    ],
    sideGlass: [-1.40, 1.22], screens: [[0.50, 1.35], [-1.80, -1.30]], wrapScreens: true,
  }],
  wheels: {
    style: 'disc5', tint: 'rim',
    front: { x: 1.22, r: 0.30, width: 0.22, track: 1.50 },
    rear: { x: -1.22, r: 0.30, width: 0.22, track: 1.50 },
  },
  parts: [
    // Bulging round fenders: domes that sit over each wheel like mudguards.
    sph([1.22, 0.36, 0.70], [0.50, 0.33, 0.20], 'paint', { mirror: true, latMin: 12, seg: 10, stacks: 4 }),
    sph([-1.22, 0.36, 0.70], [0.50, 0.33, 0.20], 'paint', { mirror: true, latMin: 12, seg: 10, stacks: 4 }),
    disc([-2.012, 0.53, 0], 0.11, '-x', 'tail'),
    cyl([-1.98, 0.53, 0], 0.135, 0.06, 'x', 'chrome'),
    disc([1.935, 0.56, 0.30], 0.095, '+x', 'head', M),
    cyl([1.88, 0.56, 0.30], 0.115, 0.10, 'x', 'chrome', M),
    box([-0.10, 1.535, 0], [0.9, 0.02, 0.06], 'strip'),
  ],
  number: { side: [-0.1, 0.50, 0.22], top: [1.62, 0, 0.18] },
  doors: [-0.55, 0.55],
};

const ratchet = {
  id: 'ratchet', name: 'Ratchet', classId: 'C', subdiv: 0, crease: 20,
  lofts: [{
    rows: [
      [-2.00, 0.88, 0.32, 0.76, 0.78, 0.84], // tailgate
      [-1.95, 0.90, 0.28, 0.78, 0.80, 0.86],
      [-0.45, 0.90, 0.28, 0.78, 0.80, 0.86], // bed floor (the walls are parts)
      [-0.40, 0.90, 0.28, 0.90, 1.50, 0.80], // cab back wall (hard break)
      [0.45, 0.90, 0.28, 0.90, 1.52, 0.80],
      [0.80, 0.90, 0.28, 0.90, 0.94, 0.82], // upright windscreen
      [1.85, 0.90, 0.30, 0.86, 0.90, 0.82], // flat bonnet
      [2.00, 0.88, 0.34, 0.78, 0.80, 0.80],
    ],
    sideGlass: [-0.28, 0.60], screens: [[0.45, 0.80], [-0.45, -0.40]],
  }],
  wheels: {
    style: 'steel8', tint: 'rim',
    front: { x: 1.25, r: 0.36, width: 0.30, track: 1.50 },
    rear: { x: -1.25, r: 0.36, width: 0.30, track: 1.50 },
  },
  parts: [
    // Bed walls and tailgate standing above the bed floor.
    box([-1.19, 0.85, 0.862], [1.56, 0.16, 0.07], 'paint', { mirror: true, lod1: true }),
    box([-1.965, 0.85, 0], [0.07, 0.16, 1.79], 'paint'),
    box([0.30, 1.59, 0], [0.14, 0.10, 0.90], 'trim', { lod1: true }),
    disc([0.372, 1.59, 0.14], 0.045, '+x', 'head', M),
    disc([0.372, 1.59, 0.36], 0.045, '+x', 'head', M),
    box([2.01, 0.66, 0.62], [0.04, 0.16, 0.22], 'head', M),
    box([-2.01, 0.60, 0.80], [0.04, 0.30, 0.10], 'tail', M),
    box([2.00, 0.42, 0], [0.10, 0.16, 1.70], 'trim'),
    box([-1.20, 0.94, 0.862], [1.4, 0.02, 0.04], 'strip', M),
    box([2.005, 0.66, 0], [0.03, 0.14, 0.86], 'trim'),
    box([-2.00, 0.38, 0], [0.10, 0.12, 1.70], 'trim'),
    box([0.70, 0.98, 0.86], [0.10, 0.14, 0.08], 'trim', M),
  ],
  paintOps: [
    { view: 'T', op: 'rect', x0: -1.93, x1: -0.47, z0: -0.82, z1: 0.82, color: 'trim' },
    { view: 'T', op: 'ribs', x0: -1.90, x1: -0.50, zs: [-0.56, -0.28, 0, 0.28, 0.56], color: '#2a2e36' },
  ],
  number: { side: [0.18, 0.58, 0.22], top: [1.32, 0, 0.30] },
  doors: [-0.30, 0.62],
};

const skitter = {
  id: 'skitter', name: 'Skitter', classId: 'B', subdiv: 1, crease: 30,
  lofts: [{
    rows: [
      [-2.00, 0.80, 0.32, 0.80, 0.84, 0.64],
      [-1.90, 0.84, 0.22, 0.86, 0.98, 0.66], // foot of the raked hatch
      [-1.10, 0.84, 0.18, 0.86, 1.29, 0.68], // roof trailing edge
      [-0.30, 0.84, 0.18, 0.82, 1.32, 0.68],
      [0.35, 0.84, 0.18, 0.78, 1.23, 0.66],
      [0.95, 0.84, 0.18, 0.74, 0.78, 0.70],
      [1.60, 0.84, 0.20, 0.68, 0.71, 0.68],
      [1.95, 0.82, 0.24, 0.60, 0.62, 0.64],
      [2.00, 0.78, 0.30, 0.52, 0.54, 0.60],
    ],
    sideGlass: [-1.50, 0.72], screens: [[0.35, 0.95], [-1.90, -1.10]], pillars: [-0.42],
  }],
  wheels: {
    style: 'rally6', tint: 'paint2',
    front: { x: 1.15, r: 0.33, width: 0.26, track: 1.52 },
    rear: { x: -1.15, r: 0.33, width: 0.26, track: 1.52 },
  },
  archFlat: 1,
  parts: [
    // Box arches.
    boxFlare(1.15, 0.33, 0.50, 0.80, 'paint', { z0: 0.82, z1: 0.90 }),
    boxFlare(-1.15, 0.33, 0.50, 0.80, 'paint', { z0: 0.82, z1: 0.90 }),
    wedge([0.10, 1.335, 0], [0.40, 0.11, 0.32], '-x', 'trim'),
    // Big rally wing standing over the raked hatch on two plates.
    box([-1.84, 1.33, 0], [0.38, 0.04, 1.56], 'paint2', { rot: [0, 0, 7] }),
    { t: 'prism', pts: [[-2.02, 0.84], [-2.02, 1.345], [-1.66, 1.30], [-1.52, 1.02]], c: [0, 0, 0.70], thickness: 0.03,
      mat: 'paint2', mirror: true, lod1: true },
    // Four rally lamps on the nose.
    cyl([1.86, 0.78, 0.16], 0.11, 0.12, 'x', 'trim', M),
    cyl([1.86, 0.78, 0.42], 0.11, 0.12, 'x', 'trim', M),
    disc([1.925, 0.78, 0.16], 0.095, '+x', 'head', M),
    disc([1.925, 0.78, 0.42], 0.095, '+x', 'head', M),
    box([-2.01, 0.70, 0.60], [0.04, 0.12, 0.18], 'tail', M),
    box([-1.56, 0.24, 0.80], [0.03, 0.22, 0.22], 'trim', M),
    box([-0.35, 1.335, 0], [0.8, 0.02, 0.06], 'strip'),
    box([2.02, 0.36, 0], [0.06, 0.12, 1.50], 'trim'),
  ],
  number: { side: [0.0, 0.54, 0.22], top: [1.36, 0, 0.24] },
  doors: [-0.42, 0.64],
};

const filament = {
  id: 'filament', name: 'Filament', classId: 'B', subdiv: 2, crease: 45,
  lofts: [{
    rows: [
      [-2.00, 0.82, 0.34, 0.74, 0.77, 0.66],
      [-1.85, 0.88, 0.22, 0.80, 0.84, 0.66],
      [-1.10, 0.90, 0.17, 0.80, 1.04, 0.60], // fastback
      [-0.45, 0.90, 0.16, 0.78, 1.16, 0.60], // roof peak, set back
      [0.10, 0.90, 0.16, 0.76, 1.10, 0.60],
      [0.60, 0.90, 0.16, 0.74, 0.78, 0.66],
      [1.40, 0.88, 0.17, 0.68, 0.71, 0.64], // long bonnet
      [1.90, 0.84, 0.20, 0.58, 0.60, 0.60],
      [2.00, 0.78, 0.28, 0.48, 0.50, 0.54],
    ],
    sideGlass: [-1.00, 0.42], screens: [[0.10, 0.60], [-1.70, -0.45]],
  }],
  wheels: {
    style: 'turbine10', tint: 'rim',
    front: { x: 1.30, r: 0.34, width: 0.28, track: 1.54 },
    rear: { x: -1.20, r: 0.34, width: 0.28, track: 1.54 },
  },
  parts: [
    box([2.008, 0.50, 0], [0.03, 0.035, 1.50], 'head'),
    box([-2.008, 0.70, 0], [0.03, 0.035, 1.56], 'tail'),
    box([-1.95, 0.84, 0], [0.12, 0.03, 1.40], 'paint'),
    box([0.05, 0.22, 0.905], [1.9, 0.04, 0.02], 'strip', M),
    box([2.01, 0.34, 0], [0.04, 0.10, 0.90], 'trim'),
    box([0.52, 0.82, 0.86], [0.12, 0.07, 0.08], 'paint', M),
  ],
  number: { side: [-0.15, 0.50, 0.22], top: [1.15, 0, 0.30] },
  doors: [-0.55, 0.50],
};

const anvil = {
  id: 'anvil', name: 'Anvil', classId: 'B', subdiv: 0, crease: 25,
  lofts: [{
    rows: [
      [-2.00, 0.90, 0.32, 0.80, 0.83, 0.82],
      [-1.90, 0.90, 0.24, 0.84, 0.87, 0.82],
      [-1.15, 0.90, 0.20, 0.84, 0.88, 0.80], // boot deck
      [-0.85, 0.90, 0.20, 0.84, 1.16, 0.66],
      [-0.20, 0.90, 0.20, 0.82, 1.22, 0.66], // chopped roof
      [0.25, 0.90, 0.20, 0.82, 1.18, 0.66],
      [0.65, 0.90, 0.20, 0.82, 0.86, 0.74],
      [1.85, 0.90, 0.22, 0.80, 0.83, 0.78], // long high bonnet
      [2.00, 0.90, 0.30, 0.72, 0.74, 0.80],
    ],
    sideGlass: [-0.70, 0.48], screens: [[0.25, 0.65], [-1.15, -0.85]],
  }],
  wheels: {
    style: 'deepdish5', tint: 'paint2',
    front: { x: 1.28, r: 0.34, width: 0.32, track: 1.48 },
    rear: { x: -1.22, r: 0.38, width: 0.32, track: 1.48 },
  },
  archFlat: 1,
  parts: [
    box([1.15, 0.90, 0], [0.70, 0.14, 0.46], 'trim'),
    box([1.508, 0.92, 0], [0.02, 0.05, 0.36], 'strip'),
    box([-2.01, 0.66, 0.34], [0.04, 0.14, 0.20], 'tail', M),
    box([-2.01, 0.66, 0.64], [0.04, 0.14, 0.20], 'tail', M),
    box([2.01, 0.62, 0.50], [0.04, 0.10, 0.14], 'head', M),
    box([2.01, 0.62, 0.72], [0.04, 0.10, 0.14], 'head', M),
    box([2.005, 0.62, 0], [0.03, 0.12, 0.70], 'trim'),
    cyl([-0.02, 0.17, 0.87], 0.05, 0.9, 'x', 'chrome', M),
    box([2.02, 0.38, 0], [0.08, 0.12, 1.76], 'trim'),
    box([-2.02, 0.42, 0], [0.08, 0.12, 1.76], 'trim'),
  ],
  paintOps: [
    { view: 'S', op: 'rect', x0: 0.80, x1: 1.76, y0: 0.70, y1: 0.78, color: 'trim' },
    { view: 'S', op: 'rect', x0: -1.74, x1: -0.70, y0: 0.72, y1: 0.80, color: 'trim' },
  ],
  number: { side: [-0.05, 0.54, 0.22], top: [-1.50, 0, 0.26] },
  doors: [-0.72, 0.50],
};

const glint = {
  id: 'glint', name: 'Glint', classId: 'A', subdiv: 0, crease: 15,
  lofts: [{
    rows: [
      [-2.00, 0.88, 0.30, 0.74, 0.76, 0.80],
      [-1.80, 0.90, 0.18, 0.78, 0.80, 0.78],
      [-0.90, 0.90, 0.14, 0.74, 0.92, 0.60],
      [-0.20, 0.90, 0.13, 0.68, 1.06, 0.56], // roof peak
      [0.35, 0.90, 0.13, 0.62, 1.00, 0.54],
      [1.10, 0.88, 0.13, 0.52, 0.55, 0.62], // windscreen base, far forward
      [1.70, 0.86, 0.14, 0.40, 0.42, 0.66],
      [2.00, 0.82, 0.18, 0.30, 0.31, 0.70], // knife-edge nose
    ],
    sideGlass: [-0.20, 0.92], screens: [[0.35, 1.10], [-0.90, -0.20]],
  }],
  wheels: {
    style: 'blade7', tint: 'rim',
    front: { x: 1.22, r: 0.30, width: 0.28, track: 1.50 },
    rear: { x: -1.25, r: 0.35, width: 0.30, track: 1.52 },
  },
  archGap: 0.045,
  parts: [
    // Folded fender blades: the front wheels stand taller than the knife-edge bonnet, so each gets a peaked cover.
    { t: 'prism', pts: [[0.74, 0.42], [0.74, 0.535], [1.06, 0.635], [1.34, 0.635], [1.82, 0.385], [1.82, 0.32]],
      c: [0, 0, 0.745], thickness: 0.31, mat: 'paint', mirror: true, crease: 15, lod1: true },
    box([-2.01, 0.52, 0.74], [0.04, 0.34, 0.04], 'tail', M),
    box([2.005, 0.245, 0.62], [0.03, 0.10, 0.04], 'head', M),
    box([2.005, 0.245, 0.72], [0.03, 0.10, 0.04], 'head', M),
    wedge([-0.55, 0.45, 0.905], [0.60, 0.22, 0.03], '+x', 'trim', M),
    box([-1.90, 0.24, 0.20], [0.30, 0.14, 0.03], 'trim', M),
    box([-1.90, 0.24, 0.50], [0.30, 0.14, 0.03], 'trim', M),
    box([-1.35, 0.875, 0], [0.9, 0.02, 0.05], 'strip', { rot: [0, 0, 7.6] }),
    box([-2.01, 0.52, 0], [0.03, 0.20, 1.30], 'trim'),
  ],
  number: { side: [0.15, 0.40, 0.18], top: [1.50, 0, 0.22] },
  doors: [-0.30, 0.70],
};

const cathode = {
  id: 'cathode', name: 'Cathode', classId: 'A', subdiv: 1, crease: 40,
  lofts: [{
    rows: [
      [-2.00, 0.90, 0.24, 0.62, 0.64, 0.86],
      [-1.70, 0.90, 0.14, 0.66, 0.68, 0.86],
      [-0.60, 0.90, 0.12, 0.60, 0.62, 0.84],
      [0.40, 0.90, 0.12, 0.50, 0.52, 0.82],
      [1.30, 0.90, 0.12, 0.46, 0.48, 0.80],
      [1.85, 0.88, 0.13, 0.36, 0.38, 0.78],
      [2.00, 0.84, 0.16, 0.26, 0.27, 0.74],
    ],
    arches: ['front'],
  }, {
    // Canopy: a second loft sitting on the body.
    rows: [
      [-1.50, 0.10, 0.60, 0.70, 0.74, 0.06],
      [-0.60, 0.34, 0.58, 0.86, 1.02, 0.20],
      [0.00, 0.42, 0.50, 0.84, 1.08, 0.26],
      [0.55, 0.40, 0.48, 0.72, 0.94, 0.24],
      [1.05, 0.26, 0.46, 0.52, 0.56, 0.16],
    ],
    sideGlass: [-0.30, 1.05], screens: [[0.00, 1.05]], wrapScreens: true, arches: false,
  }],
  wheels: {
    style: 'aero', tint: 'rim', glow: true,
    front: { x: 1.25, r: 0.34, width: 0.30, track: 1.50 },
    rear: { x: -1.20, r: 0.32, width: 0.30, track: 1.36 },
  },
  parts: [
    // Front fender pods: blunt-nosed domes over the wheels that carry the front U.
    sph([1.27, 0.46, 0.69], [0.58, 0.25, 0.205], 'paint', { mirror: true, latMin: -40, seg: 12, stacks: 4 }),
    { t: 'prism', pts: [[-0.35, 0.68], [-0.75, 1.02], [-1.90, 1.04], [-1.90, 0.66]], c: [0, 0, 0], thickness: 0.03, mat: 'paint2', lod1: true },
    box([-1.82, 1.03, 0], [0.34, 0.03, 1.78], 'paint2', { lod1: true }),
    box([-1.82, 0.84, 0.88], [0.40, 0.40, 0.03], 'paint2', { mirror: true, lod1: true }),
    // Rear U signature.
    box([-2.008, 0.34, 0], [0.03, 0.035, 1.50], 'tail'),
    box([-2.008, 0.465, 0.735], [0.03, 0.28, 0.035], 'tail', M),
    // Front U on each pod.
    box([1.825, 0.475, 0.63], [0.03, 0.13, 0.03], 'head', M),
    box([1.825, 0.475, 0.75], [0.03, 0.13, 0.03], 'head', M),
    box([1.825, 0.41, 0.69], [0.03, 0.03, 0.15], 'head', { mirror: true, lod1: false }),
    box([-1.325, 1.045, 0], [1.14, 0.02, 0.04], 'strip'),
    box([-2.01, 0.20, 0], [0.04, 0.10, 1.40], 'trim'),
  ],
  number: { side: [-0.55, 0.38, 0.19], top: [1.50, 0, 0.24] },
  doors: null,
};

const arclight = {
  id: 'arclight', name: 'Arclight', classId: 'S', subdiv: 1, crease: 35,
  lofts: [{
    rows: [
      [-2.00, 0.16, 0.30, 0.50, 0.52, 0.12],
      [-1.50, 0.30, 0.16, 0.66, 0.70, 0.18],
      [-0.80, 0.42, 0.12, 0.70, 0.96, 0.14], // airbox
      [-0.30, 0.46, 0.12, 0.62, 0.66, 0.30], // cockpit rear
      [0.30, 0.42, 0.12, 0.56, 0.58, 0.28], // cockpit front
      [1.00, 0.26, 0.14, 0.46, 0.48, 0.18],
      [1.70, 0.14, 0.18, 0.34, 0.35, 0.10],
      [2.00, 0.08, 0.20, 0.26, 0.27, 0.05],
    ],
    arches: false,
  }],
  wheels: {
    style: 'slick', tint: 'rim', glow: true,
    front: { x: 1.25, r: 0.33, width: 0.30, track: 1.50 },
    rear: { x: -1.30, r: 0.36, width: 0.38, track: 1.42 },
  },
  parts: [
    wedge([-0.30, 0.33, 0.60], [1.16, 0.36, 0.34], '-x', 'paint', M),
    box([-0.25, 0.12, 0], [1.30, 0.04, 1.50], 'trim'),
    box([0.10, 0.10, 0], [3.0, 0.04, 0.60], 'trim'),
    // Front wing.
    box([1.80, 0.16, 0], [0.42, 0.04, 1.76], 'paint2'),
    box([1.70, 0.23, 0], [0.22, 0.03, 1.70], 'paint2', { rot: [0, 0, -12] }),
    box([1.80, 0.22, 0.88], [0.42, 0.20, 0.03], 'paint2', M),
    // Tall rear wing.
    box([-1.80, 1.05, 0], [0.36, 0.04, 1.30], 'paint2', { lod1: true }),
    box([-1.92, 1.16, 0], [0.20, 0.03, 1.30], 'paint2'),
    box([-1.80, 0.87, 0.66], [0.50, 0.62, 0.03], 'paint', { mirror: true, lod1: true }),
    box([-1.75, 0.80, 0], [0.08, 0.50, 0.06], 'trim'),
    // Halo ring over the cockpit.
    { t: 'torus', c: [0.00, 0.84, 0], R: 0.36, r: 0.035, rot: [0, 0, -8], mat: 'strip' },
    box([0.36, 0.70, 0], [0.04, 0.26, 0.04], 'trim'),
    // Exposed guide blade.
    box([1.40, 0.08, 0], [0.50, 0.14, 0.03], 'trim'),
    box([1.40, 0.02, 0], [0.30, 0.02, 0.05], 'strip'),
    sph([-0.05, 0.70, 0], [0.15, 0.14, 0.14], 'paint2', { seg: 8, stacks: 5 }),
    // Wishbones.
    bar([1.25, 0.40, 0.20], [1.25, 0.33, 0.60], 0.03, 'trim', M),
    bar([0.80, 0.34, 0.26], [1.25, 0.33, 0.60], 0.03, 'trim', M),
    bar([-1.30, 0.44, 0.24], [-1.30, 0.36, 0.52], 0.03, 'trim', M),
    bar([-0.90, 0.30, 0.40], [-1.30, 0.36, 0.52], 0.03, 'trim', M),
    box([-2.02, 0.40, 0], [0.04, 0.12, 0.08], 'tail'),
    disc([2.004, 0.235, 0.035], 0.03, '+x', 'head', M),
  ],
  number: { side: null, top: [1.02, 0, 0.15] },
  doors: null,
};

const nullpoint = {
  id: 'nullpoint', name: 'Nullpoint', classId: 'S', subdiv: 2, crease: 70,
  lofts: [{
    rows: [
      [-2.00, 0.22, 0.36, 0.52, 0.54, 0.14], // tail point
      [-1.60, 0.48, 0.24, 0.62, 0.66, 0.28],
      [-1.00, 0.74, 0.16, 0.70, 0.86, 0.40],
      [-0.30, 0.88, 0.13, 0.72, 1.06, 0.50],
      [0.30, 0.90, 0.12, 0.68, 1.06, 0.52],
      [0.95, 0.90, 0.12, 0.58, 0.72, 0.56],
      [1.50, 0.86, 0.13, 0.48, 0.52, 0.58],
      [1.90, 0.72, 0.16, 0.38, 0.40, 0.48],
      [2.00, 0.56, 0.22, 0.32, 0.33, 0.36],
    ],
    sideGlass: [-0.80, 0.78], screens: [[0.30, 1.50], [-1.00, -0.30]], arches: false,
  }],
  wheels: {
    style: 'aero', tint: 'rim', hidden: true,
    front: { x: 1.20, r: 0.27, width: 0.24, track: 1.26 },
    rear: { x: -0.95, r: 0.27, width: 0.24, track: 1.10 },
  },
  parts: [
    { t: 'seam', yOff: 0.06, width: 0.04, mat: 'strip' },
    box([-2.015, 0.44, 0], [0.03, 0.19, 0.08], 'tail'),
    box([2.0, 0.285, 0.30], [0.03, 0.03, 0.28], 'head', M),
    box([-1.25, 0.80, 0], [1.3, 0.03, 0.04], 'paint2', { rot: [0, 0, 16] }),
  ],
  number: { side: [0.0, 0.42, 0.20], top: [0.0, 0, 0.22] },
  doors: [-0.80, 0.60],
};

/** The ten car definitions keyed by car id (02 §3.2 roster order). */
export const CAR_DEFS = Object.freeze({ nib, thimble, ratchet, skitter, filament, anvil, glint, cathode, arclight, nullpoint });

/** Car ids in roster order. */
export const CAR_DEF_IDS = Object.freeze(Object.keys(CAR_DEFS));

/**
 * Definition of one car.
 * @param {string} carId
 * @returns {object} the definition; unknown ids fall back to the Nib so render never throws on bad data
 */
export function getCarDef(carId) {
  return CAR_DEFS[carId] || CAR_DEFS.nib;
}
