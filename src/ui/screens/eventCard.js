// Voltline UI — the event card (02 §2, §12, §15.1): what the event is, its circuit, the three stars, Rec. PR against
// yours, the purse, medal / score targets, the best so far, the stuck hint (02 §2.2 rule 15), the car to use, START.
// Opened as a sheet: ui.openSheet('eventCard', { eventId }).

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { trackMap, trackOutline } from '../components/trackMap.js';
import { fmtInt, fmtTime, fmtLength, fmtDistance, ordinal } from '../components/format.js';
import { lockReason, modeRule, RIVAL_LINES } from '../components/labels.js';
import { venueAccent, trackLabel } from './career.js';

const MODE_RULE_ICON = 'info';

function stat(label, value, cls = '') {
  return h('div', { class: `vl-stat ${cls}`.trim() }, h('span.vl-caption', null, label), h('span.vl-stat__v', null, value));
}

function targetsBlock(ui, cfg, best) {
  const { c } = ui;
  const cell = (t, text, reached) => h('div', { class: ['vl-target', reached ? 'is-reached' : ''] }, c.medal(t, { size: 's' }),
    h('span.vl-target__v', null, text), reached ? icon('check', { cls: 'vl-target__ok' }) : null);
  if (cfg.mode === 'TA' && cfg.medals) {
    return h('div.vl-targets-wrap', null, h('span.vl-caption', null, 'Medal laps'),
      h('div.vl-targets', null, ...[1, 2, 3, 4].map((t) => {
        const v = cfg.medals[['bronze', 'silver', 'gold', 'volt'][t - 1]];
        return cell(t, fmtTime(v), best > 0 && best <= v);
      })));
  }
  if ((cfg.mode === 'EDGE' || cfg.mode === 'RUSH') && cfg.thresholds) {
    return h('div.vl-targets-wrap', null, h('span.vl-caption', null, cfg.mode === 'EDGE' ? 'Score targets' : 'Passes needed'),
      h('div.vl-targets', null, ...[1, 2, 3].map((t) => {
        const v = cfg.thresholds[['bronze', 'silver', 'gold'][t - 1]];
        return cell(t, fmtInt(v), best >= v && best > 0);
      })));
  }
  return null;
}

function bestOf(cfg, rec) {
  if (!rec || !rec.plays) return { label: 'Best', text: '—', value: 0 };
  if (cfg.mode === 'TA') return { label: 'Best lap', text: fmtTime(rec.bestLap), value: rec.bestLap || 0 };
  if (cfg.mode === 'EDGE') return { label: 'Best', text: fmtInt(rec.bestScore), value: rec.bestScore || 0 };
  if (cfg.mode === 'RUSH') return { label: 'Best', text: fmtInt(rec.bestScore), value: rec.bestScore || 0 };
  if (cfg.mode === 'DUEL') return { label: 'Best', text: rec.bestPos === 1 ? 'Won' : 'Lost', value: 0 };
  return { label: 'Best', text: rec.bestPos ? ordinal(rec.bestPos) : '—', value: 0 };
}

/**
 * Register the 'eventCard' sheet. Params: { eventId }.
 * @param {Object} ui
 * @returns {void}
 */
export function registerEventCard(ui) {
  ui.registerScreen('eventCard', (ctx, params) => {
    const { c, meta: M } = ctx;
    const cfg = M.eventConfig(params.eventId);
    const root = h('div.vl-ecard');
    if (!cfg) {
      root.append(c.emptyState({ icon: 'info', title: 'Unknown event', text: String(params.eventId) }),
        h('div.vl-ecard__foot', null, c.button({ label: 'Close', kind: 'secondary', wide: true, onClick: () => ctx.closeSheet() })));
      return { el: root };
    }
    let carId = null;
    function render() {
      const save = ctx.save();
      const st = M.eventStatus(save, cfg.id);
      const rec = save.career.events[cfg.id] || null;
      const mask = M.starMask(save, cfg.id);
      const flags = [!!(mask & 1), !!(mask & 2), !!(mask & 4)];
      const league = M.LEAGUES[cfg.league - 1];
      const owned = M.ownedCarsOfClass(save, cfg.classId);
      if (!carId || !owned.includes(carId)) {
        const pref = save.garage.lastByClass[cfg.classId];
        carId = owned.includes(save.garage.current) ? save.garage.current : (owned.includes(pref) ? pref : owned[0] || null);
      }
      const pr = carId ? M.carRating(save, carId) : null;
      const locked = st.state === 'locked';
      const accent = venueAccent(cfg.league);
      const hint = carId ? M.upgradeHint(save, cfg.id, carId) : null;
      const rival = cfg.isRival ? M.RIVALS[cfg.league - 1] : null;
      const best = bestOf(cfg, rec);
      const outline = trackOutline(cfg.track);

      const objectives = h('ol.vl-objs', { 'aria-label': 'Stars' }, ...cfg.starLabels.map((label, i) => h('li', { class: ['vl-obj', flags[i] ? 'is-done' : ''] },
        h('span.vl-obj__star', null, icon(flags[i] ? 'star' : 'star-empty')),
        h('span.vl-obj__text', null, h('span.vl-caption', null, i === 0 ? 'Star 1 · pass' : `Star ${i + 1}`), h('span', null, label)),
        h('span.vl-obj__coins', null, flags[i] ? [icon('check'), h('span.vl-sr', null, 'earned')] : [icon('coin'), `+${fmtInt(cfg.starValue)}`]))));

      const carPick = owned.length > 1 ? h('div.vl-carpick', { role: 'radiogroup', 'aria-label': 'Car' }, ...owned.map((id) => {
        const d = M.carDef(id);
        const b = h('button', { type: 'button', role: 'radio', class: 'vl-carpick__opt', 'aria-checked': String(id === carId) },
          h('span.vl-display.vl-d-s.vl-1l', null, d.name),
          h('span.vl-caption', null, `PR ${fmtInt(M.carRating(save, id))}`));
        b.addEventListener('click', () => { carId = id; ctx.sound('select'); render(); });
        return b;
      })) : null;

      let action;
      let lockNote = null;
      if (locked) {
        lockNote = h('p.vl-ecard__lock', null, icon('lock'), h('span', null, lockReason(st.missing, M, cfg.league)));
        action = c.button({ label: 'Locked', kind: 'secondary', icon: 'lock', disabled: true, wide: true });
      } else if (!carId) {
        action = c.button({ label: `Get a class ${cfg.classId} car`, kind: 'secondary', icon: 'car', wide: true,
          onClick: () => { ctx.closeSheet(); ctx.go('garage', { tab: 'dealership' }); } });
      } else {
        action = c.button({
          label: cfg.isRival ? 'Start duel' : 'Start', kind: 'primary', icon: 'play', wide: true, attrs: { 'data-autofocus': '' },
          sub: owned.length === 1 ? M.carDef(carId).name : null,
          onClick: () => {
            const s = ctx.save();
            if (s.garage.current !== carId) ctx.update((x) => { const r = M.selectCar(x, carId); return r.ok ? r.save : x; });
            ctx.startEvent({ kind: 'career', eventId: cfg.id, carId });
          },
        });
      }

      const scroll = root.querySelector('.vl-scroll');
      const keep = scroll ? scroll.scrollTop : 0;
      root.style.setProperty('--accent', accent);
      root.replaceChildren(
        h('div.vl-ecard__head', null,
          h('div.vl-ecard__cap', null,
            h('span.vl-caption', null, `${league.name} · ${cfg.isRival ? 'Rival duel' : `Event ${cfg.index} of 8`}`),
            c.iconButton({ icon: 'close', label: 'Close', onClick: () => ctx.closeSheet() })),
          c.title(cfg.name, `${c.sizeFor(cfg.name, 14)} vl-ecard__title`, 'h2'),
          h('div.vl-ecard__meta', null,
            h('div.vl-ecard__facts', null,
              h('div.vl-chips', null, c.modeChip(cfg.mode), c.classBadge(cfg.classId),
                c.chip(fmtLength(cfg), { icon: cfg.durationS ? 'stopwatch' : 'flag' }),
                c.chip(cfg.fieldSize > 1 ? `${cfg.fieldSize} cars · start P${cfg.gridPos}` : 'Solo', { icon: 'grid' })),
              h('p.vl-ecard__track', null, h('b', null, trackLabel(M, cfg.slotKey)),
                h('span', null, `${cfg.lanes} lanes${outline ? ` · ${fmtDistance(outline.lengthM)}` : ''}`))),
            trackMap(cfg.track, { detail: true, cls: 'vl-ecard__map', label: `Circuit: ${trackLabel(M, cfg.slotKey)}` }))),
        h('div.vl-ecard__body.vl-scroll', null,
          // how the mode works, in one line, before anything else (R1-UI-10)
          h('p.vl-ecard__rule', null, icon(MODE_RULE_ICON, { cls: 'vl-ecard__ruleicon' }), h('span', null, modeRule(cfg.mode, cfg))),
          rival ? h('div.vl-ecard__rival', null,
            h('span.vl-boss__badge', { 'aria-hidden': 'true' }, rival.name.split(' ').map((w) => w[0]).join('')),
            h('div', null, h('div.vl-display.vl-d-s', null, `${rival.name}, ${rival.nick}`),
              h('p.vl-body-s.vl-t2', null, rival.style),
              h('p.vl-body-s.vl-ecard__line', null, RIVAL_LINES[rival.id] ? RIVAL_LINES[rival.id][1] : ''))) : null,
          objectives,
          targetsBlock(ctx, cfg, best.value),
          c.prGauge({ rec: cfg.recPR, yours: pr }),
          h('div.vl-stats', null,
            stat('Purse', h('span.vl-coin-c', null, icon('coin'), fmtInt(cfg.purse))),
            stat(best.label, best.text),
            stat('Runs', rec && rec.plays ? fmtInt(rec.plays) : '0')),
          hint ? h('div.vl-hint', null, icon('wrench'),
            h('div.vl-hint__text', null,
              h('b', null, `${M.UPGRADE_INFO[hint.track].name} ${hint.level} lifts PR to ${fmtInt(hint.prAfter)}`),
              h('span.vl-t2', null, `${fmtInt(hint.price)} coins. Rec. PR ${fmtInt(hint.recPR)}, yours ${fmtInt(hint.yourPR)}.`)),
            c.button({ label: 'Garage', kind: 'secondary', onClick: () => { ctx.closeSheet(); ctx.go('garage', { carId, track: hint.track }); } })) : null,
          carPick ? h('div.vl-ecard__cars', null, h('div.vl-caption', null, 'Car'), carPick) : null),
        h('div.vl-ecard__foot', null, lockNote, action));
      const sc2 = root.querySelector('.vl-scroll');
      if (sc2 && keep) sc2.scrollTop = keep;
    }
    render();
    return {
      el: root,
      refresh: render,
      // the rival's card announces itself (03 §8.1; R1-UI-26): once each time the card opens
      onEnter: () => { if (cfg.isRival) ctx.stinger('rival.intro'); },
    };
  }, { sheet: true });
}
