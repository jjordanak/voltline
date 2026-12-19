// Voltline UI — settings: audio, graphics, controls, accessibility. Works as a screen (ui.go('settings')) and as a
// sheet (ui.openSheet('settings'), e.g. from the pause menu). Values persist through ui.setSettings (see ui.js).

import { h } from '../components/dom.js';
import { fmtPct, fmtInt } from '../components/format.js';

/** Flick sensitivity steps of 01 §8 (flick distances are multiplied by the value). */
export const SENSITIVITIES = Object.freeze([0.75, 1, 1.5]);
const SENSITIVITY_LABELS = Object.freeze({ 0.75: 'Low', 1: 'Normal', 1.5: 'High' });

/**
 * Register the 'settings' screen.
 * @param {Object} ui
 * @returns {void}
 */
export function registerSettings(ui) {
  ui.registerScreen('settings', (ctx, params) => {
    const { c, meta: M, app } = ctx;
    const st = ctx.settings();
    const set = (patch) => ctx.setSettings(patch);
    const vol = (key, label) => c.slider({
      label, value: st[key], min: 0, max: 1, step: 0.05, format: (v) => fmtPct(v),
      onInput: (v) => set({ [key]: v }), onChange: () => ctx.sound('slider'),
    });
    const tog = (key, label, sub) => c.toggle({
      label, sub, checked: !!st[key], onChange: (on) => { set({ [key]: on }); ctx.sound(on ? 'toggleOn' : 'toggleOff'); },
    });
    const section = (title, ...kids) => h('section.vl-set', null, h('h2.vl-caption.vl-set__title', null, title), c.panel({ cls: 'vl-set__panel' }, ...kids));

    const info = app.renderer && app.renderer.info ? app.renderer.info : null;
    // "Now: high · 58 fps": the tier the governor picked and the measured rate, kept current while the screen is
    // open (R1-UI-23: it used to show the values from the moment the screen was built)
    const infoLine = info ? h('p.vl-caption.vl-set__info', null, '') : null;
    const showInfo = () => {
      if (!infoLine) return;
      const t = app.qualityTier ? app.qualityTier() : info.tier;
      const text = `Now: ${t || info.tier || 'auto'} · ${fmtInt(info.fps || 0)} fps`;
      if (infoLine.textContent !== text) infoLine.textContent = text;
    };
    showInfo();
    let infoTimer = 0;
    let offSettings = null;
    const el = h('div.vl-page.vl-settings', null,
      c.topBar({ title: 'Settings', onBack: () => ctx.back(), backIcon: params.inRace ? 'close' : 'back' }),
      h('div.vl-scroll', null, h('div.vl-wrap.vl-settings__grid', null,
        section('Sound', vol('master', 'Master'), vol('music', 'Music'), vol('sfx', 'Effects')),
        section('Graphics',
          c.segmented({ label: 'Quality', value: st.quality,
            options: [{ id: 'auto', label: 'Auto' }, { id: 'low', label: 'Low' }, { id: 'med', label: 'Med' }, { id: 'high', label: 'High' }],
            onChange: (id) => { set({ quality: id }); ctx.sound('select'); } }),
          infoLine,
          tog('showFps', 'Show frame rate')),
        section('Controls',
          tog('touchButtons', 'On-screen buttons', 'Lane and boost buttons for the other thumb'),
          tog('leftHanded', 'Left-handed', 'Mirror the on-screen buttons'),
          c.segmented({ label: 'Flick sensitivity', value: String(SENSITIVITIES.includes(st.sensitivity) ? st.sensitivity : 1),
            options: SENSITIVITIES.map((v) => ({ id: String(v), label: SENSITIVITY_LABELS[v] })),
            onChange: (id) => { set({ sensitivity: Number(id) }); ctx.sound('select'); } }),
          h('p.vl-body-s.vl-t2.vl-set__hint', null, 'Higher: a shorter flick changes lane or fires the boost'),
          tog('haptics', 'Vibration', 'A buzz on flicks, deslots, bumps and boosts, where supported'),
          tog('brakeCue', 'Brake cue', 'Amber and red lift marks before corners you are too fast for')),
        section('Accessibility',
          tog('reduceMotion', 'Reduce motion', 'No sliding screens or camera shake'),
          tog('reduceFlash', 'Reduce flashing', 'Pulses and flashes become steady tints'),
          tog('highContrast', 'High-contrast cues', 'Thicker shapes; amber and green swapped for clearer colours')),
        params.inRace ? null : section('Game',
          ctx.hasScreen('profile') ? c.button({ label: 'Profile and save data', kind: 'secondary', icon: 'user', wide: true, onClick: () => ctx.go('profile') }) : null,
          h('p.vl-caption.vl-set__info', null, `Voltline ${M.APP_VERSION || ''} · every picture and sound is made in code`)))));
    return {
      el,
      onEnter: () => {
        showInfo();
        if (infoLine && !infoTimer && typeof setInterval === 'function') infoTimer = setInterval(showInfo, 1000);
        if (!offSettings) offSettings = ctx.on('settings', () => setTimeout(showInfo, 0));
      },
      onLeave: () => {
        if (infoTimer) clearInterval(infoTimer);
        infoTimer = 0;
        if (offSettings) offSettings();
        offSettings = null;
      },
    };
  }, { backdrop: null });
}
