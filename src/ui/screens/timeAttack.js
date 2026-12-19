// Voltline UI — Time Attack free play (02 §1.7, §6.2.4; 03 §4): every open track in every licensed class with its
// medal times and your best, and the pre-race panel where the car, the tuning and the two ghosts are chosen
// (03 §4.4: slot A = none / personal best / a received link ghost, slot B = none / a medal ghost / next medal).
//
//   ui.go('timeAttack', { classId? })           ui.openSheet('taCard', { slotKey, classId })
// Start: ui.startEvent({ kind: 'timeAttack', slotKey, classId, carId, ghosts: { a, b } }) with
//   a = 'none' | 'pb' | 'rx:<link id>'         b = 'none' | 'bronze' | 'silver' | 'gold' | 'volt' | 'next'
// The ghost choice is remembered per track and class in the settings (`taGhosts`).

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { trackMap } from '../components/trackMap.js';
import { fmtInt, fmtTime, MEDAL_LABELS } from '../components/format.js';
import { modeRule } from '../components/labels.js';
import { decode, paceGhostFace, LAYOUT_ID_OF } from './ghosts.js';
import { pageShell, lockedBody, sectionHead, note, rivalLabel, fmtLapMs, VENUE_NAMES, fill } from './modeKit.js';

const MEDAL_KEYS = ['bronze', 'silver', 'gold', 'volt'];

/**
 * Why a Time Attack pair cannot be driven, in plain words (null when it can).
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {string} slotKey
 * @param {string} classId
 * @returns {string|null}
 */
export function taLockReason(M, save, slotKey, classId) {
  const p = M.parseSlotKey(slotKey);
  if (!p) return 'Unknown track.';
  if (!M.leagueUnlocked(save, p.def.league)) {
    return p.def.league <= 1 ? 'Finish the shakedown first.' : `Opens with League ${p.def.league}: beat ${rivalLabel(M, p.def.league - 1)}.`;
  }
  if (classId !== 'C' && !M.isUnlocked(save, `licence.${classId}`)) {
    return `Class ${classId} needs its licence: beat ${rivalLabel(M, M.CLASSES[classId].licenceRival)}.`;
  }
  if (!M.ownedCarsOfClass(save, classId).length) return `You own no class ${classId} car yet. The dealership has them.`;
  return null;
}

/**
 * The options of ghost slot A and B for a pair (03 §4.4), with the stored choice made valid.
 * @param {Object} o
 * @param {Object|null} o.record the pair's Time Attack record
 * @param {boolean} o.hasPb a personal-best ghost is stored
 * @param {Array<{id:string, name:string, lapMs:number}>} o.links received link ghosts for this track and class
 * @param {{a?:string, b?:string}|null} o.stored the remembered choice
 * @param {{bronze:number, silver:number, gold:number, volt:number}} [o.medals] medal laps, shown under each pace ghost
 * @returns {{a:Array<{id:string, label:string, sub?:string, disabled?:boolean}>, b:Array<{id:string, label:string, sub?:string}>,
 *   choice:{a:string, b:string}, nextMedal:number}} `nextMedal`: the lowest medal not yet earned (4 when all are)
 */
export function ghostOptions(o) {
  const medal = o.record ? o.record.medal : 0;
  const nextMedal = Math.min(4, medal + 1);
  const a = [{ id: 'none', label: 'None' },
    { id: 'pb', label: 'Your best', sub: o.hasPb && o.record && o.record.bestLap ? fmtTime(o.record.bestLap) : 'No lap yet', disabled: !o.hasPb }];
  for (const l of o.links || []) a.push({ id: `rx:${l.id}`, label: l.name || 'A friend', sub: fmtLapMs(l.lapMs) });
  const lap = (k) => (o.medals && o.medals[k] ? fmtTime(o.medals[k]) : undefined);
  const b = [{ id: 'none', label: 'None' }, { id: 'next', label: 'Next', sub: MEDAL_LABELS[nextMedal] },
    ...MEDAL_KEYS.map((k, i) => ({ id: k, label: MEDAL_LABELS[i + 1], sub: lap(k) }))];
  const st = o.stored || {};
  let ca = a.some((x) => x.id === st.a && !x.disabled) ? st.a : (o.hasPb ? 'pb' : 'none');
  if (ca === 'pb' && !o.hasPb) ca = 'none';
  const cb = b.some((x) => x.id === st.b) ? st.b : 'next';
  return { a, b, choice: { a: ca, b: cb }, nextMedal };
}

function optionList(ui, label, options, value, onChange) {
  return h('div.vm-opts', { role: 'radiogroup', 'aria-label': label }, ...options.map((opt) => {
    const b = h('button', { type: 'button', role: 'radio', class: 'vm-opt', 'aria-checked': String(opt.id === value), disabled: !!opt.disabled },
      h('span.vm-opt__label', null, opt.label), opt.sub ? h('span.vm-opt__sub', null, opt.sub) : null);
    b.addEventListener('click', () => { if (!opt.disabled) { ui.sound('tap'); onChange(opt.id); } });
    return b;
  }));
}

/**
 * Register the 'timeAttack' screen and the 'taCard' sheet.
 * @param {Object} ui
 * @returns {void}
 */
export function registerTimeAttack(ui) {
  const M = ui.meta;

  ui.registerScreen('timeAttack', (ctx, params) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Time Attack', cls: 'vm-ta' });
    let classId = M.CLASS_IDS.includes(params.classId) ? params.classId : null;
    let tabs = null;

    function render() {
      const save = ctx.save();
      fill(shell.right, c.walletChip({ coins: save.wallet.coins }));
      if (!M.isUnlocked(save, 'timeAttack')) {
        fill(shell.wrap, lockedBody(ctx, 'timeAttack', 'Chase medal laps on any open track, with a ghost to race.'));
        return;
      }
      if (!classId) { const cur = M.carDef(save.garage.current); classId = cur ? cur.classId : 'C'; }
      const view = M.timeAttackView(save);
      const pairs = view.filter((p) => p.classId === classId);
      const medalSum = view.reduce((n, p) => n + (p.record ? p.record.medal : 0), 0);
      const classSum = pairs.reduce((n, p) => n + (p.record ? p.record.medal : 0), 0);
      if (!tabs) {
        tabs = c.tabs({ items: M.CLASS_IDS.map((id) => ({ id, label: `Class ${id}` })), active: classId,
          onChange: (id) => { classId = id; shell.scroll.scrollTop = 0; ctx.sound('nav'); render(); } });
      }
      tabs.setActive(classId);
      const classLock = classId !== 'C' && !M.isUnlocked(save, `licence.${classId}`)
        ? `Class ${classId} needs its licence: beat ${rivalLabel(M, M.CLASSES[classId].licenceRival)}.`
        : (!M.ownedCarsOfClass(save, classId).length ? `You hold the licence but own no class ${classId} car yet.` : null);

      const rows = pairs.map((p) => {
        const sl = M.parseSlotKey(p.slotKey).def;
        const reason = taLockReason(M, save, p.slotKey, classId);
        const rec = p.record;
        const medal = rec ? rec.medal : 0;
        const nextKey = MEDAL_KEYS[Math.min(3, medal)];
        const b = h('button', { type: 'button', class: ['vm-tarow', reason ? 'is-locked' : ''], style: { '--accent': `var(--vl-venue-${sl.venue})` },
          'aria-disabled': reason ? 'true' : null, dataset: { slot: p.slotKey },
          'aria-label': `${sl.name}. ${reason || `${MEDAL_LABELS[medal]} medal${rec && rec.bestLap ? `, best ${fmtTime(rec.bestLap)}` : ''}`}` },
        trackMap(p.track, { cls: 'vm-tarow__map' }),
        h('span.vm-tarow__main', null,
          h('span', { class: ['vl-display', 'vl-1l', 'vm-tarow__name', sl.name.length > 15 ? 'is-long' : ''] }, sl.name),
          h('span.vm-tarow__sub', null, reason ? [icon('lock'), reason]
            : (medal >= 4 ? 'Every medal earned' : `${MEDAL_LABELS[medal + 1]}: ${fmtTime(p.medals[nextKey])}`))),
        reason ? null : h('span.vm-tarow__best', null, c.medal(medal, { size: 'm' }), h('span.vm-tarow__lap', null, rec && rec.bestLap ? fmtTime(rec.bestLap) : 'No lap')),
        reason ? null : icon('chevron', { cls: 'vm-tarow__chev' }));
        b.addEventListener('click', () => {
          if (reason) { ctx.sound('error'); ctx.toasts.push({ icon: 'lock', accent: 'var(--vl-text-2)', title: `${sl.name} is locked`, sub: reason, coins: 0, silent: true }); return; }
          ctx.openSheet('taCard', { slotKey: p.slotKey, classId });
        });
        return b;
      });

      fill(shell.wrap,
        h('div.vm-ta__sum', null,
          h('div.vl-stat', null, h('span.vl-caption', null, 'All classes'), h('span.vl-stat__v', null, `${fmtInt(medalSum)} / 176`),
            c.bar({ value: medalSum / 176, accent: 'var(--vl-coin)', label: 'Medal tiers earned' })),
          h('div.vl-stat', null, h('span.vl-caption', null, `Class ${classId}`), h('span.vl-stat__v', null, `${fmtInt(classSum)} / 44`),
            c.bar({ value: classSum / 44, accent: `var(--vl-class-${classId})`, label: `Class ${classId} medal tiers` }))),
        tabs,
        classLock ? h('div.vm-ta__lock', null, note('lock', classLock, 'warn'),
          M.isUnlocked(save, `licence.${classId}`) || classId === 'C'
            ? c.button({ label: 'Dealership', kind: 'secondary', icon: 'car', onClick: () => ctx.go('garage', { tab: 'dealer' }) }) : null) : null,
        sectionHead(`${M.CLASSES[classId].name} class`, 'Medal tiers: bronze 1 to volt 4'),
        h('div.vm-list', null, ...rows));
    }
    render();
    return { el: shell.root, refresh: render };
  }, { backdrop: null });

  ui.registerScreen('taCard', (ctx, params) => {
    const { c } = ctx;
    const base = M.parseSlotKey(params.slotKey);
    const classId = params.classId;
    const root = h('div.vl-ecard.vm-tacard');
    if (!base || !M.CLASS_IDS.includes(classId)) {
      root.append(c.emptyState({ icon: 'info', title: 'Unknown track', text: String(params.slotKey) }));
      return { el: root };
    }
    const hasReverse = M.CAREER_REVERSE_SLOTS.includes(`${base.slot}R`);
    let reverse = !!base.reverse && hasReverse;
    let carId = null;
    let pick = null;

    function render() {
      const save = ctx.save();
      const slotKey = `${base.slot}${reverse ? 'R' : ''}`;
      const pair = M.timeAttackPair(save, slotKey, classId);
      const key = `${slotKey}:${classId}`;
      const owned = M.ownedCarsOfClass(save, classId);
      if (!carId || !owned.includes(carId)) {
        const pref = save.garage.lastByClass[classId];
        carId = owned.includes(save.garage.current) ? save.garage.current : (owned.includes(pref) ? pref : owned[0] || null);
      }
      const reason = taLockReason(M, save, slotKey, classId);
      const rec = pair.record;
      const medal = rec ? rec.medal : 0;
      const store = ctx.modes.ghosts;
      const hasPb = !!store.pb(slotKey, classId);
      const links = store.rx().map((x) => ({ ...x, d: decode(x.payload) }))
        .filter((x) => x.d.ok && !x.d.ghost.flags.generated && !x.d.ghost.flags.daily && LAYOUT_ID_OF(x.d.ghost) === pair.track.id
          && !!x.d.ghost.reverse === !!pair.track.reverse && (M.carDef(x.d.ghost.carId) || {}).classId === classId)
        .map((x) => ({ id: x.id, name: x.d.ghost.name || 'A friend', lapMs: x.d.ghost.lapMs }));
      const stored = (ctx.settings().taGhosts || {})[key] || null;
      const opts = ghostOptions({ record: rec, hasPb, links, stored: pick || stored, medals: pair.medals });
      pick = opts.choice;
      const setPick = (patch) => {
        pick = { ...pick, ...patch };
        ctx.setSettings({ taGhosts: { ...(ctx.settings().taGhosts || {}), [key]: pick } });
        render();
      };
      const tune = carId ? M.tuneFor(save, carId, base.slot) : { gear: 0, magnet: 0 };
      const tuned = tune.gear !== 0 || tune.magnet !== 0;
      const canTune = M.isUnlocked(save, 'tuning.gear');
      const face = paceGhostFace(base.slot, 'gold');
      const bKey = pick.b === 'next' ? MEDAL_KEYS[opts.nextMedal - 1] : (MEDAL_KEYS.includes(pick.b) ? pick.b : null);
      const bFace = bKey ? paceGhostFace(base.slot, bKey) : null;

      const medals = h('div.vl-targets-wrap', null, h('span.vl-caption', null, 'Medal laps'),
        h('div.vl-targets', null, ...MEDAL_KEYS.map((k, i) => h('div', { class: ['vl-target', medal > i ? 'is-reached' : ''] },
          c.medal(i + 1, { size: 's' }), h('span.vl-target__v', null, fmtTime(pair.medals[k]))))),
        h('div.vm-medalcoins', { 'aria-label': 'Coins for each medal, paid once' }, ...MEDAL_KEYS.map((k, i) => h('span', { class: medal > i ? 'is-paid' : '' },
          pair.paysMedals ? [icon('coin'), medal > i ? 'paid' : `+${fmtInt(M.medalCoins(classId, i + 1))}`] : '—'))));

      const carPick = owned.length > 1 ? h('div.vl-carpick', { role: 'radiogroup', 'aria-label': 'Car' }, ...owned.map((id) => {
        const b = h('button', { type: 'button', role: 'radio', class: 'vl-carpick__opt', 'aria-checked': String(id === carId) },
          h('span.vl-display.vl-d-s.vl-1l', null, M.carDef(id).name), h('span.vl-caption', null, `PR ${fmtInt(M.carRating(save, id))}`));
        b.addEventListener('click', () => { carId = id; ctx.sound('select'); render(); });
        return b;
      })) : null;

      const keep = root.querySelector('.vl-scroll') ? root.querySelector('.vl-scroll').scrollTop : 0;
      root.style.setProperty('--accent', `var(--vl-venue-${base.def.venue})`);
      fill(root,
        h('div.vl-ecard__head', null,
          h('div.vl-ecard__cap', null, h('span.vl-caption', null, `Time Attack · ${VENUE_NAMES[base.def.venue] || base.def.venue}`),
            c.iconButton({ icon: 'close', label: 'Close', onClick: () => ctx.closeSheet() })),
          c.title(base.def.name, `${c.sizeFor(base.def.name, 14)} vl-ecard__title`, 'h2'),
          h('div.vl-ecard__meta', null,
            h('div.vl-ecard__facts', null,
              h('div.vl-chips', null, c.modeChip('TA'), c.classBadge(classId), c.chip('Out-lap + 3 timed laps', { icon: 'stopwatch' }),
                reverse ? c.chip('Reverse', { icon: 'retry', accent: 'var(--vl-amber)' }) : null),
              h('p.vl-ecard__track', null, h('b', null, rec && rec.bestLap ? `Your best: ${fmtTime(rec.bestLap)}` : 'No lap set yet'),
                h('span', null, face ? `Gold is ${face.name}'s lap: ${fmtTime(pair.medals.gold)}` : `${base.def.lanes} lanes`))),
            trackMap(pair.track, { detail: true, cls: 'vl-ecard__map', label: `Circuit: ${base.def.name}` }))),
        h('div.vl-ecard__body.vl-scroll', null,
          h('p.vl-ecard__rule', null, icon('info', { cls: 'vl-ecard__ruleicon' }), h('span', null, modeRule('TA'))),
          hasReverse ? c.segmented({ label: 'Direction', value: reverse ? 'r' : 'f', options: [{ id: 'f', label: 'Forward' }, { id: 'r', label: 'Reverse' }],
            onChange: (id) => { reverse = id === 'r'; pick = null; ctx.sound('select'); render(); } }) : null,
          !pair.paysMedals ? note('info', 'The reverse layout keeps its own best lap and medal. Medal coins are paid on the forward layout only.') : null,
          medals,
          h('div.vl-stats', null,
            h('div.vl-stat', null, h('span.vl-caption', null, 'Purse'), h('span.vl-stat__v.vl-coin-c', null, icon('coin'), fmtInt(pair.purse))),
            h('div.vl-stat', null, h('span.vl-caption', null, 'Medal'), h('span.vl-stat__v', null, MEDAL_LABELS[medal])),
            h('div.vl-stat', null, h('span.vl-caption', null, 'Sessions'), h('span.vl-stat__v', null, fmtInt(rec ? rec.sessions : 0)))),
          h('div.vm-ghostpick', null,
            h('span.vl-caption', null, icon('ghost'), ' Ghost A: a lap to chase'),
            optionList(ctx, 'Ghost A', opts.a, pick.a, (id) => setPick({ a: id })),
            h('span.vl-caption', null, icon('medal'), ' Ghost B: a medal pace'),
            optionList(ctx, 'Ghost B', opts.b, pick.b, (id) => setPick({ b: id })),
            h('p.vm-ghostpick__note', null, pick.a === 'none' && pick.b === 'none' ? 'No ghosts: an empty track.'
              : `${bFace ? `${bFace.name} drives the ${MEDAL_LABELS[MEDAL_KEYS.indexOf(bKey) + 1].toLowerCase()} lap. ` : ''}Ghosts start with your timed lap and cannot touch you. The live gap is to ghost ${pick.a !== 'none' ? 'A' : 'B'}.`)),
          carPick ? h('div.vl-ecard__cars', null, h('div.vl-caption', null, 'Car'), carPick) : null,
          carId ? c.row({ icon: 'sliders', title: canTune ? (tuned ? `Tuned for this track: gear ${tune.gear > 0 ? '+' : ''}${tune.gear}, magnet ${tune.magnet > 0 ? '+' : ''}${tune.magnet}` : 'Neutral tuning') : 'Tuning is locked',
            sub: canTune ? 'Open the tuning tab for this track' : `Gear tuning unlocks when you beat ${rivalLabel(M, 1)}`, chevron: canTune, disabled: !canTune, cls: 'vm-wraprow',
            onClick: () => { if (!canTune) return; ctx.closeSheet(); ctx.go('garage', { tab: 'tuning', slot: base.slot, carId }); } }) : null),
        h('div.vl-ecard__foot', null,
          reason ? h('p.vl-ecard__lock', null, icon('lock'), h('span', null, reason)) : null,
          reason
            ? (M.ownedCarsOfClass(save, classId).length ? c.button({ label: 'Locked', kind: 'secondary', icon: 'lock', disabled: true, wide: true })
              : c.button({ label: `Get a class ${classId} car`, kind: 'secondary', icon: 'car', wide: true, onClick: () => { ctx.closeSheet(); ctx.go('garage', { tab: 'dealer' }); } }))
            : c.button({ label: 'Start', kind: 'primary', icon: 'play', wide: true, sub: M.carDef(carId).name, attrs: { 'data-autofocus': '' },
              onClick: () => {
                if (ctx.save().garage.current !== carId) ctx.update((x) => { const r = M.selectCar(x, carId); return r.ok ? r.save : x; });
                if (pick.a.startsWith('rx:')) store.rxTouch(pick.a.slice(3));
                ctx.startEvent({ kind: 'timeAttack', slotKey, classId, carId, ghosts: { a: pick.a, b: pick.b } });
              } })));
      const sc = root.querySelector('.vl-scroll');
      if (sc && keep) sc.scrollTop = keep;
    }
    render();
    return { el: root, refresh: render };
  }, { sheet: true });
}
