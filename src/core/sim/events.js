// Voltline — event queue helper (01-gameplay.md §15.4). Every event is a plain object with `type`, `tick` and
// `time` (seconds since GO at the START of the tick that produced it) plus the fields listed in 15.4.

/**
 * Queue one event on the race.
 * @param {object} R race internals
 * @param {object} ev event with `type` and its own fields
 * @returns {void}
 */
export function emit(R, ev) {
  ev.tick = R.tick;
  // `simTime` is always the sim time of the step that produced the event. `time` keeps a payload value when the
  // event defines one (lap time, sector time, finish time per 01 §15.4) and is the step time otherwise.
  ev.simTime = R.time;
  if (ev.time === undefined) ev.time = R.time;
  R.events.push(ev);
}
