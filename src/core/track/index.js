// Voltline — public surface of the track module (01-gameplay.md §9–§12).

export { compileTrack, straightRuns } from './compile.js';
export { TrackError, laneOffset, normalizeDef, resolveAuto, walkPieces } from './resolve.js';
export {
  poseAt, sampleAt, lanePosAt, wrapS, deltaS, cellAt, zoneAt, cornerAt, sectorAt,
} from './sample.js';
export {
  LAYOUTS, LAYOUT_LIST, SLOT_MAP, VENUES, getTrackDef, getTrack, resolveSlot, compileSlot,
} from './layouts.js';
export { generateTrackDef, GENERATOR_VERSION, GENERATOR_TIERS } from './generator.js';
export { waypointPieces, S, C, busStop } from './author.js';
