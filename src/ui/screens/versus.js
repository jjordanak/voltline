// Voltline UI — local versus, two players on one phone (03 §7.1–7.6): the setup screen (track, laps, class, car
// rule, cars, match level, AI fillers, series, handicaps, auto-balance), the READY screen where each half must be
// held for 0.8 s, and the race / series result drawn once for each player (the far half upside down in portrait).
//
// Seams (docs/status/ui-garage.md):
//   setup   ui.startEvent({ kind: 'versus', setup })              setup = meta.normaliseVersusSetup(save, …)
//   ready   await ui.modes.versusReady({ series, config, resume? }) → true when both halves were held, false on Back
//           (resume: true = the race was paused because the page was hidden, 03 §7.6: "Hold to resume")
//   result  await ui.modes.versusResult({ series, race })         → 'next' | 'rematch' | 'setup' | 'exit'
//           race = { winner: 0|1, positions: [p1, p2], fieldSize, gap (seconds between the two humans), photo? }
//   pause   ui.modes.versusPause(player)                          the divider's pause button (0 | 1); the sheet is this
//           module's: Resume → app.resumeRace(), both players tap Restart → app.restartRace(), End series → app.quitRace()
// Versus pays no coins (02 §6.2.5); the session commits once per finished series with `versusCommit`.

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { trackMap } from '../components/trackMap.js';
import { fmtInt, fmtTime, ordinal } from '../components/format.js';
import { pageShell, lockedBody, sectionHead, note, rivalLabel, VENUE_NAMES, fill } from './modeKit.js';

/** Hold time of the READY screen in milliseconds (03 §7.1). */
export const READY_HOLD_MS = 800;

/**
 * Handicap badges of a player: "Power −10%", "Start +2 s", "Grip assist".
 * @param {{power?:number, delay?:number, gripAssist?:boolean}} hc
 * @returns {string[]}
 */
export function handicapBadges(hc) {
  const out = [];
  if (hc && hc.power) out.push(`Power −${Math.abs(hc.power)}%`);
  if (hc && hc.delay) out.push(`Start +${hc.delay} s`);
  if (hc && hc.gripAssist) out.push('Grip assist');
  return out;
}

/**
 * "Best of 3" / "Single race".
 * @param {number} n 1, 3, 5 or 7
 * @returns {string}
 */
export function seriesLabel(n) {
  return n <= 1 ? 'Single race' : `Best of ${n}`;
}

/**
 * The verdict in one player's half after a race: the series result once a series of more than one race is decided,
 * else the race's own "Won" / "Lost" (a single race is not a series; R2-UI-13).
 * @param {{done:boolean, winner:number, bestOf:number}} series
 * @param {{winner:number}} race
 * @param {number} i player index 0 / 1
 * @returns {string}
 */
export function verdictText(series, race, i) {
  if (series.done && series.bestOf > 1) return series.winner === i ? 'Series won' : 'Series lost';
  return race.winner === i ? 'Won' : 'Lost';
}

/**
 * One line that sums a setup up for the start button.
 * @param {Object} M meta namespace
 * @param {Object} setup normalised setup
 * @returns {string}
 */
export function setupSummary(M, setup) {
  const laps = setup.laps === 'auto' ? M.versusAutoLaps(setup.slotKey, setup.classId, setup.level) : setup.laps;
  return `${seriesLabel(setup.series)} · ${laps} laps${setup.fillers ? ` · ${setup.fillers} AI` : ''}`;
}

function seg(ui, label, options, value, onChange) {
  return ui.c.segmented({ label, value: String(value), options: options.map((o) => ({ id: String(o.id), label: o.label })),
    onChange: (id) => { ui.sound('select'); onChange(options.find((o) => String(o.id) === id).id); } });
}

function half(player, portrait, ...kids) {
  return h('div', { class: ['vm-vs__half', `vm-vs__half--p${player + 1}`, portrait && player === 1 ? 'is-flipped' : ''], dataset: { player: String(player) } },
    h('div.vm-vs__in', null, ...kids));
}

/**
 * Register the 'versus' setup screen, the 'versusReady' and 'versusResult' screens and their `ui.modes` entry points.
 * @param {Object} ui
 * @returns {void}
 */
export function registerVersus(ui) {
  const M = ui.meta;
  const isPortrait = () => (typeof innerWidth === 'undefined' ? true : innerHeight >= innerWidth);
  const names = (series) => {
    const s = series && series.setup ? series.setup : {};
    return [0, 1].map((i) => ({ label: `Player ${i + 1}`, car: M.carDef((s.cars || [])[i]) ? M.carDef(s.cars[i]).name : '', badges: handicapBadges((s.handicap || [])[i]) }));
  };

  // ---- setup (03 §7.2, §7.3) ----
  ui.registerScreen('versus', (ctx) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Versus', cls: 'vm-versus' });
    let setup = null;

    function render() {
      const save = ctx.save();
      if (!M.isUnlocked(save, 'versus')) {
        fill(shell.wrap, lockedBody(ctx, 'versus', 'Two players, one phone, one at each end.'));
        fill(shell.foot);
        return;
      }
      const opt = M.versusOptions(save);
      setup = M.normaliseVersusSetup(save, setup || opt.last);
      const set = (patch) => { setup = M.normaliseVersusSetup(ctx.save(), { ...setup, ...patch }); render(); };
      const ti = Math.max(0, opt.tracks.findIndex((t) => t.slotKey === setup.slotKey));
      const track = opt.tracks[ti];
      const autoLaps = M.versusAutoLaps(setup.slotKey, setup.classId, setup.level);
      const cars = opt.carsByClass[setup.classId] || [];
      const lockedClasses = M.CLASS_IDS.filter((id) => !opt.classes.includes(id));
      const stepTrack = (d) => { ctx.sound('tap'); set({ slotKey: opt.tracks[(ti + d + opt.tracks.length) % opt.tracks.length].slotKey }); };

      const carPick = (i) => {
        const mirror = setup.carRule === 'mirror' && i === 1;
        return h('div.vm-vs__carpick', null,
          h('span.vl-caption', null, `Player ${i + 1}${mirror ? ' · same car as player 1' : ''}`),
          h('div.vl-carpick', { role: 'radiogroup', 'aria-label': `Player ${i + 1} car` }, ...cars.map((id) => {
            const d = M.carDef(id);
            const b = h('button', { type: 'button', role: 'radio', class: 'vl-carpick__opt', 'aria-checked': String(setup.cars[i] === id), disabled: mirror },
              h('span.vl-display.vl-d-s.vl-1l', null, d.name), h('span.vl-caption', null, save.garage.cars[id] ? `PR ${fmtInt(M.ratingFor(id, setup.level))}` : `PR ${fmtInt(M.ratingFor(id, setup.level))} · try it`));
            b.addEventListener('click', () => { const next = setup.cars.slice(); next[i] = id; ctx.sound('select'); set({ cars: next }); });
            return b;
          })));
      };
      const hcap = (i) => {
        const hc = setup.handicap[i];
        const put = (patch) => { const next = setup.handicap.map((x) => ({ ...x })); next[i] = { ...next[i], ...patch }; set({ handicap: next }); };
        return c.panel({ cls: 'vm-vs__hc', accent: i === 0 ? 'var(--vl-arc)' : 'var(--vl-pulse)' },
          h('div.vl-caption.vl-panel__cap', null, `Player ${i + 1} handicap`),
          seg(ctx, 'Power', opt.powerSteps.map((p) => ({ id: p, label: p === 0 ? 'Full' : `−${Math.abs(p)}%` })), hc.power, (v) => put({ power: v })),
          seg(ctx, 'Start delay', opt.delays.map((d) => ({ id: d, label: d === 0 ? 'None' : `${d} s` })), hc.delay, (v) => put({ delay: v })),
          c.toggle({ label: 'Grip assist', sub: 'Twice as long over the limit before a deslot', checked: !!hc.gripAssist, onChange: (on) => put({ gripAssist: on }) }));
      };

      // every group sits on its own panel: loose labels over the 3D backdrop would be hard to read
      const group = (accent, ...kids) => c.panel({ cls: 'vm-vs__group', accent }, ...kids);
      fill(shell.wrap, h('div.vm-cols', null,
        h('div', null,
          sectionHead('Track', `${ti + 1} of ${opt.tracks.length} open`),
          group(`var(--vl-venue-${track.venue})`,
            h('div.vm-vs__track', { style: { '--accent': `var(--vl-venue-${track.venue})` } },
              c.iconButton({ icon: 'back', label: 'Previous track', onClick: () => stepTrack(-1) }),
              h('div.vm-vs__trackmid', null, trackMap(M.slotTrack(track.slotKey), { cls: 'vm-vs__map', label: `Circuit: ${track.name}` }),
                h('span.vl-display.vl-d-s.vl-1l', null, track.name), h('span.vl-caption', null, `${VENUE_NAMES[track.venue] || track.venue} · ${track.lanes} lanes`)),
              c.iconButton({ icon: 'chevron', label: 'Next track', onClick: () => stepTrack(1) })),
            seg(ctx, 'Laps', opt.laps.map((l) => ({ id: l, label: l === 'auto' ? `Auto ${autoLaps}` : String(l) })), setup.laps, (v) => set({ laps: v })),
            seg(ctx, 'Series: single race or best of', opt.series.map((n) => ({ id: n, label: n === 1 ? 'Single' : String(n) })), setup.series, (v) => set({ series: v }))),
          sectionHead('Cars'),
          group('var(--vl-volt)',
            seg(ctx, 'Class', opt.classes.map((id) => ({ id, label: `Class ${id}` })), setup.classId, (v) => set({ classId: v, cars: [] })),
            lockedClasses.length ? note('lock', `Class ${lockedClasses[0]} opens when you beat ${rivalLabel(M, M.CLASSES[lockedClasses[0]].licenceRival)}.`) : null,
            seg(ctx, 'Car rule', [{ id: 'even', label: 'Each picks' }, { id: 'mirror', label: 'Same car' }], setup.carRule, (v) => set({ carRule: v })),
            seg(ctx, 'Parts level, both cars', opt.levels.map((l) => ({ id: l, label: l === 0 ? 'Stock' : `Level ${l}` })), setup.level, (v) => set({ level: v })),
            carPick(0), carPick(1),
            note('info', 'Both players choose from every car of the class, owned or not, at the same parts level and with neutral tuning.'))),
        h('div', null,
          sectionHead('AI cars'),
          group('var(--vl-text-2)',
            seg(ctx, 'Extra AI cars', opt.fillers.map((n) => ({ id: n, label: n === 0 ? 'None' : String(n) })), setup.fillers, (v) => set({ fillers: v })),
            setup.fillers ? seg(ctx, 'AI skill', opt.fillerTiers.map((x) => ({ id: x.id, label: x.label })), setup.fillerTier, (v) => set({ fillerTier: v })) : null,
            track.lanes <= 2 && opt.fillers.includes(4) ? note('info', 'This track has two lanes, so at most two AI cars fit.') : null),
          sectionHead('Handicaps'),
          hcap(0), hcap(1),
          group('var(--vl-text-2)',
            c.toggle({ label: 'Auto-balance', sub: 'After each race the winner loses a power step and the loser gains one. Resets with the series.', checked: !!setup.autoBalance,
              onChange: (on) => set({ autoBalance: on }) }),
            note('info', 'Versus is for bragging rights: it pays no coins and does not touch your stats, except the count of matches played.')))));
      shell.foot.className = 'vm-footslot vm-foot';
      fill(shell.foot,
        c.button({ label: 'Start', kind: 'primary', icon: 'users', sub: setupSummary(M, setup), attrs: { 'data-autofocus': '' },
          onClick: () => ctx.startEvent({ kind: 'versus', setup }) }),
        h('p.vm-foot__note', null, 'Then lay the phone flat between you. Player 2 plays from the far end.'));
    }
    render();
    return { el: shell.root, refresh: render };
  }, { backdrop: null });

  // ---- READY: both halves held for 0.8 s (03 §7.1) ----
  ui.registerScreen('versusReady', (ctx, params) => {
    const info = params.info || {};
    const series = info.series || { score: [0, 0], raceIndex: 0, bestOf: 1, setup: {} };
    const who = names(series);
    const portrait = isPortrait();
    const keys = ctx.app.inputMode && ctx.app.inputMode() === 'keys';
    const state = [{ down: new Set(), since: 0, ready: false }, { down: new Set(), since: 0, ready: false }];
    let done = false;
    let raf = 0;
    const idle = info.resume ? 'Hold to resume' : 'Hold to ready';
    const pads = [0, 1].map((i) => h('button', { type: 'button', class: 'vm-vs__pad', 'aria-label': `${who[i].label}: ${idle.toLowerCase()}` },
      h('i.vm-vs__ring'), h('span.vm-vs__padtext.vl-display', null, idle),
      keys ? h('span.vl-caption', null, i === 0 ? 'or hold W' : 'or hold the Up arrow') : null));
    const halves = [0, 1].map((i) => half(i, portrait,
      h('span.vl-caption', null, who[i].label), h('span.vl-display.vl-d-m', null, h('span.vl-slant', null, who[i].car)),
      who[i].badges.length ? h('div.vl-chips', null, ...who[i].badges.map((b) => ctx.c.chip(b, { icon: 'info', cls: 'vm-chip--warn' }))) : null,
      pads[i]));
    const score = (flip) => h('span', { class: ['vm-vs__score', flip ? 'is-flipped' : ''] }, `${series.score[flip ? 1 : 0]} : ${series.score[flip ? 0 : 1]}`);
    const root = h('div', { class: ['vl-page', 'vm-vs', portrait ? 'vm-vs--portrait' : 'vm-vs--landscape'] },
      halves[1],
      h('div.vm-vs__bar', null, portrait ? score(true) : null,
        h('span.vm-vs__race.vl-caption', null, info.resume ? 'Paused' : (series.bestOf > 1 ? `Race ${series.raceIndex + 1} · ${seriesLabel(series.bestOf)}` : 'Single race')),
        score(false),
        ctx.c.iconButton({ icon: 'close', label: info.resume ? 'End the race' : 'Cancel and go back to the setup', onClick: () => finish(false), cls: 'vm-vs__cancel' })),
      halves[0]);

    function finish(ok) {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      if (ok) { ctx.sound('versus.ready'); ctx.showVeil(''); }
      ctx.back();
      if (params.resolve) params.resolve(ok);
    }
    function tick(now) {
      let all = true;
      for (let i = 0; i < 2; i++) {
        const s = state[i];
        const held = s.down.size > 0;
        if (!held) { s.since = 0; s.ready = false; }
        else if (!s.since) s.since = now;
        const k = held ? Math.min(1, (now - s.since) / READY_HOLD_MS) : 0;
        if (k >= 1 && !s.ready) { s.ready = true; ctx.sound('tick'); }
        pads[i].style.setProperty('--k', k.toFixed(3));
        pads[i].classList.toggle('is-held', held);
        pads[i].classList.toggle('is-ready', s.ready);
        pads[i].querySelector('.vm-vs__padtext').textContent = s.ready ? 'Ready' : (held ? 'Keep holding' : idle);
        if (!s.ready) all = false;
      }
      if (all) { finish(true); return; }
      raf = requestAnimationFrame(tick);
    }
    pads.forEach((pad, i) => {
      pad.addEventListener('pointerdown', (e) => { state[i].down.add(e.pointerId); try { pad.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } e.preventDefault(); });
      const up = (e) => state[i].down.delete(e.pointerId);
      pad.addEventListener('pointerup', up);
      pad.addEventListener('pointercancel', up);
      pad.addEventListener('contextmenu', (e) => e.preventDefault());
    });
    const KEYS = { w: 0, W: 0, ' ': 0, ArrowUp: 1, Enter: 1 };
    function onKey(e) {
      const i = KEYS[e.key];
      if (i === undefined) return;
      e.preventDefault();
      if (e.type === 'keydown') state[i].down.add(`k${e.key}`); else state[i].down.delete(`k${e.key}`);
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return {
      el: root, backdrop: null,
      onEnter: () => { raf = requestAnimationFrame(tick); },
      onBack: () => { if (done) return false; finish(false); return true; },
      destroy: () => { cancelAnimationFrame(raf); window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); if (!done && params.resolve) { done = true; params.resolve(false); } },
    };
  }, { backdrop: null });

  // ---- race result in each half, then the series result (03 §7.1, §7.6) ----
  ui.registerScreen('versusResult', (ctx, params) => {
    const { c } = ctx;
    const info = params.info || {};
    const series = info.series || { score: [0, 0], done: true, winner: 0, bestOf: 1, target: 1, setup: {} };
    const race = info.race || { winner: series.winner || 0, positions: [1, 2], fieldSize: 2, gap: 0 };
    const who = names(series);
    const portrait = isPortrait();
    let done = false;
    const choose = (v) => {
      if (done) return;
      done = true;
      ctx.sound('select');
      if (v === 'next') ctx.showVeil('Next race');
      ctx.back();
      if (params.resolve) params.resolve(v);
      if (v === 'exit') ctx.showHome();
      if (v === 'rematch') ctx.startEvent({ kind: 'versus', setup: series.setup });
    };
    const block = (i) => {
      const won = race.winner === i;
      const pos = race.positions ? race.positions[i] : (won ? 1 : 2);
      return half(i, portrait,
        h('span.vl-caption', null, `${who[i].label} · ${who[i].car}`),
        h('div', { class: ['vm-vs__verdict', 'vl-display', won ? 'is-won' : 'is-lost'] }, h('span.vl-slant', null, verdictText(series, race, i))),
        h('p.vm-vs__detail', null, `${ordinal(pos)}${race.fieldSize > 2 ? ` of ${race.fieldSize}` : ''} · ${won ? 'ahead' : 'behind'} by ${race.gap > 0 ? `${fmtTime(race.gap)} s` : 'a nose'}${race.photo ? ' · photo finish' : ''}`),
        h('div.vm-vs__tally', { 'aria-label': `Series score ${series.score[i]} to ${series.score[1 - i]}` },
          h('b.vl-display', null, String(series.score[i])), h('span', null, ':'), h('b.vl-display', null, String(series.score[1 - i])),
          h('span.vl-caption', null, series.bestOf > 1 ? `first to ${series.target}` : 'single race')),
        series.done
          ? (i === 0 ? h('div.vm-vs__btns', null,
            c.button({ label: 'Rematch', kind: 'primary', icon: 'retry', wide: true, onClick: () => choose('rematch'), attrs: { 'data-autofocus': '' } }),
            h('div.vm-actions', null,
              c.button({ label: 'Change setup', kind: 'secondary', onClick: () => choose('setup') }),
              c.button({ label: 'Exit', kind: 'secondary', onClick: () => choose('exit') })))
            : h('p.vm-vs__wait', null, 'Player 1 has the buttons: rematch, new setup, or done.'))
          : c.button({ label: 'Next race', kind: i === 0 ? 'primary' : 'secondary', iconAfter: 'chevron', wide: true, onClick: () => choose('next'),
            sub: 'Lanes swap' }));
    };
    const root = h('div', { class: ['vl-page', 'vm-vs', 'vm-vs--result', portrait ? 'vm-vs--portrait' : 'vm-vs--landscape'] },
      block(1),
      h('div.vm-vs__bar', null, h('span.vm-vs__race.vl-caption', null, series.done ? `${seriesLabel(series.bestOf)} finished` : `Race ${series.raceIndex} of up to ${series.bestOf} done`),
        series.done ? null : c.iconButton({ icon: 'close', label: 'End the series', cls: 'vm-vs__cancel', onClick: async () => {
          const ok = await ctx.confirm({ title: 'End the series here?', text: 'An unfinished series is not counted.', ok: 'End series', cancel: 'Keep playing', danger: true });
          if (ok) choose('exit');
        } })),
      block(0));
    return { el: root, backdrop: null, onBack: () => { if (done) return false; if (series.done) choose('setup'); return true; },
      destroy: () => { if (!done && params.resolve) { done = true; params.resolve('exit'); } } };
  }, { backdrop: null });

  // ---- pause (03 §7.6): Resume, Restart race (both players confirm), End series; upright for whoever paused ----
  ui.modes.versusPause = (player) => { ui.modes.pausedBy = player === 1 ? 1 : 0; ui.pause(); };
  ui.modes.pauseVariants.versus = (ctx) => {
    const { c, app } = ctx;
    const by = ui.modes.pausedBy === 1 ? 1 : 0;
    ui.modes.pausedBy = 0;
    const want = [false, false];
    let busy = false;
    const resume = () => {
      if (busy) return;
      busy = true;
      ctx.closeSheet(undefined, { silent: true });   // 'resume' is this action's one sound (R2-UI-16)
      ctx.sound('resume');
      if (app.resumeRace) app.resumeRace();
    };
    const votes = [0, 1].map((i) => {
      const b = c.button({ label: `Player ${i + 1}`, kind: 'secondary', icon: 'retry', attrs: { 'aria-pressed': 'false', 'aria-label': `Player ${i + 1}: restart this race` },
        onClick: () => {
          if (busy) return;
          want[i] = !want[i];
          b.setAttribute('aria-pressed', String(want[i]));
          ctx.sound('tap');
          if (want[0] && want[1]) { busy = true; ctx.closeSheet(); if (app.restartRace) app.restartRace(); }
        } });
      return b;
    });
    const end = async () => {
      if (busy) return;
      const ok = await ctx.confirm({ title: 'End the series here?', text: 'An unfinished series is not counted.', ok: 'End series', cancel: 'Keep playing', danger: true });
      if (!ok) return;
      busy = true;
      ctx.closeSheet();
      if (app.quitRace) app.quitRace();
      ctx.showMenus();
    };
    return {
      modal: true,
      onBack: () => { resume(); return true; },
      el: h('div', { class: ['vl-pause', 'vm-vpause', by === 1 ? 'is-p2' : ''] },
        h('div.vl-pause__head', null, h('span.vl-caption', null, icon('pause'), ` Paused by player ${by + 1}`), c.title('Versus', 'vl-d-l', 'h2')),
        h('div.vl-pause__actions', null,
          c.button({ label: 'Resume', kind: 'primary', icon: 'play', wide: true, onClick: resume, attrs: { 'data-autofocus': '' } }),
          h('div.vm-vpause__vote', null,
            h('span.vl-caption', null, 'Restart this race: both players tap'),
            h('div.vl-pause__row', null, ...votes)),
          h('div.vl-pause__row', null,
            c.button({ label: 'Settings', kind: 'secondary', icon: 'sliders', onClick: () => ctx.openSheet('settings', { inRace: true }) }),
            c.button({ label: 'End series', kind: 'danger', icon: 'close', onClick: end })))),
    };
  };

  ui.modes.versusReady = (info) => new Promise((resolve) => {
    ui.hideVeil();
    if (ui.mode !== 'menu') ui.showMenus();
    ui.go('versusReady', { info: info || {}, resolve });
  });
  ui.modes.versusResult = (info) => new Promise((resolve) => {
    ui.showMenus();
    ui.go('versusResult', { info: info || {}, resolve });
  });

  ui.registerHubTile({ id: 'versus', sub: (save) => (save.versus.matches ? `${fmtInt(save.versus.matches)} played · ${save.versus.p1Wins} : ${save.versus.p2Wins}` : 'Head to head') });
}
