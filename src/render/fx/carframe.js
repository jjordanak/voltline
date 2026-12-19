// Voltline render — where a car is, as the effects need it: the guide point, the road-surface basis and the body
// axes, computed from the track tables at any moment of the recent past (04 §5.9 without the springs).
// Pure: no Three.js, no DOM. All vectors are Three world space (04 §1.2), written into plain objects.

import { poseAt, sampleAt } from '../../core/track/sample.js';

const DEG = Math.PI / 180;
/** Distance from the car centre to the guide point, metres. */
export const GUIDE = 1.4;

/**
 * Allocate a frame record.
 * @returns {object} `{ gx,gy,gz (guide point on the road), fx,fy,fz (surface forward), lx,ly,lz (surface left),
 *   ux,uy,uz (surface normal), bfx…, blx… (body forward / left incl. slide and lane-change yaw), vx,vy,vz
 *   (velocity), v, out (+1 when the outside of the corner is to the left), s, d }`
 */
export function newFrame() {
  return {
    gx: 0, gy: 0, gz: 0, fx: 1, fy: 0, fz: 0, lx: 0, ly: 0, lz: -1, ux: 0, uy: 1, uz: 0,
    bfx: 1, bfy: 0, bfz: 0, blx: 0, bly: 0, blz: -1, vx: 0, vy: 0, vz: 0, v: 0, out: 1, s: 0, d: 0,
  };
}

/**
 * Create the frame calculator of a track.
 * @param {object} track compiled Track
 * @returns {{at: Function, road: Function, point: Function}}
 */
export function createCarFrames(track) {
  const P = {};
  const Q = {};
  const S = {};

  const basis = (fr, tx, ty, grade, tanBank) => {
    let n = 1 / Math.sqrt(1 + grade * grade);
    fr.fx = tx * n; fr.fy = grade * n; fr.fz = -ty * n;
    n = 1 / Math.sqrt(1 + tanBank * tanBank);
    fr.lx = -ty * n; fr.ly = -tanBank * n; fr.lz = -tx * n;
    const ux = fr.fy * fr.lz - fr.fz * fr.ly;
    const uy = fr.fz * fr.lx - fr.fx * fr.lz;
    const uz = fr.fx * fr.ly - fr.fy * fr.lx;
    n = 1 / Math.sqrt(ux * ux + uy * uy + uz * uz);
    fr.ux = ux * n; fr.uy = uy * n; fr.uz = uz * n;
  };

  return {
    /**
     * Frame of a car `age` seconds ago, assuming it held its speed, lane offset and slide since then.
     * @param {object} st interpolated car state: `{ s, d, v, phi (degrees), lcSlope }`
     * @param {number} age seconds before the frame's render time (0 = now)
     * @param {object} fr record from `newFrame`
     * @returns {object} `fr`
     */
    at(st, age, fr) {
      const v = st.v || 0;
      const s = st.s - v * age;
      const slope = st.lcSlope || 0;
      poseAt(track, s + GUIDE * 0.5, 0, P);
      basis(fr, P.tx, P.ty, P.grade, P.tanBank);
      poseAt(track, s + GUIDE, st.d + slope * GUIDE, Q);
      fr.gx = Q.x; fr.gy = Q.z; fr.gz = -Q.y;
      const yaw = (st.phi || 0) * DEG + Math.atan(slope);
      const c = Math.cos(yaw);
      const sn = Math.sin(yaw);
      fr.bfx = fr.fx * c + fr.lx * sn; fr.bfy = fr.fy * c + fr.ly * sn; fr.bfz = fr.fz * c + fr.lz * sn;
      fr.blx = fr.lx * c - fr.fx * sn; fr.bly = fr.ly * c - fr.fy * sn; fr.blz = fr.lz * c - fr.fz * sn;
      fr.vx = fr.fx * v; fr.vy = fr.fy * v; fr.vz = fr.fz * v;
      fr.v = v;
      fr.s = s;
      fr.d = st.d;
      // The nose points into the turn, so the outside is opposite to phi; with no slide, read the curvature.
      const phi = st.phi || 0;
      if (phi > 0.5 || phi < -0.5) fr.out = phi > 0 ? -1 : 1;
      else fr.out = sampleAt(track, s, S).kPhys > 0 ? -1 : 1;
      return fr;
    },

    /**
     * Frame of the road itself at a station and lateral offset (no car): `g*` is the surface point.
     * @param {number} s station
     * @param {number} d metres left of the centreline
     * @param {object} fr record from `newFrame`
     * @returns {object} `fr`
     */
    road(s, d, fr) {
      poseAt(track, s, d, Q);
      basis(fr, Q.tx, Q.ty, Q.grade, Q.tanBank);
      fr.gx = Q.x; fr.gy = Q.z; fr.gz = -Q.y;
      fr.bfx = fr.fx; fr.bfy = fr.fy; fr.bfz = fr.fz;
      fr.blx = fr.lx; fr.bly = fr.ly; fr.blz = fr.lz;
      fr.vx = 0; fr.vy = 0; fr.vz = 0; fr.v = 0;
      fr.s = s;
      fr.d = d;
      fr.out = 1;
      return fr;
    },

    /**
     * World position of a body-local point.
     * @param {object} fr frame from `at`
     * @param {number} bx metres forward of the car centre
     * @param {number} by metres to the left
     * @param {number} bz metres above the road
     * @param {number[]|Float32Array} out receives x, y, z
     * @returns {number[]|Float32Array} `out`
     */
    point(fr, bx, by, bz, out) {
      const x = bx - GUIDE;
      out[0] = fr.gx + fr.bfx * x + fr.blx * by + fr.ux * bz;
      out[1] = fr.gy + fr.bfy * x + fr.bly * by + fr.uy * bz;
      out[2] = fr.gz + fr.bfz * x + fr.blz * by + fr.uz * bz;
      return out;
    },
  };
}
