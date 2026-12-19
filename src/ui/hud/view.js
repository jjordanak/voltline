// Voltline HUD — one player's view: builds the DOM once, then `render(cur, events, extra)` copies the snapshot
// to it. Nothing here reads layout, nothing sets innerHTML after the build, and every write goes through the
// cached handles of dom.js. The same view serves the full single-player HUD and the compact versus HUD
// (03 §7.4: position, gap to the other human, lap, boost cells, stability; no minimap).

import { el, icon, bind, text, digits } from './dom.js';
import { fmtClock, fmtLap, fmtGap, fmtGapAbs, fmtDelta, ordinal, fmtInt, shortName, chipTag } from './format.js';
import { createGapReadout } from './gaps.js';
import { createCornerCue } from './cues.js';
import { createLapDelta } from './timing.js';
import { createBanners } from './banners.js';
import { createMinimap } from './minimap.js';
import { buildBoost, buildEdge, buildLanes, buildSign, buildOrder, buildGap, ICONS } from './widgets.js';
import { buildPanel } from './panels.js';

const SOLO = { TA: true, EDGE: true, RUSH: true };
const GAP_HZ = 5;
const MAP_DT = 1 / 15;
const TREND = 0.05;             // s per s (03 §8.3)

/**
 * Create the HUD view of one player.
 * @param {Document} doc
 * @param {{
 *   track: object, mode: string, me: number, other: number, compact: boolean, names: string[], colors: string[],
 *   stats?: object, medals?: object|null, pb?: number, gaps: object, field: number, lanes: number,
 *   reduceFlash?: boolean, brakeCue?: boolean, onPause?: () => void, indexOf: (id: string) => number,
 *   ghostLabel?: string, rival: number,
 * }} ctx
 *   me: car index of this view's player; other: car index of the other human (−1 if none); gaps: the shared
 *   tracker of gaps.js; field: cars that are ranked (traffic excluded); rival: car index of the duel rival (−1)
 * @returns {{ el: HTMLElement, render: (cur: object, events: object[], extra: object) => void,
 *   resize: (w: number, h: number, dpr: number) => void, banner: (o: object) => void, buttonHost: HTMLElement,
 *   cue: object, destroy: () => void }}
 */
export function createView(doc, ctx) {
  const mode = ctx.mode;
  const compact = !!ctx.compact;
  // a race with one ranked car (the shakedown) has no position to show: it reads like Time Attack (R1-UI-21)
  const lone = !compact && !SOLO[mode] && ctx.field <= 1;
  const solo = !!SOLO[mode] || lone;
  const timed = mode === 'EDGE' || mode === 'RUSH';
  const heroKind = mode === 'TA' || lone ? 'best' : mode === 'EDGE' ? 'score' : mode === 'RUSH' ? 'count' : 'pos';
  // gap chips show three-letter tags (R1-UI-04); banners and panels keep the names
  const tags = (ctx.names || []).map((n) => chipTag(n));
  const L = ctx.track.L;

  // ---- build ----------------------------------------------------------------------------------------------
  const root = el(doc, `div.vh.${compact ? 'vh--compact' : 'vh--full'}`, { 'data-mode': mode, 'data-hero': heroKind });
  const hRoot = bind(root);
  const top = el(doc, 'div.vh-top');
  root.append(el(doc, 'div.vh-scrim'), el(doc, 'div.vh-vig'), top);

  // hero: position, or the mode's big number
  const heroCap = el(doc, 'span.vh-hero__cap', { text: heroKind === 'best' ? 'BEST' : heroKind === 'score' ? 'EDGE SCORE' : heroKind === 'count' ? 'PASSED' : 'POS' });
  const heroValEl = el(doc, 'span.vh-hero__val');
  const heroVal = digits(doc, heroValEl, heroKind === 'pos' ? 2 : heroKind === 'count' ? 3 : 7);
  const heroOrdEl = el(doc, 'b');
  const heroOfEl = el(doc, 'i');
  const heroOrd = text(doc, heroOrdEl, '');
  const heroOf = text(doc, heroOfEl, '');
  const hero = el(doc, 'div.vh-hero', null, heroCap, heroValEl,
    heroKind === 'pos' ? el(doc, 'span.vh-hero__suf', null, heroOrdEl, heroOfEl) : null);
  const hHeroVal = bind(heroValEl);
  top.appendChild(hero);

  // time block
  const lapCapEl = el(doc, 'span.vh-cap');
  const lapValEl = el(doc, 'b');
  const lapCap = text(doc, lapCapEl, timed ? 'TIME LEFT' : 'LAP');
  const lapVal = text(doc, lapValEl, '');
  const lapLine = el(doc, 'div.vh-lapline', null, lapCapEl, lapValEl);
  const hLapLine = bind(lapLine);
  const clockEl = el(doc, 'div.vh-clock');
  const clock = digits(doc, clockEl, 8);
  const hClock = bind(clockEl);
  const subCapEl = el(doc, 'span.vh-cap', { text: mode === 'TA' ? 'LAST' : 'LAP' });
  const subEl = el(doc, 'div.vh-sub', null, subCapEl);
  const sub = digits(doc, subEl, 7);
  const bestEl = el(doc, 'div.vh-best', null, el(doc, 'span.vh-cap', { text: 'BEST' }));
  const best = digits(doc, bestEl, 7);
  const deltaLabEl = el(doc, 'span.vh-cap');
  const deltaValEl = el(doc, 'b');
  const deltaLab = text(doc, deltaLabEl, '');
  const deltaVal = text(doc, deltaValEl, '');
  const deltaEl = el(doc, 'div.vh-delta', null, deltaLabEl, deltaValEl);
  const hDelta = bind(deltaEl);
  top.appendChild(el(doc, 'div.vh-time', null, lapLine, clockEl));
  // lap timing (right column, under the minimap): running lap, best, live delta
  if (!compact) top.appendChild(el(doc, 'div.vh-laps', null, subEl, bestEl, deltaEl));

  // pause and minimap (full view only; versus pauses from the divider)
  let map = null;
  let mapCanvas = null;
  if (!compact) {
    const pause = el(doc, 'button.vh-pause', { type: 'button', 'aria-label': 'Pause', 'data-vl-skip': true }, icon(doc, ICONS.pause));
    pause.addEventListener('click', () => { if (ctx.onPause) ctx.onPause(); });
    mapCanvas = el(doc, 'canvas.vh-map', { 'aria-hidden': 'true' });
    top.append(pause, mapCanvas);
    map = createMinimap(mapCanvas, ctx.track, { size: 84, dpr: 1, colors: ctx.colors });
  }

  // gaps and order strip
  const gapA = buildGap(doc, compact ? 'vs' : 'ahead');
  const gapB = buildGap(doc, 'behind');
  const gapsEl = el(doc, 'div.vh-gaps', null, gapA.el, compact ? null : gapB.el);
  const order = !solo && !compact ? buildOrder(doc, ctx.field, ctx.colors, ctx.me) : null;
  if (!solo) top.appendChild(gapsEl);
  if (order) top.appendChild(order.el);
  const readA = createGapReadout();
  const readB = createGapReadout();

  // dashboard: lanes, edge / stability, boost
  const lanes = buildLanes(doc, ctx.lanes);
  const edge = buildEdge(doc);
  const boost = buildBoost(doc);
  top.appendChild(el(doc, 'div.vh-dash', null, lanes.el, edge.el, el(doc, 'div.vh-dash__row', null, edge.stab, boost.el)));
  const sign = buildSign(doc);
  top.appendChild(sign.el);

  // mode panel and the optional chip (ranked / daily / medal chip of 03 §8.2)
  const panel = compact ? null : buildPanel(doc, mode, { medals: ctx.medals, pb: ctx.pb, rivalName: ctx.rival >= 0 ? ctx.names[ctx.rival] : '' });
  if (panel) top.appendChild(panel.el);
  const chipLabEl = el(doc, 'span.vh-cap');
  const chipValEl = el(doc, 'b');
  const chipLab = text(doc, chipLabEl, '');
  const chipVal = text(doc, chipValEl, '');
  const chipEl = el(doc, 'div.vh-chip', { hidden: true }, chipLabEl, chipValEl);
  const hChip = bind(chipEl);
  top.appendChild(chipEl);

  // banners
  const banTextEl = el(doc, 'div.vh-banner__text');
  const banSubEl = el(doc, 'div.vh-banner__sub');
  const banText = text(doc, banTextEl, '');
  const banSub = text(doc, banSubEl, '');
  const bannerEl = el(doc, 'div.vh-banner', { 'aria-live': 'polite' }, banTextEl, banSubEl);
  const hBanner = bind(bannerEl);
  const noteEl = el(doc, 'div.vh-note');
  const noteText = text(doc, noteEl, '');
  const hNote = bind(noteEl);
  const flagEl = el(doc, 'div.vh-flag');
  const hFlag = bind(flagEl);
  // battle cues (03 §8.4): chevrons at the screen edge while a car is alongside, an arrow at the bottom edge
  // for a car within 0.6 s behind (placed by its lane, growing as it closes, with a flame while it boosts)
  const sideL = bind(el(doc, 'div.vh-side.vh-side--l', null, icon(doc, ['M9 3l6 5-6 5', 'M9 11l6 5-6 5'], null, '0 0 24 24')));
  const sideR = bind(el(doc, 'div.vh-side.vh-side--r', null, icon(doc, ['M15 3l-6 5 6 5', 'M15 11l-6 5 6 5'], null, '0 0 24 24')));
  const threatIn = el(doc, 'i', null, icon(doc, 'M4 15l8-8 8 8'), icon(doc, ICONS.bolt, 'vh-threat__flame'));
  const threatEl = el(doc, 'div.vh-threat', null, threatIn);
  const hThreat = bind(threatEl);
  const hThreatIn = bind(threatIn);
  const buttonHost = el(doc, 'div.vh-btns');
  root.append(bannerEl, noteEl, flagEl, sideL.el, sideR.el, threatEl, buttonHost);

  // ---- state ----------------------------------------------------------------------------------------------
  const cue = createCornerCue(ctx.track, ctx.stats);
  const lapDelta = createLapDelta(L);
  const banners = createBanners({
    me: ctx.me, mode, name: (ci) => ctx.names[ci] || '', indexOf: ctx.indexOf, medals: ctx.medals, pb: ctx.pb, lone,
  });
  let mainSeq = -1;
  let noteSeq = -1;
  let lastPos = 0;
  let lastGapT = -1e9;
  let lastMapT = -1e9;
  let lastDeltaT = -1e9;
  let lastArmDir = 0;
  let burnRef = 1;
  let lastCu = -1;
  let qClock = -1;
  let qLap = -1;
  let qBest = -1;
  let qHero = -1;
  let lastLapKey = -1;
  let finalLap = false;
  let doneWritten = false;
  let chipKey = '';
  let chipCfg = null;
  let chipPos = 0;
  let qThreat = -1;
  let lastSideT = -1e9;

  // chip: { label, value, tone } or { label, byPos: [value for P1, P2, …], tone } (the ranked chip of 03 §8.2,
  // "P1 +24 … P6 −23" collapsed to the value for the present position)
  function setChip(chip) {
    chipCfg = chip || null;
    const value = chip ? (chip.byPos ? chip.byPos[Math.max(0, chipPos - 1)] : chip.value) : '';
    const key = chip ? `${chip.label}|${value}|${chip.tone || ''}` : '';
    if (key === chipKey) return;
    chipKey = key;
    hChip.show(!!chip);
    if (!chip) return;
    chipLab.set(String(chip.label || '').toUpperCase());
    chipVal.set(value === undefined || value === null ? '' : String(value));
    hChip.attr('data-tone', chip.tone || '');
  }

  // Cars alongside (10 Hz) and the threat behind (with the 5 Hz gaps).
  function renderSides(cur, me) {
    let left = false;
    let right = false;
    if (me.mode === 'RACING') {
      for (let i = 0; i < cur.cars.length; i++) {
        if (i === ctx.me) continue;
        const c = cur.cars[i];
        if (c.mode !== 'RACING' || c.ghost) continue;
        let ds = c.s - me.s;
        if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
        if (ds > 4 || ds < -4) continue;
        const dd = c.d - me.d;                     // d grows to the left
        if (dd > 1.5 && dd < 4.5) left = true;
        else if (dd < -1.5 && dd > -4.5) right = true;
      }
    }
    sideL.cls('is-on', left);
    sideR.cls('is-on', right);
  }

  function renderThreat(cur, me, behind, gap) {
    const c = behind >= 0 ? cur.cars[behind] : null;
    const on = !!c && c.mode === 'RACING' && me.mode === 'RACING' && gap === gap && gap >= 0 && gap < 0.6 && cur.state === 'RUNNING';
    hThreat.cls('is-on', on);
    if (!on) return;
    let off = (me.d - c.d) / 3;                    // lanes to the right of the player
    if (off > 1.5) off = 1.5; else if (off < -1.5) off = -1.5;
    const q = Math.round(off * 2) * 100 + Math.round((1 - gap / 0.6) * 5);
    if (q !== qThreat) {
      qThreat = q;
      hThreat.css('--x', String(Math.round(off * 2) / 2));
      hThreatIn.tf(`scale(${(1 + 0.12 * Math.round((1 - gap / 0.6) * 5)).toFixed(2)})`);
    }
    hThreat.cls('is-boost', !!c.boosting);
  }

  function renderGaps(cur, me) {
    const cars = cur.cars;
    if (compact) {
      const o = ctx.other;
      const chaser = me.pos < ctx.field ? cur.order[me.pos] : -1;
      renderThreat(cur, me, chaser, chaser >= 0 ? ctx.gaps.between(chaser, ctx.me) : NaN);
      if (o < 0) return;
      const g = ctx.gaps.between(ctx.me, o);
      readA.push(g, o);
      gapA.h.cls('is-none', !readA.valid);
      if (!readA.valid) return;
      const laps = ctx.gaps.laps(ctx.me, o);
      gapA.name.set(tags[o] || '');
      gapA.val.set(laps >= 1 ? `+${laps} LAP` : laps <= -1 ? `−${-laps} LAP` : fmtGap(readA.shown, readA.shown > 0 ? 1 : -1));
      gapA.h.cls('is-lead', readA.shown < 0);
      gapA.h.cls('is-trail', readA.shown > 0);
      return;
    }
    const ahead = me.pos > 1 ? cur.order[me.pos - 2] : -1;
    let behind = me.pos < ctx.field ? cur.order[me.pos] : -1;
    if (behind >= 0 && (cars[behind].mode === 'ELIMINATED' || behind >= ctx.field)) behind = -1;
    const elimLast = !!cur.elim && cur.state === 'RUNNING' && me.mode !== 'ELIMINATED' && me.pos === cur.elim.alive && cur.elim.alive > 1;
    hRoot.cls('is-last', elimLast);
    if (order) order.knockout(cur.elim && cur.state === 'RUNNING' && cur.elim.alive > 1 ? cur.elim.alive - 1 : -1);

    if (ahead >= 0 && ahead < ctx.field) {
      readA.push(ctx.gaps.between(ctx.me, ahead), ahead);
      const laps = ctx.gaps.laps(ctx.me, ahead);
      if (elimLast && readA.valid) {
        gapA.name.set('LAST');
        gapA.val.set(`${fmtGapAbs(readA.shown)} s`);
      } else {
        gapA.name.set(tags[ahead] || '');
        gapA.val.set(laps >= 1 ? '+1 LAP' : readA.valid ? fmtGap(readA.shown, -1) : '');
      }
      gapA.h.cls('is-closing', readA.valid && readA.trend < -TREND);
      gapA.h.cls('is-none', false);
    } else {
      gapA.h.cls('is-none', true);
    }
    if (elimLast) {
      // Last of the cars still alive: nobody is behind, the second chip finishes the sentence (03 §8.5).
      gapB.name.set('TO SAFETY');
      gapB.val.set('');
      gapB.h.cls('is-threat', false);
      gapB.h.cls('is-none', false);
    } else if (behind >= 0) {
      readB.push(ctx.gaps.between(behind, ctx.me), behind);
      const laps = ctx.gaps.laps(behind, ctx.me);
      gapB.name.set(tags[behind] || '');
      gapB.val.set(laps >= 1 ? '+1 LAP' : readB.valid ? fmtGap(readB.shown, 1) : '');
      gapB.h.cls('is-threat', readB.valid && readB.trend < -TREND && readB.shown < 1.5);
      gapB.h.cls('is-none', false);
    } else {
      gapB.h.cls('is-none', true);
    }
    renderThreat(cur, me, elimLast ? -1 : behind, behind >= 0 && !elimLast ? ctx.gaps.between(behind, ctx.me) : NaN);
    if (panel && panel.setLead && ctx.rival >= 0) {
      const lead = -ctx.gaps.between(ctx.me, ctx.rival);
      panel.setLead(lead, finalLap && Math.abs(lead) < 1.0);
    }
  }

  function renderBanners() {
    const m = banners.main;
    if (m.seq !== mainSeq) {
      mainSeq = m.seq;
      const on = m.kind !== '';
      hBanner.cls('is-on', on);
      if (on) {
        banText.set(m.text);
        banSub.set(m.sub);
        hBanner.attr('data-kind', m.kind);
        hBanner.attr('data-tone', m.tone);
        hBanner.pulse('vh-in');
      }
    }
    const n = banners.note;
    if (n.seq !== noteSeq) {
      noteSeq = n.seq;
      const on = n.kind !== '';
      hNote.cls('is-on', on);
      if (on) {
        noteText.set(n.text);
        hNote.attr('data-tone', n.tone);
        hNote.pulse('vh-in');
      }
    }
  }

  /**
   * The lap column and clock as they stand when this car is done: the final lap, the best lap (hero and results
   * show the same numbers) and the clock where it stopped. Written once, on the first finished frame.
   * @param {object} me this player's car in the snapshot
   * @param {object} cur snapshot
   * @param {number} now sim time
   * @returns {void}
   */
  function writeDone(me, cur, now) {
    if (timed) {
      clock.set(fmtClock(cur.clock > 0 ? cur.clock : 0));
      return;
    }
    // the lap counter already shows the last lap: it is left as it is
    if (mode === 'TA') {
      if (me.lastLap > 0) clock.set(fmtLap(me.lastLap, true));
      if (me.lastLap > 0) sub.set(fmtLap(me.lastLap));
    } else if (!compact) {
      clock.set(fmtClock(now > 0 ? now : 0));
      if (me.lastLap > 0) sub.set(fmtLap(me.lastLap));
      if (me.bestLap > 0) best.set(fmtLap(me.bestLap));
    }
    hLapLine.cls('is-final', false);
  }

  /**
   * Copy one frame to the DOM.
   * @param {object} cur snapshot
   * @param {object[]} events events drained since the previous call
   * @param {object} extra see hud.js `update`
   * @returns {void}
   */
  function render(cur, events, extra) {
    const me = cur.cars[ctx.me];
    if (!me) return;
    const now = cur.time;
    let lapEnded = false;
    let wasBest = false;

    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.ci !== ctx.me) continue;
      switch (e.type) {
        case 'laneDenied': {
          let dir = lastArmDir;
          if (e.reason === 'edge' || dir === 0) dir = me.lane === 0 ? -1 : me.lane === ctx.lanes - 1 ? 1 : (lastArmDir || 1);
          lanes.deny(dir, e.reason);
          break;
        }
        case 'boostEmpty': boost.empty(); break;
        case 'cellFilled': boost.filled(); break;
        case 'boostFire': burnRef = e.boostT > 0 ? e.boostT : 1; break;
        case 'draftEnter': gapA.h.pulse('vh-glow'); break;
        case 'sector': hDelta.pulse('vh-flash'); break;
        case 'lap':
          lapEnded = true;
          wasBest = !!e.best && !e.outLap;
          break;
        case 'finalLap': finalLap = true; break;
        case 'finish': hFlag.pulse('vh-flagwave'); break;
        default:
      }
    }
    banners.feed(cur, events);
    lapDelta.update(me, lapEnded, wasBest);

    hRoot.attr('data-state', cur.state);
    hRoot.cls('is-final', finalLap && !me.finished);
    hRoot.cls('is-done', me.finished || me.mode === 'ELIMINATED');
    const off = me.mode === 'DESLOTTED';

    // hero
    if (heroKind === 'pos') {
      if (me.pos !== lastPos) {
        if (lastPos > 0 && cur.state !== 'GRID' && cur.state !== 'COUNTDOWN') hHeroVal.pulse(me.pos < lastPos ? 'vh-gain' : 'vh-loss');
        lastPos = me.pos;
        chipPos = me.pos;
        if (chipCfg && chipCfg.byPos) setChip(chipCfg);
        heroVal.set(String(me.pos));
        heroOrd.set(ordinal(me.pos));
        heroOf.set(`/${ctx.field}`);
      }
    } else if (heroKind === 'best') {
      const b = me.bestLap > 0 && (!(ctx.pb > 0) || me.bestLap < ctx.pb) ? me.bestLap : (ctx.pb > 0 ? ctx.pb : 0);
      const q = Math.round(b * 100);
      if (q !== qHero) {
        if (qHero > 0) hHeroVal.pulse('vh-gain');
        qHero = q;
        heroVal.set(fmtLap(b).trim());
      }
    } else if (heroKind === 'score') {
      const sc = cur.edge ? cur.edge.score : 0;
      if (sc !== qHero) {
        qHero = sc;
        heroVal.set(fmtInt(sc));
      }
    } else {
      const n = cur.rush ? cur.rush.count : 0;
      if (n !== qHero) {
        if (qHero >= 0) hHeroVal.pulse('vh-gain');
        qHero = n;
        heroVal.set(String(n));
      }
    }

    // laps and clocks (frozen once this car has finished)
    if (!me.finished && me.mode !== 'ELIMINATED') {
      if (timed) {
        const q = Math.floor(cur.clock * 10 + 1e-6);
        if (q !== qClock) {
          qClock = q;
          clock.set(fmtClock(cur.clock));
          hClock.cls('is-low', cur.clock < 10 && cur.state === 'RUNNING');
        }
      } else {
        const total = mode === 'TA' ? cur.lapsTotal - 1 : cur.lapsTotal;
        const lapNo = mode === 'TA' ? me.lapsDone : Math.min(total, me.lapsDone + 1);
        const key = lapNo * 100 + total;
        if (key !== lastLapKey) {
          lastLapKey = key;
          if (mode === 'TA' && lapNo === 0) {
            lapCap.set('OUT LAP');
            lapVal.set('');
          } else {
            lapCap.set('LAP');
            lapVal.set(`${lapNo}/${total}`);
          }
        }
        if (mode === 'TA') {
          const q = Math.floor(me.lapTime * 100 + 1e-6);
          if (q !== qClock) {
            qClock = q;
            clock.set(fmtLap(me.lapTime, true));
          }
          const ql = Math.round(me.lastLap * 100);
          if (ql !== qLap) {
            qLap = ql;
            sub.set(fmtLap(me.lastLap));
          }
        } else if (!compact) {
          const t = now > 0 ? now : 0;
          const q = Math.floor(t * 10 + 1e-6);
          if (q !== qClock) {
            qClock = q;
            clock.set(fmtClock(t));
          }
          const ql = Math.floor(me.lapTime * 100 + 1e-6);
          if (ql !== qLap) {
            qLap = ql;
            sub.set(fmtLap(me.lapTime, true));
          }
          const qb = Math.round(me.bestLap * 100);
          if (qb !== qBest) {
            qBest = qb;
            best.set(fmtLap(me.bestLap));
          }
        }
      }
      hLapLine.cls('is-final', finalLap);
    } else if (!doneWritten) {
      // the frame this car finishes (or is knocked out): its last lap completed on that very tick, so the column is
      // written once more with the final lap, the best lap and the clock where it stopped (R2-UI-03), then frozen
      doneWritten = true;
      writeDone(me, cur, now);
    }

    // live delta, 10 Hz: the session's ghost delta if it sends one, else against this session's best lap
    if (!compact && now - lastDeltaT >= 0.1) {
      lastDeltaT = now;
      const g = extra && extra.ghost && typeof extra.ghost.delta === 'number' ? extra.ghost : null;
      const d = g ? g.delta : lapDelta.delta();
      const show = d !== null && d === d && !me.finished && cur.state !== 'COUNTDOWN' && cur.state !== 'GRID';
      hDelta.cls('is-on', show);
      if (show) {
        // against the session's best the label is Δ: "BEST" is the line above it (R2-UI-03)
        deltaLab.set(g ? shortName(g.label || ctx.ghostLabel || 'GHOST', 8) : 'Δ');
        deltaVal.set(fmtDelta(d));
        hDelta.cls('is-neg', d < 0);
      }
    }

    // gaps, 5 Hz
    if (!solo && now - lastGapT >= 1 / GAP_HZ) {
      lastGapT = now;
      renderGaps(cur, me);
    }
    if (order) order.set(cur.order, cur.cars, me.pos, L);
    if (!solo && now - lastSideT >= 0.1) {
      lastSideT = now;
      renderSides(cur, me);
    }

    // dashboard
    const burn = me.boosting ? me.boostT / burnRef : 0;
    boost.set(me.cu, me.boosting, burn);
    if (lastCu >= 0 && me.cu - lastCu >= 4 && !(mode === 'TA' && lapEnded)) boost.pop(`+${Math.round(me.cu - lastCu)}`);
    lastCu = me.cu;
    edge.set(me.rho, off ? me.deslotT / (cur.deslotTime || 1.8) : me.stab, off);
    const lc = me.lc;
    if (lc.state === 'ARMED' || lc.state === 'CHANGING') lastArmDir = lc.dir;
    lanes.set(me.lane, lc.state, lc.dir, lc.count);
    lanes.tick(now);
    hRoot.cls('is-off', off);
    hRoot.cls('is-boost', me.boosting);

    // corner sign and brake cue
    const c = cue.update(me);
    const live = cur.state === 'RUNNING' || cur.state === 'FINISHING';
    sign.set(c.severity, c.dir, c.dist, c.inside, live && !me.finished && ctx.brakeCue !== false ? c.brake : 0);
    sign.hazard(c.hazard, c.hazardLane);

    if (panel) panel.update(cur, me, events);
    if (extra && extra.chip !== undefined) setChip(extra.chip);
    renderBanners();

    if (map && now - lastMapT >= MAP_DT) {
      lastMapT = now;
      const blink = (Math.floor(now * 4) & 1) === 1;
      map.draw(cur, ctx.me, blink, extra && extra.ghost ? extra.ghost.cars : null);
    }
  }

  return {
    el: root,
    render,
    /**
     * Tell the view its size (the HUD calls this on layout changes only).
     * @param {number} w CSS px
     * @param {number} h CSS px
     * @param {number} dpr device pixel ratio
     * @returns {void}
     */
    resize(w, h, dpr) {
      hRoot.attr('data-o', w > h * 1.15 ? 'l' : 'p');
      if (map) {
        const cs = doc.defaultView && mapCanvas ? doc.defaultView.getComputedStyle(mapCanvas) : null;
        const px = cs ? parseFloat(cs.width) : 84;
        map.resize(px > 8 ? px : 84, Math.min(2, dpr || 1));
      }
    },
    banner(o) { banners.show(o); },
    setChip,
    buttonHost,
    cue,
    destroy() { root.remove(); },
  };
}
