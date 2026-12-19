// Voltline UI — garage, paint booth tab (02 §7): six slots (paint, second colour, finish, livery, rail glow,
// sparks). Tapping any item previews it on the car, owned or not; owned items equip for free, coin items show their
// price and what is missing, earned items say exactly how they are earned. Titles live on the profile screen.

import { h } from '../../components/dom.js';
import { icon } from '../../components/icons.js';
import { fmtInt } from '../../components/format.js';
import { swatchStyle, coinReason, refusalText, explain, confirmToast, applyMeta, note } from '../modeKit.js';

/** The booth's slots: which catalog kind fills them and where they apply. */
export const PAINT_SLOTS = Object.freeze([
  { slot: 'paint', kind: 'paint', label: 'Paint', scope: 'car' },
  { slot: 'paint2', kind: 'paint', label: '2nd colour', scope: 'car' },
  { slot: 'finish', kind: 'finish', label: 'Finish', scope: 'car' },
  { slot: 'livery', kind: 'livery', label: 'Livery', scope: 'car' },
  { slot: 'rail', kind: 'rail', label: 'Glow', scope: 'profile' },
  { slot: 'spark', kind: 'spark', label: 'Sparks', scope: 'profile' },
]);

/**
 * The items of one booth slot with their state in THAT slot (an item equipped as paint is only "owned" when the
 * second-colour slot is open).
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {string} carId
 * @param {string} slot one of PAINT_SLOTS[].slot
 * @returns {{slot:Object, equipped:string, items:Array<Object>, owned:number, total:number}} items are
 *   `cosmeticStatus` rows plus `here` ('equipped' | 'owned' | 'for_sale' | 'locked') and `reason` (why it cannot be
 *   equipped or bought right now; null when it can)
 */
export function boothItems(M, save, carId, slot) {
  const def = PAINT_SLOTS.find((x) => x.slot === slot) || PAINT_SLOTS[0];
  const view = M.cosmeticShopView(save, { carId, kind: def.kind });
  const kind = view.kinds[0] || { items: [], owned: 0, total: 0 };
  const equipped = view.equipped[def.slot];
  const items = kind.items.map((it) => {
    const here = it.id === equipped ? 'equipped' : (it.owned ? 'owned' : it.state);
    let reason = null;
    if (here === 'for_sale' && !it.affordable) reason = coinReason(save, it.price);
    else if (here === 'locked') reason = it.hidden ? 'A hidden achievement unlocks this.' : `${it.unlock}.`;
    return { ...it, here, reason };
  });
  return { slot: def, equipped, items, owned: kind.owned, total: kind.total };
}

/**
 * Build the paint booth tab.
 * @param {Object} g garage controller
 * @returns {HTMLElement}
 */
export function renderPaint(g) {
  const { ui, M, c, state } = g;
  const save = g.save();
  const carId = g.carId();
  if (!PAINT_SLOTS.some((x) => x.slot === state.paintSlot)) state.paintSlot = 'paint';
  const booth = boothItems(M, save, carId, state.paintSlot);
  const look = M.carLook(save, carId);
  const pick = booth.items.find((x) => x.id === state.paintPick) || booth.items.find((x) => x.id === booth.equipped) || booth.items[0];

  const slotRow = h('div.vm-slots', { role: 'tablist', 'aria-label': 'What to change' }, ...PAINT_SLOTS.map((sl) => {
    const b = h('button', { type: 'button', role: 'tab', class: 'vm-slot', 'aria-selected': String(sl.slot === state.paintSlot) },
      h('i.vm-slot__sw', { style: swatchStyle(look[sl.slot], look), 'aria-hidden': 'true' }), h('span', null, sl.label));
    b.addEventListener('click', () => { ui.sound('tap'); g.set({ paintSlot: sl.slot, paintPick: null, preview: null }); });
    return b;
  }));

  function choose(it, el) {
    ui.sound('tap');
    const at = el && el.getBoundingClientRect ? el.getBoundingClientRect().top : null;
    g.set({ paintPick: it.id, preview: it.hidden ? null : { [booth.slot.slot]: it.id } });
    // the pick card (name, Buy / Fit) is sticky at the top of the panel (R1-UI-12), so the panel does not scroll up to
    // it: the tapped swatch stays under the finger, clear of the card, whatever the card's new height (R3-SE-07)
    g.holdSwatch(it.id, at);
  }

  function equip(it) {
    const out = applyMeta(ui, (s) => M.equip(s, { slot: booth.slot.slot, id: it.id, carId }));
    if (out.ok) { ui.sound('equip'); state.preview = null; confirmToast(ui, `${it.name} fitted`, booth.slot.scope === 'car' ? M.carDef(carId).name : 'On every car you drive', { icon: 'palette', accent: 'var(--vl-arc)' }); g.render(); }
    else explain(ui, 'Not fitted', refusalText(M, ui.save(), out.reason, { unlock: it.unlock }));
  }

  function buy(it) {
    const out = applyMeta(ui, (s) => M.buyCosmetic(s, it.id, { today: ui.today(), equip: { slot: booth.slot.slot, carId } }));
    if (out.ok) {
      ui.toasts.cue('purchase', {}, { first: true });   // first, then any award it completed (R2-UI-08)
      state.preview = null;
      confirmToast(ui, `${it.name} bought and fitted`, `${fmtInt(out.price)} coins spent`, { icon: 'palette', accent: 'var(--vl-volt)', silent: true });
      g.render();
    } else {
      explain(ui, 'Not bought', refusalText(M, ui.save(), out.reason, { price: out.price || it.price, unlock: out.unlock || it.unlock }));
    }
  }

  let action = null;
  let status = '';
  if (pick) {
    if (pick.here === 'equipped') { status = 'Fitted now'; }
    else if (pick.here === 'owned') {
      status = pick.free ? 'Free' : 'Owned';
      action = c.button({ label: 'Fit', kind: 'primary', icon: 'check', onClick: () => equip(pick), cls: 'vm-pick__btn' });
    } else if (pick.here === 'for_sale') {
      status = 'For sale';
      action = c.button({ label: 'Buy', kind: 'primary', price: pick.price, disabled: !pick.affordable, onClick: () => buy(pick), cls: 'vm-pick__btn' });
    } else { status = 'Locked'; }
  }
  const pickBar = pick ? h('div', { class: `vm-pick is-${pick.here}` },
    h('i.vm-pick__sw', { style: pick.hidden ? null : swatchStyle(pick.id, look), 'aria-hidden': 'true' }, pick.here === 'locked' ? icon('lock') : null),
    h('div.vm-pick__text', null,
      h('span.vl-caption', null, `${booth.slot.label} · ${status}`),
      h('span.vl-display.vl-d-s.vl-1l', null, pick.name)),
    action,
    pick.reason ? note(pick.here === 'locked' ? 'lock' : 'info', pick.here === 'locked' ? `How to get it: ${pick.reason}` : pick.reason, 'warn')
      : (pick.here === 'owned' ? note('info', 'Shown on the car as a preview. Fit it to keep it.') : null)) : null;

  const grid = h('div.vm-swatches', { role: 'listbox', 'aria-label': `${booth.slot.label} options` }, ...booth.items.map((it) => {
    const b = h('button', { type: 'button', role: 'option', class: `vm-sw is-${it.here}`, 'aria-selected': String(pick && it.id === pick.id),
      'aria-label': `${it.name}, ${it.here === 'equipped' ? 'fitted' : (it.here === 'owned' ? 'owned' : (it.here === 'for_sale' ? `${it.price} coins` : 'locked'))}`,
      dataset: { id: it.id } },
    h('i.vm-sw__chip', { style: it.hidden ? null : swatchStyle(it.id, look), 'aria-hidden': 'true' }),
    it.here === 'equipped' ? h('span.vm-sw__mark.vm-sw__mark--on', null, icon('check')) : null,
    it.here === 'locked' ? h('span.vm-sw__mark.vm-sw__mark--lock', null, icon('lock')) : null,
    it.here === 'for_sale' ? h('span', { class: ['vm-sw__price', it.affordable ? '' : 'is-short'] }, icon('coin'), fmtInt(it.price)) : null);
    b.addEventListener('click', () => choose(it, b));
    return b;
  }));

  return h('div.vm-tab.vm-tab--paint', null,
    slotRow,
    pickBar,
    h('div.vm-sec', null, h('h2.vl-caption', null, `${booth.slot.label} · ${booth.slot.scope === 'car' ? `on the ${M.carDef(carId).name} only` : 'on every car you drive'}`),
      h('span.vm-sec__r', null, `${fmtInt(booth.items.filter((x) => x.owned).length)} / ${fmtInt(booth.items.length)} owned`)),
    grid);
}
