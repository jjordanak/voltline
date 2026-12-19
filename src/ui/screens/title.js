// Voltline UI — title screen (02 §12, 0:00-0:15): the wordmark over a live attract-mode race and ONE button.
// Fresh save: RACE starts the shakedown. Otherwise RACE goes to the hub.

import { h } from '../components/dom.js';
import { logo } from '../components/logo.js';

/**
 * Register the 'title' screen.
 * @param {Object} ui
 * @returns {void}
 */
export function registerTitle(ui) {
  ui.registerScreen('title', (ctx) => {
    const { c, meta } = ctx;
    const save = ctx.save();
    const fresh = !save.tutorial.done;
    const go = () => {
      ctx.sound('select');
      if (fresh) ctx.startTutorial();
      else ctx.go('home', {}, { root: true });
    };
    const actions = h('div.vl-title__actions', null,
      c.button({ label: 'Race', kind: 'primary', icon: 'play', onClick: go, cls: 'vl-title__go', wide: true, attrs: { 'data-autofocus': '' } }),
      fresh && save.tutorial.skippable ? c.button({
        label: 'Skip shakedown', kind: 'ghost', onClick: () => {
          ctx.update((s) => meta.skipTutorial(s).save);
          ctx.go('home', {}, { root: true });
        },
      }) : null);
    const el = h('div.vl-page.vl-title', null,
      h('div.vl-title__top', null,
        // a screen, as from the hub, so "Profile and save data" → Back returns to Settings (R1-UI-24)
        c.iconButton({ icon: 'gear', label: 'Settings', onClick: () => ctx.go('settings') })),
      h('div.vl-title__brand', null,
        logo({ animate: true, cls: 'vl-title__logo' }),
        h('p.vl-title__tag.vl-display', null, 'Slot racing on the edge of grip'),
        h('i.vl-title__rails', { 'aria-hidden': 'true' })),
      h('div.vl-title__foot', null,
        actions,
        h('p.vl-caption.vl-title__hint', null, fresh ? 'One thumb. Hold to go, let go to brake.'
          : `${save.profile.name} · ${meta.totalStars(save)} stars${meta.APP_VERSION ? ` · v${meta.APP_VERSION}` : ''}`)));
    return { el, backdrop: 'attract' };
  }, { backdrop: 'attract' });
}
