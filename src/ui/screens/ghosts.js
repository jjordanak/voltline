// Voltline UI — ghost challenge links (03 §5.6–5.8): receiving a link (URL fragment or pasted), the challenge
// card, the Ghosts list (received challenges and your own best laps), sharing a lap, "send it back" after a win,
// and the blocks the results screen shows after a ghost race or a Time Attack session.
//
// Seams (docs/status/ui-garage.md):
//   boot      ui.modes.receiveLink(location.href, { fromLocation: true })   handles #g= / ?g= and #d= links
//   race      ui.startEvent({ kind: 'ghost', id, payload, tune })           a Time Attack session against the link;
//             tune = { gear, magnet }: the sender's tuning, with the sliders the receiver has unlocked possibly moved
//   results   payload.kind 'ghost' with payload.ghost = { id, payload, replyPayload?, lapPayload? }: the link raced,
//             the winner's reply link (03 §5.8, built by the session with `replyInfo`) and / or the player's own
//             best lap of the session as a fresh challenge. Won / lost and the margin come from the RaceResult.
//   storage   `voltline.ghost.*` through modeKit's ghostStore (`app.storage` or localStorage)

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { fmtInt } from '../components/format.js';
import { featureLockText } from '../components/labels.js';
import { LAYOUT_LIST } from '../../core/index.js';
import { decode, encode, validate, linkUrl, extractPayload, paceGhostFace } from '../../core/ghost/index.js';
import { shareWithUi, copyText, readClipboard } from '../share.js';
import { setDailyLink } from './daily.js';
import { pageShell, lockedBody, sectionHead, note, compiledTrackMap, fmtLapMs, siteUrl, explain, confirmToast, dayLabel, fill } from './modeKit.js';

export { decode, paceGhostFace };

/**
 * Layout id of a decoded ghost ('lamp_loop'), or null for a generated or Daily track.
 * @param {Object} ghost decoded ghost
 * @returns {string|null}
 */
export function layoutIdOf(ghost) {
  if (!ghost || ghost.flags.generated || ghost.flags.daily) return null;
  const def = LAYOUT_LIST[ghost.layout - 1];
  return def ? def.id : null;
}
/** Alias used by the Time Attack sheet. */
export const LAYOUT_ID_OF = layoutIdOf;

/** Plain words for every way a link can be refused (03 §5.5), longer than the codec's one-liners. */
export const LINK_REASONS = Object.freeze({
  bad_link: 'That is not a Voltline challenge. Copy the whole link, or the code from "Copy code".',
  newer_version: 'This challenge was made with a newer version of the game. Update the game to open it.',
  corrupt: 'The link was cut off or changed on the way. Ask for it again and copy all of it.',
  track_mismatch: 'This challenge is for a version of the track this game does not have.',
  empty: 'There was nothing to paste. Copy a challenge link first.',
});

/**
 * Everything the list and the card show about a link, in words.
 * @param {Object} M meta namespace
 * @param {Object} d result of `decode` or `validate` (needs `ok` / `ghost` / `id`)
 * @param {{created?:string[], beaten?:string[], myLapMs?:(number|null)}} [o] myLapMs: the lap of the player's own
 *   link that this one answers, if this device still has it
 * @returns {Object|null} { id, name, trackName, slotKey, carId, carName, classId, levelsText, lapMs, lapText, round,
 *   isReply, replyToOwn, own, beaten, daily, dayKey, title, sub } or null when the link cannot be read
 */
export function describeLink(M, d, o = {}) {
  if (!d || !d.ghost) return null;
  const g = d.ghost;
  const created = o.created || [];
  const car = M.carDef(g.carId);
  const layoutId = layoutIdOf(g);
  const slot = layoutId ? M.SLOTS.find((s) => s.trackId === layoutId) : null;
  let trackName = 'A generated circuit';
  if (g.flags.daily) trackName = `Daily circuit of ${dayLabel(g.dayKey, { short: true })}`;
  else if (layoutId) trackName = `${(LAYOUT_LIST[g.layout - 1] || {}).name || layoutId}${g.reverse ? ' · reverse' : ''}`;
  const uniform = g.levels.every((x) => x === g.levels[0]);
  const own = created.includes(d.id);
  const replyToOwn = !!g.replyTo && created.includes(g.replyTo);
  const name = g.name || 'A friend';
  const lapText = fmtLapMs(g.lapMs);
  let title = own ? 'Your own lap' : `${name} challenges you`;
  let sub = `Beat ${lapText} to win`;
  if (!own && replyToOwn) {
    title = o.myLapMs ? `${name} beat your ${fmtLapMs(o.myLapMs)} with ${lapText}` : `${name} beat your lap with ${lapText}`;
    sub = `Round ${g.round + 1}: take it back`;
  }
  return {
    id: d.id, name, trackName, slotKey: slot ? `${slot.slot}${g.reverse ? 'R' : ''}` : null, carId: g.carId, carName: car ? car.name : g.carId,
    classId: car ? car.classId : '?', levelsText: uniform ? `every part at level ${g.levels[0]}` : `parts at levels ${g.levels.join(' · ')}`,
    lapMs: g.lapMs, lapText, round: g.round, isReply: !!g.replyTo, replyToOwn, own, beaten: (o.beaten || []).includes(d.id),
    daily: !!g.flags.daily, dayKey: g.dayKey, title, sub,
  };
}

/** The name a new save starts with (src/meta/save.js); a challenge from it reads "PLAYER CHALLENGES YOU". */
export const DEFAULT_DRIVER_NAME = 'Player';

/**
 * The same lap with the sender's name replaced (R1-UI-16): the name is written into the payload when the lap is
 * recorded, so a lap set before the player named themselves still carries the old name. The lap, car, track and
 * tuning are untouched; the link id changes with the bytes.
 * @param {string} payload
 * @param {string} name the profile name (the codec keeps at most GHOST_NAME_MAX bytes of it)
 * @returns {string} the renamed payload, or the original when it cannot be read or already has that name
 */
export function renamedPayload(payload, name) {
  const d = decode(payload);
  const want = String(name || '').trim();
  if (!d.ok || !want || (d.ghost.name || '') === want) return payload;
  const out = encode({ ...d.ghost, name: want });
  if (!out.ok) return payload;
  const back = decode(out.payload);
  return back.ok && back.ghost.lapMs === d.ghost.lapMs ? out.payload : payload;
}

const idMemo = new Map();      // `${name}\n${payload}` -> [stored id, renamed id] (decode / encode are not free)

/**
 * The link ids a stored lap is known by (R2-UI-09): its own, and the id it gets once the profile name is put in it.
 * A lap recorded before the player named themselves was shared under the second id, while the stored copy kept the
 * first, so a lookup by either finds the same lap. Ids are byte hashes; the lap itself (track, car, lap time) is the
 * same in both.
 * @param {string} payload a stored lap
 * @param {string} name the profile name
 * @returns {string[]} one or two ids ([] when the payload cannot be read)
 */
export function lapIds(payload, name) {
  const key = `${name || ''}\n${payload || ''}`;
  const hit = idMemo.get(key);
  if (hit) return hit;
  const d = payload ? decode(payload) : null;
  let out = [];
  if (d && d.ok) {
    out = [d.id];
    const r = renamedPayload(payload, name);
    if (r !== payload) { const dr = decode(r); if (dr.ok && dr.id !== d.id) out.push(dr.id); }
  }
  if (idMemo.size >= 96) idMemo.delete(idMemo.keys().next().value);
  idMemo.set(key, out);
  return out;
}

/**
 * Get a stored lap ready to send (R2-UI-01, R2-UI-09), the one path every share and "Copy code" goes through:
 * the profile name is put in the payload, the renamed payload replaces the stored copy it came from (personal best
 * or today's Daily lap, so the stored lap and the shared link keep one id), and the link id is recorded in the
 * save as made on this device (03 §5, SPEC §2: a link made here never pays here; it also counts towards the
 * "links shared" stat and its award). Recording comes first, so a cancelled share sheet still counts as made here.
 * @param {{M:Object, store:Object|null, save:Object, today:string}} env meta, ghost store (modeKit `ghostStore`),
 *   the current save and day key
 * @param {string} payloadIn the lap as stored or as handed over by the results screen
 * @param {string} name the profile name
 * @returns {{ok:boolean, payload?:string, id?:string, ghost?:Object, save?:Object}} save: the save to write (the
 *   same object when the link was already recorded)
 */
export function prepareShare(env, payloadIn, name) {
  const payload = renamedPayload(payloadIn, name);
  const d = decode(payload);
  if (!d.ok) return { ok: false };
  if (payload !== payloadIn && env.store) {
    try {
      if (typeof env.store.daily === 'function' && env.store.daily() === payloadIn) env.store.dailyPut(payload);
      if (typeof env.store.pbs === 'function') {
        for (const x of env.store.pbs()) if (x.payload === payloadIn) env.store.pbPut(x.slotKey, x.classId, payload);
      }
    } catch (e) { /* storage blocked: lapIds still matches the old copy */ }
  }
  const M = env.M;
  const noted = M.noteGhostLinkCreated(env.save, d.id);
  const save = noted === env.save ? env.save : M.settleAchievements(noted, { today: env.today }).save;
  return { ok: true, payload, id: d.id, ghost: d.ghost, save };
}

/**
 * The headline and the line under it after a ghost race (03 §5.7). Lap times are tick-quantised, so the player can
 * match the ghost to the millisecond: that is a dead heat, and the ghost keeps it (ghostOutcome needs a faster lap;
 * R2-UI-12, with R2-APP-06's banner rule).
 * @param {{ghostBeaten?:boolean, bestLap?:number}} r RaceResult of the ghost race
 * @param {{name:string, lapMs:number, lapText:string}|null} info from `describeLink`
 * @returns {{title:string, line:string, tie:boolean}}
 */
export function ghostVerdict(r, info) {
  const who = info ? info.name : 'the ghost';
  const lap = Number(r && r.bestLap) || 0;
  if (!(lap > 0)) return { title: 'No timed lap', line: 'Finish a timed lap to set a time against the ghost.', tie: false };
  const won = r.ghostBeaten === true;
  if (!info) return { title: won ? `You beat ${who}` : `${who} keeps it`, line: `Your best lap: ${fmtLapMs(lap * 1000)}`, tie: false };
  const mine = Math.round(lap * 1000);
  const gapMs = Math.abs(mine - info.lapMs);
  if (!won && gapMs === 0) return { title: `Dead heat — ${who} keeps it`, line: `${fmtLapMs(mine)} against ${info.lapText}: level to the millisecond. A win needs a faster lap.`, tie: true };
  return { title: won ? `You beat ${who}` : `${who} keeps it`, line: `${fmtLapMs(mine)} against ${info.lapText}: ${won ? 'faster' : 'slower'} by ${(gapMs / 1000).toFixed(3)}\u00A0s`, tie: false };
}

/**
 * The share text of a lap (03 §5.8): "Beat my lap! <track name> · <car> · <m:ss.mmm>".
 * @param {{trackName:string, carName:string, lapText:string}} info from `describeLink`
 * @returns {string}
 */
export function lapShareText(info) {
  return `Beat my lap! ${info.trackName} · ${info.carName} · ${info.lapText}`;
}

/**
 * Register the 'ghosts' screen, the 'ghostCard' sheet, the results panels and the link entry points on `ui.modes`.
 * @param {Object} ui
 * @returns {void}
 */
export function registerGhosts(ui) {
  const M = ui.meta;
  const store = () => ui.modes.ghosts;
  const ctxOf = (save) => ({ created: save.ghostLinks.created, dailyTrack: M.dailyTrack });

  // the lap of the player's own link that a reply answers: a stored lap known by that id, under either name (R2-UI-09)
  function myLapFor(save, replyTo) {
    if (!replyTo || !save.ghostLinks.created.includes(replyTo)) return null;
    const name = save.profile.name;
    const all = [...store().pbs().map((x) => x.payload), store().daily()].filter(Boolean);
    for (const p of all) if (lapIds(p, name).includes(replyTo)) return decode(p).ghost.lapMs;
    return null;
  }

  function infoOf(save, d) {
    return describeLink(M, d, { created: save.ghostLinks.created, beaten: save.ghostLinks.beaten, myLapMs: d && d.ghost ? myLapFor(save, d.ghost.replyTo) : null });
  }

  /**
   * The first time a player with the default name shares a lap, ask for a driver name (prefilled, skippable; the
   * profile's rename rules); the caller puts the profile name into the payload (R1-UI-16).
   * @returns {Promise<string>} the profile name after the question
   */
  async function askName() {
    if (!ui.settings().nameAsked && ui.save().profile.name === DEFAULT_DRIVER_NAME) {
      ui.setSettings({ nameAsked: true });
      await ui.openSheet('driverName', {});
    }
    return ui.save().profile.name;
  }

  /**
   * The one way a lap leaves this device (R2-UI-01): ask for a name the first time, rename, keep the stored copy in
   * step and record the link as made here, before any share sheet opens.
   * @param {string} payloadIn
   * @returns {Promise<{payload:string, id:string, ghost:Object}|null>} null when the lap cannot be read
   */
  async function sendable(payloadIn) {
    const name = await askName();
    const out = prepareShare({ M, store: store(), save: ui.save(), today: ui.today() }, payloadIn, name);
    if (!out.ok) return null;
    ui.update(() => out.save);
    ui.flushSavedToasts();
    return { payload: out.payload, id: out.id, ghost: out.ghost };
  }
  ui.modes.prepareShare = sendable;

  /** Share a lap payload as a challenge link and remember that this device made it. */
  async function shareLap(payloadIn, o = {}) {
    const out = await sendable(payloadIn);
    if (!out) { explain(ui, 'Nothing to share', 'This lap could not be read.'); return null; }
    const info = infoOf(ui.save(), decode(out.payload));
    const text = o.reply ? `Got you! ${info.trackName} · ${info.carName} · ${info.lapText}. Round ${info.round + 1}:` : lapShareText(info);
    return shareWithUi(ui, { title: 'Voltline challenge', text, url: linkUrl(siteUrl(ui.app), out.payload) }, { copied: 'Challenge link copied', what: 'Challenge link' });
  }

  async function copyCode(payloadIn) {
    const out = await sendable(payloadIn);
    const payload = out ? out.payload : payloadIn;
    if (await copyText(payload)) confirmToast(ui, 'Code copied', 'Paste it under Ghosts → Paste challenge on the other device');
    else ui.openSheet('shareManual', { title: 'Challenge code', text: payload });
  }

  /**
   * Take in a link or a pasted code: validate, store, and show the challenge card (or say why not).
   * @param {string} text a full URL, a fragment, or a bare payload
   * @param {{fromLocation?:boolean, quiet?:boolean}} [o] fromLocation: the text is the page URL (the fragment is
   *   removed from the address bar once read); quiet: do not open the card
   * @returns {{handled:boolean, kind?:'ghost'|'daily', ok?:boolean, id?:string, reason?:string, deferred?:boolean}}
   */
  function receiveLink(text, o = {}) {
    const raw = String(text === undefined || text === null ? '' : text).trim();
    const strip = () => {
      if (!o.fromLocation || typeof history === 'undefined' || typeof location === 'undefined') return;
      try {
        const q = new URLSearchParams(location.search);
        q.delete('g');
        const qs = q.toString();
        history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
      } catch (e) { /* not allowed in this context */ }
    };
    const daily = /[#?&]d=/.test(raw) ? M.parseDailyLink(raw) : null;
    if (daily) {
      strip();
      setDailyLink(daily);
      const save = ui.save();
      if (!o.quiet && save.tutorial.done && M.isUnlocked(save, 'dailyChallenge')) { if (!ui.current()) ui.showHome(); ui.go('daily'); }
      return { handled: true, kind: 'daily', ok: true };
    }
    if (o.fromLocation && !/[#?&]g=/.test(raw)) return { handled: false };
    if (!raw) { explain(ui, 'Nothing pasted', LINK_REASONS.empty); return { handled: true, kind: 'ghost', ok: false, reason: 'empty' }; }
    const save = ui.save();
    const v = validate(extractPayload(raw), ctxOf(save));
    strip();
    if (!v.playable) {
      explain(ui, 'Challenge not opened', LINK_REASONS[v.reason] || v.message || LINK_REASONS.bad_link);
      return { handled: true, kind: 'ghost', ok: false, reason: v.reason || 'bad_link' };
    }
    if (!store().rxPut(v.id, v.payload)) explain(ui, 'Not saved', 'The device has no room to keep this challenge. You can still race it now.');
    ui.sound('ghost.received');
    if (!save.tutorial.done) {
      ui.setSettings({ pendingLink: v.id });
      confirmToast(ui, 'Challenge saved', 'Finish the first drive, then it opens', { icon: 'ghost', accent: 'var(--vl-arc)' });
      return { handled: true, kind: 'ghost', ok: true, id: v.id, deferred: true };
    }
    if (!o.quiet) { if (!ui.current()) ui.showHome(); ui.openSheet('ghostCard', { id: v.id, payload: v.payload }); }
    return { handled: true, kind: 'ghost', ok: true, id: v.id };
  }

  ui.modes.receiveLink = receiveLink;
  ui.modes.shareLap = shareLap;

  /**
   * A challenge that arrived before the shakedown and still waits (R1-UI-15): the shakedown results offer it first.
   * @returns {{id:string, payload:string, name:string}|null}
   */
  ui.modes.pendingChallenge = () => {
    const id = ui.settings().pendingLink;
    if (!id) return null;
    const payload = store().rxGet(id);
    const d = payload ? decode(payload) : null;
    if (!d || !d.ok) return null;
    return { id, payload, name: d.ghost.name || '' };
  };
  /** Open the waiting challenge on top of the hub. @returns {boolean} false when there is none */
  ui.modes.openPendingChallenge = () => {
    const p = ui.modes.pendingChallenge();
    ui.setSettings({ pendingLink: null });
    if (!p) return false;
    ui.showHome();
    ui.openSheet('ghostCard', { id: p.id, payload: p.payload });
    return true;
  };

  // ---- the driver name, asked the first time a lap is shared (R1-UI-16) ----
  ui.registerScreen('driverName', (ctx) => {
    const { c } = ctx;
    const save = ctx.save();
    const field = c.textInput({ label: 'Driver name (max 12)', value: save.profile.name, placeholder: DEFAULT_DRIVER_NAME, maxLength: 12 });
    field.input.setAttribute('data-autofocus', '');
    field.input.addEventListener('focus', () => field.input.select(), { once: true });
    const done = () => {
      const v = field.input.value.trim();
      if (v && v !== ctx.save().profile.name) {
        const out = M.setProfileName(ctx.save(), v);
        if (out.ok) ctx.update(() => out.save);
      }
      ctx.closeSheet(ctx.save().profile.name);
    };
    field.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
    return {
      el: h('div.vl-dialog', null,
        h('h2.vl-display.vl-d-m.vl-slant', null, 'Your driver name'),
        h('p.vl-body-m.vl-t2', null, 'Your friend sees it on the challenge: "<name> challenges you". You can change it later in Profile.'),
        field,
        h('div.vl-dialog__actions', null,
          c.button({ label: 'Skip', kind: 'secondary', onClick: () => ctx.closeSheet(null) }),
          c.button({ label: 'Save', kind: 'primary', onClick: done }))),
    };
  }, { sheet: true });
  // a challenge that arrived before the shakedown opens on the first visit to the hub afterwards
  ui.on('screen', (e) => {
    if (e.name !== 'home') return;
    const id = ui.settings().pendingLink;
    if (!id || !ui.save().tutorial.done) return;
    ui.setSettings({ pendingLink: null });
    const payload = store().rxGet(id);
    if (payload) setTimeout(() => ui.openSheet('ghostCard', { id, payload }), 350);
  });

  // ---- the challenge card (03 §5.7) ----
  ui.registerScreen('ghostCard', (ctx, params) => {
    const { c } = ctx;
    const root = h('div.vl-ecard.vm-gcard');
    const payload = params.payload || store().rxGet(params.id) || '';
    const save = ctx.save();
    const v = validate(payload, ctxOf(save));
    const info = infoOf(save, v);
    const close = c.iconButton({ icon: 'close', label: 'Close', onClick: () => ctx.closeSheet() });
    if (!info) {
      root.append(h('div.vl-ecard__head', null, h('div.vl-ecard__cap', null, h('span.vl-caption', null, 'Challenge'), close)),
        c.emptyState({ icon: 'ghost', title: 'Challenge not found', text: LINK_REASONS[v.reason] || 'It is no longer stored on this device.' }),
        h('div.vl-ecard__foot', null, c.button({ label: 'Close', kind: 'secondary', wide: true, onClick: () => ctx.closeSheet() })));
      return { el: root };
    }
    const em = M.economyMultiplier(save);
    const coins = M.emCoins(M.GHOST_LINK_BASE, em);
    const paidToday = save.ghostLinks.paidDay === ctx.today() ? save.ghostLinks.paidCount : 0;
    let pay;
    const lockText = String(featureLockText('ghostLinks', M));
    const lockWords = lockText.charAt(0).toLowerCase() + lockText.slice(1);
    // a challenge can always be raced (03 §5.7); its result only counts once ghost challenges are unlocked (02 §1.7)
    if (!M.isUnlocked(save, 'ghostLinks')) pay = note('lock', `You can race it now, for the time only. Wins start to pay coins once ghost challenges are unlocked: ${lockWords}.`, 'warn');
    else if (info.own) pay = note('info', 'This is your own lap, so beating it pays nothing. Send the link to a friend instead.');
    // FIX(review-meta) R1-META-03: a link beaten but never paid (day cap) still pays on a later win
    else if (info.beaten && (save.ghostLinks.paid || save.ghostLinks.beaten).includes(info.id)) pay = note('check', 'You have already beaten this lap. Racing it again is for the time only.', 'good');
    else if (!v.verified) pay = note('info', 'Unverified: the lap was driven on another version of the game. You can race it, but a win pays no coins.', 'warn');
    else if (paidToday >= M.GHOST_LINKS_PER_DAY) pay = note('info', `Today's ${M.GHOST_LINKS_PER_DAY} paid challenge wins are used. A win here still counts, without coins.`);
    else pay = note('coin', `Beat it for ${fmtInt(coins)} coins. A challenge pays once; ${M.GHOST_LINKS_PER_DAY - paidToday} paid win${M.GHOST_LINKS_PER_DAY - paidToday === 1 ? '' : 's'} left today.`, 'good');
    const canTune = M.isUnlocked(save, 'tuning.gear');
    // tuning starts as the sender's; the receiver may move the sliders they have unlocked (03 §5.7, 02 §5.3)
    const tune = { gear: v.ghost.tune.gear, magnet: v.ghost.tune.magnet };
    const stepWord = (n) => (n > 0 ? `+${n}` : (n < 0 ? `−${Math.abs(n)}` : '0'));
    const tuneBox = h('div.vm-gcard__tune', { role: 'group', 'aria-label': 'Tuning for this race' });
    const drawTune = () => fill(tuneBox,
      h('span.vl-caption', null, 'Tuning · starts as the sender\'s'),
      ...[['gear', 'Gear ratio', 'tuning.gear', 1], ['magnet', 'Magnet strength', 'tuning.magnet', 3]].map(([key, label, feature, rival]) => {
        const open = M.isUnlocked(save, feature);
        const theirs = v.ghost.tune[key];
        const move = (d) => {
          const next = Math.max(M.TUNE_MIN, Math.min(M.TUNE_MAX, tune[key] + d));
          if (next === tune[key]) return;
          tune[key] = next;
          ctx.sound('slider');
          drawTune();
        };
        return h('div.vm-gcard__trow', null,
          h('span.vm-gcard__tname', null, h('b', null, label),
            h('span', null, open ? (tune[key] === theirs ? 'As the sender set it' : `The sender used ${stepWord(theirs)}`) : `Locked: beat ${M.RIVALS[rival - 1].name} to change it`)),
          open ? c.iconButton({ icon: 'minus', label: `${label}: one step down`, onClick: () => move(-1) }) : null,
          h('b.vm-gcard__tval', { 'aria-label': `${label} ${stepWord(tune[key])}` }, stepWord(tune[key])),
          open ? c.iconButton({ icon: 'plus', label: `${label}: one step up`, onClick: () => move(1) }) : null);
      }));
    drawTune();
    const g = v.ghost;
    root.style.setProperty('--accent', 'var(--vl-arc)');
    root.append(
      h('div.vl-ecard__head', null,
        h('div.vl-ecard__cap', null, h('span.vl-caption', null, info.round >= 2 ? `Rally ×${info.round + 1}` : (info.isReply ? `Round ${info.round + 1}` : 'Ghost challenge')), close),
        h('h2.vm-gcard__title.vl-display.vl-d-m', null, h('span.vl-slant', null, info.title)),
        h('div.vl-ecard__meta', null,
          h('div.vl-ecard__facts', null,
            h('div.vl-chips', null, c.modeChip('TA'), c.classBadge(info.classId),
              info.own ? c.chip('Your own lap', { icon: 'user' }) : null,
              !v.verified ? c.chip('Unverified', { icon: 'info', cls: 'vm-chip--warn' }) : null,
              info.beaten ? c.chip('Beaten', { icon: 'check', accent: 'var(--vl-green)' }) : null),
            h('p.vl-ecard__track', null, h('b', null, info.trackName), h('span', null, v.playable ? `${v.track.lanes} lanes · out-lap + 3 timed laps` : ''))),
          v.playable ? compiledTrackMap(v.track, { cls: 'vl-ecard__map', label: `Circuit: ${info.trackName}` }) : null)),
      h('div.vl-ecard__body.vl-scroll', null,
        h('div.vm-gcard__time', null, h('span.vl-caption', null, 'Time to beat'), h('b.vl-display', null, info.lapText),
          h('span.vl-body-s.vl-t2', null, `Set on ${dayLabel(g.dayKey, { short: true })}`)),
        h('div.vm-gcard__car', null, h('span.vm-daily__caricon', null, icon('car')),
          h('span.vm-daily__cartext', null, h('b', null, `${info.carName} · matched loaner`),
            h('span', null, `You drive the same car as the ghost: ${info.levelsText}. Your garage does not count.`))),
        canTune ? tuneBox : note('sliders', 'Tuning stays as the sender set it. Your own tuning sliders are still locked.'),
        v.playable ? pay : note('info', LINK_REASONS[v.reason] || v.message || '', 'bad')),
      h('div.vl-ecard__foot.vm-gcard__foot', null,
        v.playable ? c.button({ label: 'Race', kind: 'primary', icon: 'play', wide: true, attrs: { 'data-autofocus': '' }, sub: info.lapText,
          onClick: () => { store().rxTouch(v.id); ctx.startEvent({ kind: 'ghost', id: v.id, payload: v.payload, tune: { ...tune } }); } }) : null,
        h('div.vm-actions', null,
          c.button({ label: 'Later', kind: 'secondary', onClick: () => ctx.closeSheet() }),
          c.button({ label: 'Remove', kind: 'ghost', icon: 'close', onClick: async () => {
            const ok = await ctx.confirm({ title: 'Remove this challenge?', text: 'It leaves the Ghosts list. The link itself still works if you open it again.', ok: 'Remove', cancel: 'Keep' });
            if (ok) { store().rxRemove(v.id || params.id); ctx.closeSheet(); ctx.refresh(); }
          } }))));
    return { el: root };
  }, { sheet: true });

  // ---- the Ghosts list ----
  ui.registerScreen('ghosts', (ctx) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Ghosts', cls: 'vm-ghosts' });
    const field = c.textInput({ label: 'Or paste it here', placeholder: 'Link or code', onInput: () => { openBtn.disabled = !field.input.value.trim(); } });
    const openBtn = c.button({ label: 'Open', kind: 'secondary', disabled: true, onClick: () => { const r = receiveLink(field.input.value); if (r.ok) { field.input.value = ''; openBtn.disabled = true; render(); } } });
    const pasteBtn = c.button({ label: 'Paste challenge', kind: 'primary', icon: 'ghost', wide: true, onClick: async () => {
      const t = await readClipboard();
      if (t === null) { explain(ctx, 'Clipboard not available', 'The browser did not allow reading the clipboard. Paste into the box below instead.'); field.input.focus(); return; }
      const r = receiveLink(t);
      if (r.ok) render();
    } });
    const pasteBox = c.panel({ cls: 'vm-paste', accent: 'var(--vl-arc)' },
      h('p.vl-body-s.vl-t2', null, 'A challenge is one lap inside a link. Nothing is uploaded: open a friend\'s link, or copy it and paste it here.'),
      pasteBtn, h('div.vm-paste__row', null, field, openBtn));
    const lists = h('div.vm-ghosts__lists');

    function render() {
      const save = ctx.save();
      fill(shell.right, c.walletChip({ coins: save.wallet.coins }));
      if (!M.isUnlocked(save, 'ghostLinks')) {
        fill(shell.wrap, lockedBody(ctx, 'ghostLinks', 'Send a lap to a friend as a link, and race the laps they send back.'));
        return;
      }
      const rx = store().rx().map((x) => ({ ...x, v: validate(x.payload, ctxOf(save)) })).map((x) => ({ ...x, info: infoOf(save, x.v) }));
      const mine = store().pbs().map((x) => ({ ...x, d: decode(x.payload) })).filter((x) => x.d.ok).map((x) => ({ ...x, info: infoOf(save, x.d) }));
      const dailyP = store().daily();
      const dailyD = dailyP ? decode(dailyP) : null;
      if (dailyD && dailyD.ok) mine.unshift({ payload: dailyP, d: dailyD, info: infoOf(save, dailyD), daily: true });
      const paidToday = save.ghostLinks.paidDay === ctx.today() ? save.ghostLinks.paidCount : 0;

      // the lap time is never cut: the name gives way first
      const rxRows = rx.map((x) => {
        if (!x.info) {
          return h('div.vm-grow.is-off', null, h('span.vm-grow__icon', null, icon('info')),
            h('span.vm-grow__main', null, h('span.vm-grow__name', null, 'Unreadable challenge'), h('span.vm-grow__sub', null, LINK_REASONS[x.v.reason] || '')));
        }
        const i = x.info;
        const state = !x.v.playable ? c.chip('Cannot be raced', { icon: 'info', cls: 'vm-chip--warn' })
          : (i.beaten ? c.chip('Beaten', { icon: 'check', accent: 'var(--vl-green)' }) : (i.own ? c.chip('Yours', { icon: 'user' }) : (i.replyToOwn ? c.chip(`Round ${i.round + 1}`, { icon: 'retry', accent: 'var(--vl-pulse)' }) : c.newTag())));
        const b = h('button', { type: 'button', class: 'vm-grow', style: { '--accent': i.beaten ? 'var(--vl-green)' : 'var(--vl-arc)' }, dataset: { id: x.id },
          'aria-label': `${i.title}. ${i.trackName}, ${i.carName}, ${i.lapText}` },
        h('span.vm-grow__icon', null, icon('ghost')),
        h('span.vm-grow__main', null, h('span.vm-grow__name', null, i.replyToOwn && !i.own ? `${i.name} answered` : i.name),
          h('span.vm-grow__sub', null, `${i.trackName} · ${i.carName}`)),
        h('span.vm-grow__right', null, h('span.vm-grow__time', null, i.lapText), state),
        icon('chevron', { cls: 'vm-grow__chev' }));
        b.addEventListener('click', () => ctx.openSheet('ghostCard', { id: x.id, payload: x.payload }));
        return b;
      });
      const myRows = mine.map((x) => {
        const i = x.info;
        return h('div.vm-mylap', null,
          h('span.vm-mylap__icon', null, icon(x.daily ? 'calendar' : 'stopwatch')),
          // the lap time keeps its own column; the track name takes the ellipsis (R1-UI-18)
          h('span.vm-mylap__main', null, h('span.vm-mylap__title', null, h('span.vm-mylap__track', null, i.trackName), h('b.vm-mylap__time', null, i.lapText)),
            h('span.vm-mylap__sub', null, `${i.carName} · class ${i.classId}${lapIds(x.payload, save.profile.name).some((id) => save.ghostLinks.created.includes(id)) ? ' · shared' : ''}`)),
          c.iconButton({ icon: 'share', label: `Share your ${i.trackName} lap as a challenge`, onClick: () => shareLap(x.payload) }),
          c.button({ label: 'Code', kind: 'ghost', cls: 'vm-mylap__code', onClick: () => copyCode(x.payload), attrs: { 'aria-label': `Copy the code of your ${i.trackName} lap` } }));
      });
      fill(lists,
        h('section', null,
          sectionHead('Received', rx.length ? `${rx.length} kept (the last 10 used)` : null),
          rx.length ? h('div.vm-list', null, ...rxRows) : c.emptyState({ icon: 'ghost', title: 'No challenges yet', text: 'When a friend sends you a link, open it, or paste it above. It will wait here.' }),
          note('coin', `Beating a friend's lap pays coins once per challenge, up to ${M.GHOST_LINKS_PER_DAY} a day (${paidToday} used today). Your own laps never pay.`)),
        h('section', null,
          sectionHead('Your laps', `${fmtInt(save.stats.ghostLinksCreated)} shared · ${fmtInt(save.stats.ghostLinksBeaten)} beaten`),
          mine.length ? h('div.vm-list', null, ...myRows) : c.emptyState({ icon: 'stopwatch', title: 'No laps to send yet', text: 'Set a personal best in Time Attack. Every best lap is stored as a ghost you can share.' }),
          mine.length ? note('info', 'Share sends a link that opens the game on the lap. Code copies just the lap, for pasting into an installed copy of the game.') : null));
      if (!shell.wrap.firstChild || !shell.wrap.contains(pasteBox)) fill(shell.wrap, h('div.vm-cols', null, h('div', null, pasteBox), lists));
    }
    render();
    return { el: shell.root, refresh: render };
  }, { backdrop: null });

  // ---- after a ghost race: WON → send it back, LOST → share my lap (03 §5.7) ----
  ui.registerResultsPanel('ghost', (payload, ctx) => {
    if (payload.kind !== 'ghost') return null;
    const { c } = ctx;
    const r = payload.result || {};
    const gx = payload.ghost || {};
    const id = gx.id || String(r.context || '').replace(/^ghost:/, '');
    const raced = gx.payload || store().rxGet(id);
    const d = raced ? decode(raced) : null;
    const info = d && d.ok ? infoOf(ctx.save(), d) : null;
    const won = r.ghostBeaten === true;
    const verdict = ghostVerdict(r, info);
    const refused = !!(payload.commit && payload.commit.ok === false);
    const again = raced ? c.button({ label: 'Race again', kind: 'secondary', icon: 'retry', onClick: () => ctx.startEvent({ kind: 'ghost', id, payload: raced }) }) : null;
    const coins = payload.commit && payload.commit.breakdown ? payload.commit.breakdown.ghostCoins : 0;
    return c.panel({ cls: `vm-respanel vm-respanel--ghost ${won ? 'is-won' : 'is-lost'}`, accent: won ? 'var(--vl-green)' : 'var(--vl-pulse)' },
      h('div.vm-respanel__head', null, h('span.vm-respanel__icon', null, icon(won ? 'check' : 'ghost')),
        h('div', null, h('span.vl-caption', null, info ? `${info.trackName} · ${info.carName}` : 'Ghost challenge'),
          h('div.vl-display.vl-d-m', null, h('span.vl-slant', null, verdict.title)),
          h('span.vl-body-s.vl-t2', null, verdict.line))),
      won && info && info.own ? note('info', 'It was your own lap, so no coins this time.') : null,
      // a refused commit (ghost challenges still locked) is explained under Rewards
      won && info && !info.own && !coins && !refused ? note('info', 'No coins for this win: the challenge was already beaten, is unverified, or today\'s paid wins are used.') : null,
      h('div.vm-actions', null,
        won && gx.replyPayload ? c.button({ label: 'Send it back', kind: 'primary', icon: 'share', onClick: () => shareLap(gx.replyPayload, { reply: true }) }) : null,
        !won && gx.lapPayload ? c.button({ label: 'Share my lap', kind: 'secondary', icon: 'share', onClick: () => shareLap(gx.lapPayload) }) : null,
        again));
  }, { order: 20 });

  // ---- after a Time Attack session with a stored best lap: offer it as a challenge (03 §5.8) ----
  ui.registerResultsPanel('ghostShare', (payload, ctx) => {
    const r = payload.result;
    if (!r || payload.kind === 'ghost' || payload.kind === 'daily') return null;
    const m = /^ta:(T\d{1,2}R?):([CBAS])$/.exec(String(r.context || ''));
    let slotKey = m ? m[1] : null;
    let classId = m ? m[2] : null;
    if (!m && payload.event && payload.event.mode === 'TA') { slotKey = payload.event.slotKey; classId = payload.event.classId; }
    if (!slotKey || !M.isUnlocked(ctx.save(), 'ghostLinks')) return null;
    const pb = (payload.ghost && payload.ghost.lapPayload) || store().pb(slotKey, classId);
    const d = pb ? decode(pb) : null;
    if (!d || !d.ok) return null;
    const info = infoOf(ctx.save(), d);
    const { c } = ctx;
    return c.panel({ cls: 'vm-respanel vm-respanel--share', accent: 'var(--vl-arc)' },
      h('div.vm-respanel__head', null, h('span.vm-respanel__icon', null, icon('ghost')),
        h('div', null, h('span.vl-caption', null, 'Your best lap is a ghost'),
          h('div.vl-display.vl-d-s', null, h('span.vl-slant', null, `${info.trackName} · ${info.lapText}`)),
          h('span.vl-body-s.vl-t2', null, 'Send it as a link. A friend races it in the same car and can send theirs back.'))),
      h('div.vm-actions', null,
        c.button({ label: 'Share lap', kind: 'secondary', icon: 'share', onClick: () => shareLap(pb) }),
        c.button({ label: 'Copy code', kind: 'ghost', onClick: () => copyCode(pb) })));
  }, { order: 60 });
}
