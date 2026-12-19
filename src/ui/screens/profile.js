// Voltline UI — the profile (02 §7.1 titles, §10 completion, §11.4 export / import / reset, §15.1): name and
// title, completion percentage with its five parts, lifetime numbers, car mastery at a glance, and the save data
// tools. Import shows what is in the incoming save before anything is replaced; reset asks twice.
//
// Save-data seams on `app` (all optional): importPreview(text), importSave(text) → { ok, save?, reason? } (the app
// keeps the old save as the backup and swaps its in-memory save), resetProgress() → { ok, save? }. Without them the
// screen previews with the pure meta functions and applies through `app.setSave`.

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { fmtInt, fmtDec1 } from '../components/format.js';
import { tierName } from '../components/labels.js';
import { shareWithUi, readClipboard } from '../share.js';
import { pageShell, sectionHead, note, explain, confirmToast, applyMeta, fill } from './modeKit.js';

/** Why an import text was refused, in plain words. */
export const IMPORT_REASONS = Object.freeze({
  format: 'That is not a Voltline save. A save starts with "VL1." and is one long line.',
  checksum: 'The save text is incomplete or was changed. Copy it again, all of it.',
  parse: 'The save text is damaged and cannot be read.',
  schema_newer: 'This save comes from a newer version of the game. Update the game, then import it.',
  invalid: 'The save could not be read by this version of the game.',
  quota: 'The device is out of storage for this site. The save was not replaced.',
  stale: 'The game is open in another tab with newer progress. Close the other tab and try again.',
});

/**
 * Play time as "3 h 12 min" / "47 min".
 * @param {number} seconds
 * @returns {string}
 */
export function fmtPlayTime(seconds) {
  const m = Math.floor((Number(seconds) || 0) / 60);
  const hrs = Math.floor(m / 60);
  return hrs > 0 ? `${fmtInt(hrs)} h ${m - hrs * 60} min` : `${m} min`;
}

/**
 * The five parts of the completion percentage (02 §10) with their totals.
 * @param {Object} M meta namespace
 * @param {Object} save
 * @returns {{pct:number, done:number, total:number, parts:Array<{id:string, label:string, short:string, value:number, max:number}>}}
 */
export function completionParts(M, save) {
  const cmp = M.completion(save);
  const p = cmp.parts;
  return { pct: cmp.pct, done: cmp.done, total: cmp.total, parts: [
    { id: 'stars', label: 'Career stars', short: 'Stars', value: p.stars, max: 162 },
    { id: 'medals', label: 'Time Attack medal tiers', short: 'Medals', value: p.medals, max: 176 },
    { id: 'achievementTiers', label: 'Award tiers', short: 'Awards', value: p.achievementTiers, max: 143 },
    { id: 'upgradeLevels', label: 'Upgrade levels', short: 'Upgrades', value: p.upgradeLevels, max: 360 },
    { id: 'cars', label: 'Cars', short: 'Cars', value: p.cars, max: 10 },
  ] };
}

function previewImport(ui, text) {
  const { app, meta: M } = ui;
  if (typeof app.importPreview === 'function') return app.importPreview(text);
  if (app.store && typeof app.store.importPreview === 'function') return app.store.importPreview(text);
  const p = M.parseExport(text);
  if (!p.ok) return { ok: false, reason: p.reason };
  const n = M.normaliseSave(p.raw, { today: ui.today() });
  if (n.status === 'newer') return { ok: false, reason: 'schema_newer' };
  if (n.status !== 'ok') return { ok: false, reason: 'invalid' };
  return { ok: true, save: n.save, summary: { coins: n.save.wallet.coins, stars: M.countStars(n.save), cars: Object.keys(n.save.garage.cars).length,
    rev: n.save.rev, updatedAt: n.save.updatedAt } };
}

function applyImport(ui, text, preview) {
  const { app } = ui;
  if (typeof app.importSave === 'function') return app.importSave(text);
  if (app.store && typeof app.store.importApply === 'function') {
    const out = app.store.importApply(text);
    if (out.ok && app.setSave) app.setSave(out.save);
    return out;
  }
  if (!app.setSave) return { ok: false, reason: 'invalid' };
  return { ok: true, save: app.setSave(preview.save) || preview.save, noBackup: true };
}

/**
 * Register the 'profile' screen and its sheets ('titlePicker', 'importSave').
 * @param {Object} ui
 * @returns {void}
 */
export function registerProfile(ui) {
  const M = ui.meta;

  ui.registerScreen('titlePicker', (ctx) => {
    const { c } = ctx;
    const box = h('div.vm-sheetpage');
    function render() {
      const save = ctx.save();
      const view = M.cosmeticShopView(save, { kind: 'title' });
      const items = view.kinds[0] ? view.kinds[0].items : [];
      const cur = save.profile.title;
      const sorted = [...items.filter((x) => x.owned), ...items.filter((x) => !x.owned)];
      fill(box,
        h('div.vm-sheethead', null, h('h2.vl-display.vl-d-m.vl-slant', null, 'Title'),
          c.iconButton({ icon: 'close', label: 'Close', onClick: () => ctx.closeSheet() })),
        h('div.vl-scroll.vm-sheetbody', null,
          h('p.vl-body-s.vl-t2', null, 'Shown under your name on results, in Versus and on challenge links.'),
          h('div.vm-list', { role: 'radiogroup', 'aria-label': 'Title' }, ...sorted.map((it) => {
            const on = it.id === cur;
            return c.row({
              icon: it.owned ? (on ? 'check' : 'user') : 'lock', title: it.name, cls: 'vm-titlerow',
              sub: it.owned ? (on ? 'Worn now' : 'Owned') : (it.hidden ? 'A hidden award unlocks this' : it.unlock),
              accent: on ? 'var(--vl-green)' : (it.owned ? 'var(--vl-arc)' : 'var(--vl-text-3)'), disabled: !it.owned,
              label: `${it.name}. ${it.owned ? (on ? 'Worn now' : 'Owned, tap to wear') : `Locked. ${it.unlock}`}`,
              onClick: () => {
                if (!it.owned) { explain(ctx, 'Locked title', it.hidden ? 'A hidden award unlocks this.' : `${it.unlock}.`); return; }
                if (on) return;
                const out = applyMeta(ctx, (s) => M.equip(s, { slot: 'title', id: it.id }));
                if (out.ok) { ctx.sound('equip'); confirmToast(ctx, `Title: ${it.name}`, '', { icon: 'user', accent: 'var(--vl-arc)' }); }
              },
            });
          }))));
    }
    render();
    return { el: box, refresh: render };
  }, { sheet: true });

  ui.registerScreen('importSave', (ctx) => {
    const { c } = ctx;
    const area = h('textarea', { class: 'vl-input vm-sharebox', rows: 5, placeholder: 'VL1.…', 'aria-label': 'Save text', autocomplete: 'off', spellcheck: 'false' });
    const out = h('div.vm-import__out', { 'aria-live': 'polite' });
    const actions = h('div.vl-dialog__actions');
    let preview = null;
    function check() {
      const text = area.value.trim();
      preview = text ? previewImport(ctx, text) : null;
      if (!preview) fill(out, note('info', 'Paste the text from "Export save" on the other device.'));
      else if (!preview.ok) fill(out, note('info', IMPORT_REASONS[preview.reason] || IMPORT_REASONS.invalid, 'bad'));
      else {
        const s = preview.summary;
        const mine = ctx.save();
        fill(out,
          h('div.vm-import__cmp', null,
            h('div.vl-stat', null, h('span.vl-caption', null, 'Incoming save'), h('span.vl-stat__v', null, `${fmtInt(s.stars)} stars`),
              h('span.vl-body-s.vl-t2', null, `${fmtInt(s.coins)} coins · ${s.cars} car${s.cars === 1 ? '' : 's'}`)),
            h('div.vl-stat', null, h('span.vl-caption', null, 'This device now'), h('span.vl-stat__v', null, `${fmtInt(M.totalStars(mine))} stars`),
              h('span.vl-body-s.vl-t2', null, `${fmtInt(mine.wallet.coins)} coins · ${Object.keys(mine.garage.cars).length} car${Object.keys(mine.garage.cars).length === 1 ? '' : 's'}`))),
          // FIX(review-meta) R2-META-05: a calendar ahead of this device is moved back by the import; say so (one
          // sentence in the same note, so the buttons still fit an 844×390 landscape sheet).
          note('info', `Importing replaces the progress on this device. The current save is kept as a backup; settings are not touched.${s.calendar ? ` Its calendar (${s.calendar.from}) is ahead of this device, so it continues from today.` : ''}`, 'warn'));
      }
      fill(actions,
        c.button({ label: 'Cancel', kind: 'secondary', onClick: () => ctx.closeSheet(false) }),
        c.button({ label: 'Import', kind: 'danger', disabled: !(preview && preview.ok), onClick: apply }));
    }
    async function apply() {
      if (!preview || !preview.ok) return;
      const s = preview.summary;
      const sure = await ctx.confirm({ title: 'Replace this device\'s progress?', danger: true, ok: 'Replace', cancel: 'Keep mine',
        text: `The incoming save has ${fmtInt(s.stars)} stars and ${fmtInt(s.coins)} coins. Your current save is kept as a backup.` });
      if (!sure) return;
      const res = applyImport(ctx, area.value.trim(), preview);
      if (!res || !res.ok) { explain(ctx, 'Not imported', IMPORT_REASONS[res && res.reason] || IMPORT_REASONS.invalid); return; }
      ctx.closeSheet(true);
      ctx.refresh();
      confirmToast(ctx, 'Save imported', res.noBackup ? 'Progress replaced' : 'The old save is kept as a backup', { icon: 'check' });
    }
    area.addEventListener('input', check);
    const paste = c.button({ label: 'Paste from clipboard', kind: 'secondary', icon: 'plus', wide: true, onClick: async () => {
      const t = await readClipboard();
      if (t === null) { explain(ctx, 'Clipboard not available', 'The browser did not allow reading the clipboard. Tap the box and paste there instead.'); return; }
      area.value = t.trim();
      check();
    } });
    check();
    return {
      el: h('div.vl-dialog.vm-import', null,
        h('h2.vl-display.vl-d-m.vl-slant', null, 'Import save'),
        area, paste, out, actions),
    };
  }, { sheet: true });

  ui.registerScreen('profile', (ctx) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Profile', cls: 'vm-profile' });
    let nameDraft = null;

    async function exportSave() {
      const text = M.exportSave(ctx.save());
      await shareWithUi(ctx, { title: 'Voltline save', text }, { preferCopy: true, copied: 'Save copied', what: 'Your save' });
    }

    async function reset() {
      const first = await ctx.confirm({ title: 'Reset all progress?', danger: true, ok: 'Reset', cancel: 'Keep playing',
        text: 'Stars, coins, cars, upgrades, medals, ghosts and your ladder rating all start again. Settings stay. A backup of the current save is kept.' });
      if (!first) return;
      const second = await ctx.confirm({ title: 'Really start over?', danger: true, ok: 'Yes, erase progress', cancel: 'No, go back',
        text: `You would give up ${fmtInt(M.totalStars(ctx.save()))} stars and ${fmtInt(ctx.save().wallet.coins)} coins. Export your save first if you might want it back.` });
      if (!second) return;
      const { app } = ctx;
      let out = null;
      if (typeof app.resetProgress === 'function') out = app.resetProgress();
      else if (app.store && typeof app.store.reset === 'function') { out = app.store.reset(); if (out.ok && app.setSave) app.setSave(out.save); }
      if (!out || !out.ok) { explain(ctx, 'Not reset', 'This build cannot reset the save from here. Nothing was changed.'); return; }
      confirmToast(ctx, 'Progress reset', 'A backup of the old save is kept', { icon: 'retry', accent: 'var(--vl-arc)' });
      ctx.showTitle();
    }

    function saveName(input) {
      const out = applyMeta(ctx, (s) => M.setProfileName(s, input.value));
      if (out.ok) { nameDraft = null; ctx.sound('select'); confirmToast(ctx, 'Name changed', out.save.profile.name, { icon: 'user', accent: 'var(--vl-arc)' }); }
      else explain(ctx, 'Name not changed', 'A name needs 1 to 12 characters.');
    }

    function render() {
      const save = ctx.save();
      const cmp = completionParts(M, save);
      const st = save.stats;
      const titleDef = M.cosmeticDef ? M.cosmeticDef(save.profile.title) : null;
      const mo = M.masteryOverview(save);
      const ranked = M.isUnlocked(save, 'ranked') ? M.rankedView(save, ctx.today()) : null;
      const canReset = typeof ctx.app.resetProgress === 'function' || !!(ctx.app.store && ctx.app.store.reset);

      const nameField = c.textInput({ label: 'Driver name (max 12)', value: nameDraft === null ? save.profile.name : nameDraft, maxLength: 12,
        onInput: (v) => { nameDraft = v; saveBtn.disabled = !v.trim() || v.trim() === ctx.save().profile.name; } });
      const saveBtn = c.button({ label: 'Save', kind: 'secondary', attrs: { 'aria-label': 'Save name' }, disabled: nameDraft === null || !nameDraft.trim() || nameDraft.trim() === save.profile.name,
        onClick: () => saveName(nameField.input) });
      nameField.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !saveBtn.disabled) saveName(nameField.input); });

      const kv = (label, value) => h('div.vm-kv', null, h('span', null, label), h('b', null, value));
      fill(shell.wrap, h('div.vm-cols', null,
        h('div', null,
          c.panel({ cls: 'vm-prof__id', accent: 'var(--vl-volt)' },
            h('div.vm-prof__name', null, nameField, saveBtn),
            c.row({ icon: 'user', cap: 'Title', title: titleDef ? titleDef.name : 'Rookie', sub: 'Tap to change', chevron: true, cls: 'vm-prof__title',
              onClick: () => ctx.openSheet('titlePicker') })),
          sectionHead('Completion', `${fmtInt(cmp.done)} of ${fmtInt(cmp.total)}`),
          c.panel({ cls: 'vm-prof__cmp', accent: 'var(--vl-arc)' },
            h('div.vm-prof__pct', null, h('b.vl-display', null, `${fmtDec1(cmp.pct)}%`), h('span.vl-caption', null, 'of everything')),
            h('div.vm-stats', null, ...cmp.parts.map((p) => c.meter({ label: p.short, text: `${fmtInt(p.value)} / ${fmtInt(p.max)}`, value: p.value / p.max, accent: 'var(--vl-arc)' })))),
          sectionHead('Car mastery', `${fmtInt(mo.totalLevels)} / ${fmtInt(mo.maxLevels)} levels`),
          h('div.vm-prof__cars', null, ...mo.cars.filter((x) => x.owned).map((x) => h('div.vm-prof__car', null,
            c.classBadge(x.classId), h('span.vm-prof__carname', null, x.name),
            c.pips({ total: x.maxLevel, filled: x.level, accent: 'var(--vl-arc)', label: `Mastery ${x.level} of ${x.maxLevel}` }),
            h('span.vm-prof__km', null, `${x.km >= 100 ? fmtInt(x.km) : fmtDec1(x.km)} km`))))),
        h('div', null,
          sectionHead('Lifetime'),
          c.panel({ cls: 'vm-prof__stats', accent: 'var(--vl-pulse)' },
            kv('Events finished', fmtInt(st.events)), kv('Wins', fmtInt(st.wins)), kv('Podiums', fmtInt(st.podiums)),
            kv('Distance', `${fmtInt(st.distanceM / 1000)} km`), kv('Time racing', fmtPlayTime(st.playTimeS)),
            kv('Overtakes', fmtInt(st.overtakes)), kv('Longest edge slide', `${fmtDec1(st.bestEdgeChain)} s`),
            kv('Deslots', fmtInt(st.deslots)), kv('Best streak', `${fmtInt(save.streak.best)} day${save.streak.best === 1 ? '' : 's'}`),
            ranked ? kv('Ladder', ranked.placement.done ? `${tierName(ranked.tier)} · ${fmtInt(ranked.rating)}` : ranked.label) : kv('Ladder', 'Locked'),
            kv('Coins earned', fmtInt(save.wallet.earned))),
          sectionHead('Save data'),
          c.panel({ cls: 'vm-prof__save', accent: 'var(--vl-text-2)' },
            h('p.vl-body-s.vl-t2', null, 'Progress lives on this device only. Export it as text to move it to another device or to keep a copy.'),
            // FIX(review-app) R2-APP-08: an iOS Safari tab (not the Home Screen app) loses site data after 7 days away
            typeof ctx.app.storageNote === 'function' && ctx.app.storageNote() ? note('info', ctx.app.storageNote(), 'warn') : null,
            h('div.vm-prof__btns', null,
              c.button({ label: 'Export save', kind: 'secondary', icon: 'share', wide: true, onClick: exportSave }),
              c.button({ label: 'Import save', kind: 'secondary', icon: 'plus', wide: true, onClick: () => ctx.openSheet('importSave') }),
              c.button({ label: 'Reset progress', kind: 'danger', icon: 'retry', wide: true, disabled: !canReset, onClick: reset })),
            canReset ? note('info', 'Reset asks twice and keeps a backup. Settings are never touched.')
              : note('info', 'Reset is not available in this build.')))));
    }
    render();
    return { el: shell.root, refresh: render };
  }, { backdrop: null });

}
