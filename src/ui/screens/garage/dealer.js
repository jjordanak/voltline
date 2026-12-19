// Voltline UI — garage, dealership tab (02 §3.4): all ten cars by class. Owned cars can be selected, cars on sale
// show their price and what is missing, locked cars are silhouettes that say exactly who has to be beaten, prize
// cars say they cannot be bought. Tapping a car puts it on the stage and compares it with the car you drive.

import { h } from '../../components/dom.js';
import { icon } from '../../components/icons.js';
import { fmtInt } from '../../components/format.js';
import { carSilhouette, statBars, coinReason, rivalLabel, refusalText, explain, confirmToast, applyMeta, note } from '../modeKit.js';

/**
 * A dealership row with the words the tab shows.
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {Object} row a `dealershipView` row
 * @returns {{state:string, line:string, reason:(string|null), canBuy:boolean}} `line`: the short status under the
 *   name; `reason`: why it cannot be bought right now (null when it can, or when it is owned)
 */
export function dealerWords(M, save, row) {
  if (row.state === 'owned') return { state: 'owned', line: 'In your garage', reason: null, canBuy: false };
  if (row.state === 'prize') {
    return { state: 'prize', line: 'Prize car', canBuy: false,
      reason: `A prize car: it cannot be bought. Beat ${rivalLabel(M, row.needsRival)} and it is yours.` };
  }
  if (row.state === 'locked') {
    return { state: 'locked', line: `${fmtInt(row.price)} coins, once on sale`, canBuy: false,
      reason: `Not on sale yet. It reaches the dealership when you beat ${rivalLabel(M, row.needsRival)}.` };
  }
  if (!row.affordable) return { state: 'for_sale', line: `${fmtInt(row.price)} coins`, canBuy: false, reason: coinReason(save, row.price) };
  return { state: 'for_sale', line: `${fmtInt(row.price)} coins`, reason: null, canBuy: true };
}

/**
 * Build the dealership tab.
 * @param {Object} g garage controller
 * @returns {HTMLElement}
 */
export function renderDealer(g) {
  const { ui, M, c, state } = g;
  const save = g.save();
  const rows = M.dealershipView(save);
  const current = save.garage.current;
  const pickId = state.dealerCar && rows.some((r) => r.carId === state.dealerCar) ? state.dealerCar : current;
  const pick = rows.find((r) => r.carId === pickId);
  const def = M.carDef(pick.carId);
  const words = dealerWords(M, save, pick);
  const hidden = words.state === 'locked' || words.state === 'prize';

  async function buy() {
    const ok = await ui.confirm({ title: `Buy the ${def.name}?`, ok: `Buy · ${fmtInt(pick.price)}`, cancel: 'Not now',
      text: `${fmtInt(pick.price)} coins. It arrives stock, in its factory paint. Cars cannot be sold.` });
    if (!ok) return;
    const out = applyMeta(ui, (s) => M.buyCar(s, pick.carId, { today: ui.today() }));
    if (out.ok) {
      ui.toasts.cue('carWon', {}, { first: true });     // first, then any award it completed (R2-UI-08)
      confirmToast(ui, `${def.name} is yours`, `Class ${def.classId} · ${fmtInt(out.price)} coins spent`, { icon: 'car', accent: 'var(--vl-volt)', silent: true });
      ui.update((s) => { const r = M.selectCar(s, pick.carId); return r.ok ? r.save : s; });
      g.set({ dealerCar: pick.carId, reveal: true });
    } else {
      explain(ui, 'Not bought', refusalText(M, ui.save(), out.reason, { price: out.price, needsRival: out.needsRival }));
    }
  }

  function drive() {
    ui.update((s) => { const r = M.selectCar(s, pick.carId); return r.ok ? r.save : s; });
    ui.sound('select');
    confirmToast(ui, `Driving the ${def.name}`, 'Preselected for its class', { icon: 'car', accent: 'var(--vl-arc)' });
  }

  let action;
  if (words.state === 'owned') {
    action = pick.carId === current
      ? c.button({ label: 'Your current car', kind: 'secondary', icon: 'check', disabled: true, wide: true })
      : c.button({ label: 'Drive this car', kind: 'primary', icon: 'car', wide: true, onClick: drive });
  } else if (words.state === 'for_sale') {
    action = c.button({ label: 'Buy', kind: 'primary', price: pick.price, wide: true, disabled: !words.canBuy, onClick: buy });
  } else {
    action = c.button({ label: words.state === 'prize' ? 'Prize car' : 'Not on sale yet', kind: 'secondary', icon: 'lock', disabled: true, wide: true });
  }

  const mine = M.effectiveStats(save, current, null, { neutral: true });
  const theirs = pick.owned ? M.effectiveStats(save, pick.carId, null, { neutral: true }) : M.effectiveStatsFor(pick.carId, 0, M.NEUTRAL_TUNE);
  const detail = h('div', { class: `vm-deal is-${words.state}`, style: { '--accent': `var(--vl-class-${def.classId})` } },
    h('div.vm-deal__head', null,
      h('span.vl-caption', null, `Class ${def.classId} · ${M.CLASSES[def.classId].name} · ${pick.owned ? 'PR' : 'stock PR'} ${fmtInt(pick.pr)}`),
      h('p.vm-deal__char', null, hidden ? def.silhouette.split(':')[0] : def.character)),
    // the decision first (why not, the price), the comparison under it
    words.reason ? note(hidden ? 'lock' : 'info', words.reason, 'warn') : null,
    action,
    pick.carId === current ? null : h('div.vm-deal__cmp', null,
      h('span.vl-caption', null, `${pick.owned ? 'As built' : 'Stock'}, against your ${M.carDef(current).name}`),
      statBars(ui, mine, theirs, { ids: ['accel', 'top', 'grip', 'stab', 'brake', 'boost'] })));

  const groups = M.CLASS_IDS.map((cls) => {
    const list = rows.filter((r) => r.classId === cls);
    const licence = cls === 'C' || M.isUnlocked(save, `licence.${cls}`);
    return h('section.vm-dealgroup', null,
      h('div.vm-sec', null,
        h('h2.vl-caption', null, c.classBadge(cls), ` ${M.CLASSES[cls].name}`),
        h('span.vm-sec__r', null, licence ? 'Licence held' : `Licence: beat ${rivalLabel(M, M.CLASSES[cls].licenceRival)}`)),
      h('div.vm-cars', null, ...list.map((r) => {
        const w = dealerWords(M, save, r);
        const d = M.carDef(r.carId);
        const dark = w.state === 'locked' || w.state === 'prize';
        const lookOf = r.owned ? M.carLook(save, r.carId) : d.look;
        const b = h('button', { type: 'button', class: `vm-carcard is-${w.state}`, 'aria-pressed': String(r.carId === pick.carId), dataset: { car: r.carId },
          style: { '--accent': `var(--vl-class-${cls})` },
          'aria-label': `${d.name}. ${w.state === 'owned' ? 'Owned' : (w.state === 'for_sale' ? `For sale, ${r.price} coins` : (w.state === 'prize' ? 'Prize car, locked' : 'Locked'))}` },
        carSilhouette(r.carId, { paint: lookOf.paint, paint2: lookOf.paint2, finish: lookOf.finish, livery: lookOf.livery, glow: save.cosmetics.equipped.rail, locked: dark, cls: 'vm-carcard__art' }),
        h('span.vm-carcard__name.vl-display.vl-1l', null, d.name),
        h('span.vm-carcard__line', null,
          w.state === 'owned' ? [icon('check'), r.carId === current ? 'Driving' : 'Owned']
            : (w.state === 'for_sale' ? [icon('coin'), fmtInt(r.price)] : [icon('lock'), w.state === 'prize' ? 'Prize' : 'Locked'])));
        b.addEventListener('click', () => { ui.sound('tap'); g.set({ dealerCar: r.carId }); });
        return b;
      })));
  });

  return h('div.vm-tab.vm-tab--dealer', null, detail, ...groups);
}
