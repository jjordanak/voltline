// Voltline render — the venue registry (04 §6). `registerVenues(renderer)` hands every venue module to a renderer
// (`renderer.registerVenue(id, { style, build })`, interface in src/render/sky.js); unknown ids keep falling back
// to the renderer's neutral default venue.

import * as workshop from './workshop.js';
import * as arcade from './arcade.js';
import * as rooftop from './rooftop.js';
import * as canyon from './canyon.js';
import * as icecave from './icecave.js';
import * as finale from './finale.js';

/** Venue modules by id (`{ style, build(ctx) }`). */
export const VENUE_MODULES = Object.freeze({ workshop, arcade, rooftop, canyon, icecave, finale });

/** Venue ids in the order of 04 §6.10 (generated tracks pick `seed mod 5` of the first five). */
export const VENUE_IDS = Object.freeze(['workshop', 'arcade', 'rooftop', 'canyon', 'icecave', 'finale']);

/**
 * Register every venue with a renderer.
 * @param {{registerVenue: (id: string, module: object) => void}} renderer from `createRenderer`
 * @returns {object} the renderer
 */
export function registerVenues(renderer) {
  for (const id of Object.keys(VENUE_MODULES)) renderer.registerVenue(id, VENUE_MODULES[id]);
  return renderer;
}

/**
 * Venue of a track (04 §6.10): `track.venue` when it names a venue, else one of the five by seed.
 * @param {{venue?: string}} track compiled Track or TrackDef
 * @param {number} [seed] race or generator seed
 * @returns {string} venue id
 */
export function venueFor(track, seed = 0) {
  if (track && VENUE_IDS.includes(track.venue)) return track.venue;
  return VENUE_IDS[(((seed | 0) % 5) + 5) % 5];
}
