// Voltline UI — garage, tuning tab (02 §5): gear ratio and magnet strength, per car and per track slot, with live
// stat bars against the neutral setup, "Reset" and "Use for all tracks". Free, and it never changes PR.

import { h } from '../../components/dom.js';
import { icon } from '../../components/icons.js';
import { statBars, rivalLabel, explain, confirmToast, applyMeta, note } from '../modeKit.js';

/** The two sliders: words for each end and the rival that unlocks them (02 §1.7). */
export const TUNE_SLIDERS = Object.freeze([
  { key: 'gear', feature: 'tuning.gear', rival: 1, name: 'Gear ratio', lo: 'Short: more punch', hi: 'Tall: more top speed',
    word: (v) => (v === 0 ? 'Neutral' : (v < 0 ? 'Short' : 'Tall')) },
  { key: 'magnet', feature: 'tuning.magnet', rival: 3, name: 'Magnet strength', lo: 'Weak: free-rolling', hi: 'Strong: planted',
    word: (v) => (v === 0 ? 'Neutral' : (v < 0 ? 'Weak' : 'Strong')) },
]);

/**
 * The setups a car can be tuned for: the default, then every track slot whose league is open.
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {string} carId
 * @returns {Array<{slot:(string|null), name:string, own:boolean, tune:{gear:number, magnet:number}}>}
 *   `own`: the slot has its own stored setup (the default entry is always "own")
 */
export function tuningSetups(M, save, carId) {
  const rec = save.garage.cars[carId];
  const out = [{ slot: null, name: 'Default setup', own: true, tune: M.tuneFor(save, carId, null) }];
  for (const sl of M.SLOTS) {
    if (!M.leagueUnlocked(save, sl.league)) continue;
    out.push({ slot: sl.slot, name: sl.name, own: !!(rec && rec.tune.byTrack[sl.slot]), tune: M.tuneFor(save, carId, sl.slot) });
  }
  return out;
}

/**
 * "+2" / "−3" / "0" for a tuning step.
 * @param {number} v
 * @returns {string}
 */
export function stepText(v) {
  return v > 0 ? `+${v}` : (v < 0 ? `−${Math.abs(v)}` : '0');
}

/**
 * Build the tuning tab.
 * @param {Object} g garage controller
 * @returns {HTMLElement}
 */
export function renderTuning(g) {
  const { ui, M, c, state } = g;
  const save = g.save();
  const carId = g.carId();
  const rec = save.garage.cars[carId];
  const setups = tuningSetups(M, save, carId);
  let idx = setups.findIndex((x) => x.slot === state.tuneSlot);
  if (idx < 0) { idx = 0; state.tuneSlot = null; }
  const setup = setups[idx];
  const tune = setup.tune;
  const neutral = M.effectiveStats(save, carId, null, { neutral: true });
  const tuned = M.effectiveStats(save, carId, setup.slot);
  const anyUnlocked = TUNE_SLIDERS.some((sl) => M.isUnlocked(save, sl.feature));
  const perTrack = Object.keys(rec.tune.byTrack).length;

  const apply = (patch) => {
    const out = applyMeta(ui, (s) => M.setTuning(s, carId, setup.slot, patch));
    if (!out.ok) explain(ui, 'Not changed', out.reason === 'locked' ? 'This slider is still locked.' : 'That setting is outside the range of −4 to +4.');
    else ui.sound('slider');
  };

  const move = (d) => { state.tuneSlot = setups[(idx + d + setups.length) % setups.length].slot; ui.sound('tap'); g.render(); };
  const picker = h('div.vm-setup', { role: 'group', 'aria-label': 'Setup' },
    c.iconButton({ icon: 'back', label: 'Previous track', onClick: () => move(-1) }),
    h('div.vm-setup__mid', null,
      h('span.vl-caption', null, setup.slot ? `Track ${idx} of ${setups.length - 1}` : 'All tracks'),
      h('span.vl-display.vl-d-s.vl-1l', null, setup.name),
      h('span.vm-setup__sub', null, setup.slot ? (setup.own ? 'Has its own setup' : 'Uses the default setup') : (perTrack ? `${perTrack} track${perTrack === 1 ? ' has its' : 's have their'} own setup` : 'Used on every track'))),
    c.iconButton({ icon: 'chevron', label: 'Next track', onClick: () => move(1) }));

  const sliders = TUNE_SLIDERS.map((sl) => {
    const v = tune[sl.key];
    if (!M.isUnlocked(save, sl.feature)) {
      return h('div.vm-tune.is-locked', null,
        h('div.vm-tune__head', null, h('span.vm-tune__name', null, icon('lock'), sl.name), h('span.vm-tune__val', null, 'Locked')),
        h('p.vm-tune__lock', null, `Unlocks when you beat ${rivalLabel(M, sl.rival)}.`));
    }
    const input = h('input', { type: 'range', class: 'vl-range vm-tune__range', min: M.TUNE_MIN, max: M.TUNE_MAX, step: 1, value: v,
      'aria-label': sl.name, 'aria-valuetext': `${stepText(v)}, ${sl.word(v)}` });
    input.style.setProperty('--v', String((v - M.TUNE_MIN) / (M.TUNE_MAX - M.TUNE_MIN)));
    input.addEventListener('change', () => apply({ [sl.key]: Number(input.value) }));
    input.addEventListener('input', () => input.style.setProperty('--v', String((Number(input.value) - M.TUNE_MIN) / (M.TUNE_MAX - M.TUNE_MIN))));
    const nudge = (d) => { const n = Math.max(M.TUNE_MIN, Math.min(M.TUNE_MAX, v + d)); if (n !== v) apply({ [sl.key]: n }); };
    return h('div.vm-tune', null,
      h('div.vm-tune__head', null, h('span.vm-tune__name', null, sl.name),
        h('span.vm-tune__val', null, h('b', null, stepText(v)), ` ${sl.word(v)}`)),
      h('div.vm-tune__row', null,
        c.iconButton({ icon: 'minus', label: `${sl.name}: one step ${sl.key === 'gear' ? 'shorter' : 'weaker'}`, onClick: () => nudge(-1) }),
        h('div.vm-tune__track', null, input, h('i.vm-tune__zero', { 'aria-hidden': 'true' })),
        c.iconButton({ icon: 'plus', label: `${sl.name}: one step ${sl.key === 'gear' ? 'taller' : 'stronger'}`, onClick: () => nudge(1) })),
      h('div.vm-tune__ends', { 'aria-hidden': 'true' }, h('span', null, sl.lo), h('span', null, sl.hi)));
  });

  const isNeutral = tune.gear === 0 && tune.magnet === 0;
  const reset = c.button({ label: 'Reset', kind: 'secondary', icon: 'retry', disabled: isNeutral || !anyUnlocked, onClick: () => {
    const out = applyMeta(ui, (s) => M.resetTuning(s, carId, setup.slot));
    if (out.ok) confirmToast(ui, 'Back to neutral', setup.name, { icon: 'retry', accent: 'var(--vl-arc)' });
  } });
  const others = perTrack - (setup.slot && setup.own ? 1 : 0);
  const forAllNoop = !anyUnlocked || (!setup.slot && perTrack === 0) || (!!setup.slot && !setup.own && perTrack === 0);
  const forAll = c.button({ label: 'Use for all tracks', kind: 'secondary', disabled: forAllNoop, onClick: async () => {
    if (others > 0) {
      const ok = await ui.confirm({ title: 'Use this setup everywhere?', ok: 'Use for all', cancel: 'Keep them',
        text: `The setup shown becomes the default, and the ${others === 1 ? 'one other per-track setup is' : `${others} other per-track setups are`} cleared.` });
      if (!ok) return;
    }
    const out = applyMeta(ui, (s) => M.useTuningForAll(s, carId, setup.slot));
    if (out.ok) { state.tuneSlot = null; confirmToast(ui, 'Used for all tracks', 'It is now the default setup', { icon: 'sliders', accent: 'var(--vl-arc)' }); g.render(); }
  } });

  return h('div.vm-tab.vm-tab--tuning', null,
    picker,
    ...sliders,
    anyUnlocked ? h('div.vm-tune__bars', null,
      h('span.vl-caption', null, isNeutral ? 'This setup: neutral' : 'This setup against neutral'),
      statBars(ui, neutral, tuned, { ids: ['accel', 'top', 'grip', 'charge'] })) : null,
    h('div.vm-actions', null, reset, forAll),
    note('info', 'Tuning is free, changes nothing in your PR, and is stored per car and per track. The Daily Challenge always runs neutral.'));
}
