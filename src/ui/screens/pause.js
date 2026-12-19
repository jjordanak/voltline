// Voltline UI — the pause sheet (02 §2.2 rule 7: restart and quit are always available; a quit run commits nothing).
// Opened by ui.pause() during a race; the app has already been told to pause (app.pauseRace()).

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { MODE_NAMES } from '../components/format.js';

/**
 * Register the 'pause' sheet.
 * @param {Object} ui
 * @returns {void}
 */
export function registerPause(ui) {
  ui.registerScreen('pause', (ctx) => {
    const { c, meta: M, app } = ctx;
    const spec = ctx.lastStart() || {};
    const ev = spec.eventId ? M.eventConfig(spec.eventId) : null;
    const save = ctx.save();
    const mask = ev ? M.starMask(save, ev.id) : 0;
    let busy = false;

    const resume = () => {
      if (busy) return;
      busy = true;
      ctx.closeSheet(undefined, { silent: true });   // 'resume' is this action's one sound (R2-UI-16)
      ctx.sound('resume');
      if (app.resumeRace) app.resumeRace();
    };
    const restart = () => {
      if (busy) return;
      busy = true;
      ctx.closeSheet();
      if (app.restartRace) app.restartRace();
      else if (spec.kind) ctx.startEvent(spec);
    };
    const quit = async () => {
      if (busy) return;
      const ok = spec.kind === 'tutorial' ? true : await ctx.confirm({
        title: 'Quit the race?', text: 'This run will not count: no coins, stars or progress.', ok: 'Quit', cancel: 'Keep racing', danger: true,
      });
      if (!ok) return;
      busy = true;
      ctx.closeSheet();
      if (app.quitRace) app.quitRace();
      ctx.showMenus();
    };

    const title = ev ? ev.name : (spec.kind === 'tutorial' ? 'Shakedown' : (spec.title || 'Race'));
    const el = h('div.vl-pause', null,
      h('div.vl-pause__head', null,
        h('span.vl-caption', null, icon('pause'), ev ? ` Paused · ${MODE_NAMES[ev.mode]}` : ' Paused'),
        c.title(title, 'vl-d-l', 'h2')),
      ev ? h('ol.vl-objs.vl-objs--compact', null, ...ev.starLabels.map((label, i) => {
        const held = !!(mask & (1 << i));
        return h('li', { class: ['vl-obj', held ? 'is-done' : ''] },
          h('span.vl-obj__star', null, icon(held ? 'star' : 'star-empty')), h('span.vl-obj__text', null, h('span', null, label)),
          held ? h('span.vl-obj__coins', null, icon('check'), h('span.vl-sr', null, 'earned')) : null);
      })) : null,
      h('div.vl-pause__actions', null,
        c.button({ label: 'Resume', kind: 'primary', icon: 'play', wide: true, onClick: resume, attrs: { 'data-autofocus': '' } }),
        h('div.vl-pause__row', null,
          c.button({ label: 'Restart', kind: 'secondary', icon: 'retry', onClick: restart }),
          c.button({ label: 'Settings', kind: 'secondary', icon: 'sliders', onClick: () => ctx.openSheet('settings', { inRace: true }) })),
        c.button({ label: 'Quit', kind: 'danger', icon: 'close', wide: true, onClick: quit })));
    return {
      el,
      modal: true,
      onBack: () => { resume(); return true; },
    };
  }, { sheet: true });
}
