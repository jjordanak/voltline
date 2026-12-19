// Voltline — harness code for UI engineer B's screens (garage and every mode), loaded by tools/preview/ui.html.
// Canned mode runs through the real commit (Time Attack, Daily, ranked, ghost), the versus loop the session would
// run, the special screens `open()` understands, a flow check (modecheck), a layout audit (maudit) and the list for
// a screenshot run (shotlist). Everything shared with the page comes in through `H` (see ui.html).

/**
 * Build the mode half of the UI harness.
 * @param {Object} H harness internals: { M, ui, app, log, TODAY, GH, DAILY_REF, ghost, hud, buildState, buildStateA,
 *   cannedResult, cannedField, open, endFakeRace, sleep, finishResults, visible, save (get / set), racing (get / set) }
 * @returns {{isModeSpec:Function, modeRaceButtons:Function, openMode:Function, modResults:Function, maudit:Function,
 *   modecheck:Function, shotlist:Function, probesB:Object, resetVersus:Function}}
 */
export function createModeHarness(H) {
  const { M, ui, app, log, TODAY, GH, DAILY_REF, ghost: __ghost, hud, buildState, buildStateA, cannedResult, cannedField, open, endFakeRace, sleep,
    finishResults, visible } = H;

  // ---------------------------------------------------------------------------------------------------------------
  // Engineer B: opening the garage and the mode screens, canned mode runs through the real commit, the versus loop,
  // a flow check (modecheck), a layout audit (maudit) and the list for a screenshot run (shotlist).
  // what the session would do for "Forfeit" in the ranked pause sheet: apply it, end the race, hand back the summary
  app.forfeitRace = () => {
    const card = M.rankedCard(H.save, TODAY, (H.racing && H.racing.carId) || H.save.garage.current);
    const out = M.rankedForfeit(H.save, M.rankedPending(card), { today: TODAY });
    if (out.ok) app.setSave(out.save);
    log.push(['forfeitRace', out.ok]);
    endFakeRace();
    return out;
  };

  const isModeSpec = (spec) => !!spec && ['timeAttack', 'daily', 'ranked', 'ghost', 'versus'].includes(spec.kind);
  const TIER_OF = { volt: 4, gold: 3, win: 3, silver: 2, p2: 2, bronze: 1, p3: 1, none: 0, last: 0 };
  let versusRun = null;

  function taRun(outcome = 'gold', p = {}) {
    const slotKey = p.slotKey || 'T1'; const classId = p.classId || 'C';
    const pair = M.timeAttackPair(H.save, slotKey, classId);
    const cfg = { id: 'ta', mode: 'TA', trackSlot: slotKey, classId, fieldSize: 1, gridPos: 1, laps: 3, ref: { parLap: pair.medals.gold }, medals: pair.medals };
    const r = { ...cannedResult(H.save, cfg, outcome), context: `ta:${slotKey}:${classId}` };
    if (p.carId) r.carId = p.carId;
    const commit = M.commitResult(H.save, r, { today: TODAY });
    if (commit.ok) app.setSave(commit.save);
    return { kind: 'ta', result: r, commit, field: [], medals: pair.medals, title: M.parseSlotKey(slotKey).def.name, caption: `Time Attack · class ${classId}`,
      spec: p.spec || { kind: 'timeAttack', slotKey, classId, carId: r.carId, ghosts: { a: 'pb', b: 'next' } }, ghost: { lapPayload: GH.pbT1.payload } };
  }

  function dailyRun(outcome = 'gold') {
    const spec = M.dailySpec(TODAY);
    const st = M.dailyAttemptStart(H.save, TODAY);
    if (st.ok) app.setSave(st.save);
    const info = M.dailyTrackInfo(TODAY);
    const shape = M.dailyEventShape(spec, { lanes: info.ok ? info.lanes : 3, parLap: DAILY_REF.parLap });
    const tg = M.dailyTargets(spec, DAILY_REF, { fieldSize: shape.fieldSize });
    const tier = TIER_OF[outcome] === undefined ? 3 : Math.min(3, TIER_OF[outcome]);
    const key = ['bronze', 'bronze', 'silver', 'gold'][tier];
    const cfg = { id: 'daily', league: 2, mode: spec.mode, trackSlot: 'T1', classId: spec.classId, fieldSize: shape.fieldSize, gridPos: shape.gridPos, laps: shape.laps || 3,
      ref: { parLap: DAILY_REF.parLap }, medals: { bronze: tg.bronze, silver: tg.silver, gold: tg.gold, volt: tg.gold * 0.97 }, thresholds: tg, durationS: shape.seconds || 75 };
    const r = { ...cannedResult(H.save, cfg, 'win'), context: `daily:${TODAY}`, carId: spec.carId, classId: spec.classId, mode: spec.mode };
    if (tg.metric === 'position') { r.position = tier === 3 ? 1 : (tier === 2 ? 2 : (tier === 1 ? tg.bronze : shape.fieldSize)); r.marginToNext = r.position === 1 ? 0.84 : -(r.position * 1.1); }
    else if (tg.metric === 'lap') { r.bestLap = +(tier ? tg[key] - 0.04 : tg.bronze * 1.03).toFixed(3); r.lapTimes = [r.bestLap + 0.31, r.bestLap, r.bestLap + 0.12]; r.totalTime = +(r.lapTimes.reduce((a, b) => a + b, 0)).toFixed(3); }
    else if (tg.metric === 'score') r.edgeScore = Math.round(tier ? tg[key] * 1.03 : tg.bronze * 0.8);
    else r.overtakes = Math.ceil(tier ? tg[key] + 1 : tg.bronze * 0.7);
    const commit = M.commitResult(H.save, r, { today: TODAY, extra: { dailyRef: DAILY_REF } });
    if (commit.ok) app.setSave(commit.save);
    return { kind: 'daily', result: r, commit, field: shape.fieldSize > 1 ? cannedField(cfg, r, H.save) : [], medals: cfg.medals, thresholds: tg,
      title: 'Daily Challenge', caption: `${TODAY} · ${spec.mode}`, spec: { kind: 'daily', dayKey: TODAY } };
  }

  function rankedRun(outcome = 'win', p = {}) {
    const carId = p.carId || H.save.garage.current;
    const card = M.rankedCard(H.save, TODAY, carId);
    if (!card.ok) return { kind: 'ranked', result: { context: 'ranked', mode: 'RACE', position: 0 }, commit: { ok: false, reason: card.reason }, field: [] };
    const N = card.opponents.length;
    const position = { win: 1, p2: 2, p3: 3, last: N + 1 }[outcome] || 1;
    // opponents in finishing order: grid order, with the player dropped in at `position`
    const others = card.grid.filter((id) => id !== M.RANKED_PLAYER_ID);
    const ahead = others.slice(0, position - 1);
    const cfg = { id: 'ranked', league: 1, mode: 'RACE', trackSlot: card.track.slotKey || 'T1', classId: card.classId, fieldSize: N + 1, gridPos: card.playerGrid, laps: card.laps, ref: { parLap: card.parLap } };
    const r = { ...cannedResult(H.save, cfg, 'win'), context: 'ranked', carId, position, nominalS: card.nominalS, marginToNext: position === 1 ? 0.62 : -(position * 0.8) };
    const commit = M.commitResult(H.save, r, { today: TODAY, extra: { ranked: { ...M.rankedPending(card), go: true, ahead } } });
    if (commit.ok) app.setSave(commit.save);
    const byId = new Map(card.opponents.map((o) => [o.id, o]));
    const field = [];
    let k = 0;
    for (let pos = 1; pos <= N + 1; pos++) {
      if (pos === position) { field.push({ id: 'player', isPlayer: true, name: H.save.profile.name, carName: M.carDef(carId).name, position: pos, totalTime: r.totalTime, bestLap: r.bestLap, didFinish: true }); continue; }
      const o = byId.get(others[k++]);
      field.push({ id: o.id, name: o.name, carName: M.carDef(o.carId).name, position: pos, totalTime: +(r.totalTime + (pos - position) * 0.9).toFixed(3), bestLap: +(r.bestLap * (1 + 0.002 * pos)).toFixed(3), didFinish: true });
    }
    return { kind: 'ranked', result: r, commit, field, title: card.track.name || 'Generated circuit', caption: `Ranked · race ${card.n + 1}`, spec: { kind: 'ranked', carId } };
  }

  function ghostRun(outcome = 'win', p = {}) {
    const link = GH[p.link] || GH.friendT2;
    const v = __ghost.validate(link.payload, { created: H.save.ghostLinks.created, dailyTrack: M.dailyTrack });
    const won = outcome === 'win' || outcome === 'gold';
    const lap = v.ghost.lapMs / 1000 + (won ? -0.212 : 0.467);
    const noLap = outcome === 'none';
    const r = { ...cannedResult(H.save, { id: 'ghost', mode: 'TA', trackSlot: 'T2', classId: M.carDef(v.ghost.carId).classId, fieldSize: 1, gridPos: 1, laps: 3, ref: { parLap: lap }, medals: { bronze: lap * 1.2, silver: lap * 1.1, gold: lap, volt: lap * 0.9 } }, 'gold'),
      context: `ghost:${link.id}`, carId: v.ghost.carId, mode: 'TA', bestLap: noLap ? 0 : +lap.toFixed(3), lapTimes: noLap ? [] : [+(lap + 0.4).toFixed(3), +lap.toFixed(3), +(lap + 0.2).toFixed(3)],
      ghostBeaten: won && !noLap, ghostMargin: noLap ? 0 : +(lap - v.ghost.lapMs / 1000).toFixed(3), own: !!v.own, verified: v.verified !== false };
    const commit = M.commitResult(H.save, r, { today: TODAY });
    if (commit.ok) app.setSave(commit.save);
    return { kind: 'ghost', result: r, commit, field: [], title: 'Ghost challenge', caption: `${v.ghost.name || 'A friend'} · ${(v.ghost.lapMs / 1000).toFixed(3)}`,
      spec: { kind: 'ghost', id: link.id, payload: link.payload }, ghost: { id: link.id, payload: link.payload, replyPayload: won ? GH.replyT1.payload : undefined, lapPayload: GH.pbT1.payload } };
  }

  function modResults(kind = 'ta', outcome, p = {}) {
    const run = { ta: taRun, timeAttack: taRun, daily: dailyRun, ranked: rankedRun, ghost: ghostRun }[kind] || taRun;
    const payload = run(outcome || undefined, p);
    ui.showResults(payload);
    return payload;
  }

  /** The fake race of a mode spec: buttons that finish it. */
  function modeRaceButtons(spec, btn) {
    document.getElementById('hudlbl').textContent = `${spec.kind} (fake race)`;
    if (spec.kind === 'versus') { runVersus(spec.setup, btn); return; }
    const outcomes = spec.kind === 'ranked' ? ['win', 'p2', 'p3', 'last'] : (spec.kind === 'ghost' ? ['win', 'loss', 'none'] : ['gold', 'silver', 'bronze', 'none']);
    for (const o of outcomes) {
      btn(`Finish: ${o}`, () => { endFakeRace(); modResults(spec.kind, o, { ...spec, link: Object.keys(GH).find((k) => GH[k].id === spec.id), spec }); });
    }
  }

  /** The versus loop the session would run: READY (both halves held) → race → result in each half → next / rematch. */
  async function runVersus(setup) {
    hud.classList.remove('on');
    versusRun = versusRun && !versusRun.done ? versusRun : M.versusSeriesStart(H.save, setup);
    const series = versusRun;
    const config = M.versusNext(series);
    const ready = await ui.modes.versusReady({ series, config });
    log.push(['versusReady', ready]);
    if (!ready) { versusRun = null; H.racing = null; ui.showMenus(); return; }
    ui.showHud();
    hud.classList.add('on');
    const bar = document.getElementById('hudbar');
    bar.replaceChildren();
    const finish = async (winner) => {
      endFakeRace();
      const fieldSize = 2 + (series.setup.fillers || 0);
      const next = M.versusSeries(series, { winner, positions: winner === 0 ? [1, 2] : [2, 1] });
      versusRun = next;
      if (next.done) { const vc = M.versusCommit(next); const out = M.commitResult(H.save, vc.result, { today: TODAY, extra: vc.extra }); if (out.ok) app.setSave(out.save); log.push(['versusCommit', out.ok]); }
      const choice = await ui.modes.versusResult({ series: next, race: { winner, positions: winner === 0 ? [1, 2] : [2, 1], fieldSize, gap: 0.412 } });
      log.push(['versusResult', choice]);
      if (choice === 'next') { H.racing = { kind: 'versus', setup: next.setup }; runVersus(next.setup); }
      else { versusRun = null; if (choice === 'setup') ui.showMenus(); }
    };
    for (const [label, w] of [['Player 1 wins', 0], ['Player 2 wins', 1]]) { const b = document.createElement('button'); b.textContent = label; b.onclick = () => finish(w); bar.appendChild(b); }
  }

  /** Open one of engineer B's special screens; returns a promise when it handled the name, else null. */
  function openMode(screen, p) {
    const sampleSeries = (done) => {
      let s = M.versusSeriesStart(H.save, { ...M.versusOptions(H.save).last, series: 3, handicap: [{ power: 0, delay: 0, gripAssist: false }, { power: -10, delay: 2, gripAssist: true }] });
      s = M.versusSeries(s, { winner: 0, positions: [1, 2] });
      if (done) s = M.versusSeries(s, { winner: 0, positions: [1, 2] });
      return s;
    };
    switch (screen) {
      case 'tacard': ui.showHome(); ui.go('timeAttack', { classId: p.classId || 'C' }); ui.openSheet('taCard', { slotKey: p.slotKey || 'T1', classId: p.classId || 'C' }); return Promise.resolve();
      case 'ghostcard': { const g = GH[p.link] || GH.friendT2; ui.showHome(); ui.go('ghosts'); ui.openSheet('ghostCard', { id: g.id, payload: g.payload }); return Promise.resolve(); }
      case 'titlepicker': ui.showHome(); ui.go('profile'); ui.openSheet('titlePicker'); return Promise.resolve();
      case 'importsave': ui.showHome(); ui.go('profile'); ui.openSheet('importSave'); return Promise.resolve();
      case 'sharemanual': ui.showHome(); ui.go('ghosts'); ui.openSheet('shareManual', { title: 'Challenge link', text: `Beat my lap! Lamp Loop · Nib · 17.853\nhttps://voltline.example/#g=${GH.pbT1.payload}` }); return Promise.resolve();
      case 'versusready': { ui.showHome(); ui.go('versus'); const s = p.race === '1' ? M.versusSeriesStart(H.save, undefined) : sampleSeries(false); ui.modes.versusReady({ series: s, config: M.versusNext(s), resume: p.resume === '1' }).then((ok) => log.push(['versusReady', ok])); return Promise.resolve(); }
      case 'versusresult': { ui.showHome(); ui.go('versus'); const s = sampleSeries(p.done === '1'); ui.modes.versusResult({ series: s, race: { winner: 0, positions: [1, 2], fieldSize: 2, gap: p.done === '1' ? 0.034 : 1.208, photo: p.done === '1' } }).then((v) => log.push(['versusResult', v])); return Promise.resolve(); }
      case 'modresults': ui.showHome(); modResults(p.kind || 'ta', p.outcome, p); return Promise.resolve();
      case 'rankednotice': { ui.showHome(); const rc = M.rankedCard(H.save, TODAY, H.save.garage.current); if (rc.ok) ui.modes.rankedNotice({ action: p.action || 'forfeit', summary: M.rankedForfeit(H.save, M.rankedPending(rc)).summary }); ui.go('ranked'); return Promise.resolve(); }
      case 'dailylink': ui.showHome(); ui.modes.receiveLink(`https://voltline.example/#d=${M.dailyLink('', p.linkday || TODAY, 934, 'Mara').split('#d=')[1]}`); return Promise.resolve();
      case 'pauseranked': ui.showHome(); ui.go('ranked'); return ui.startEvent({ kind: 'ranked', carId: H.save.garage.current }).then(() => ui.pause());
      case 'pauseversus': ui.showHome(); ui.go('versus'); return ui.startEvent({ kind: 'versus', setup: M.versusOptions(H.save).last }).then(() => { ui.showHud(); ui.modes.versusPause(p.player === '2' ? 1 : 0); });
      default: return null;
    }
  }

  const nameB = (el) => String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).split(' ').filter((c) => /^(vm|vl)-/.test(c) && !/^vl-(d-|display|1l|caption|body|slant|num|t2)/.test(c))[0] || el.tagName.toLowerCase();
  const probesB = {
    // text cut with an ellipsis
    overflow: () => [...document.querySelectorAll('.vl-ui *')].filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && visible(el))
      .map((el) => `${nameB(el)}: ${el.textContent.slice(0, 40)}`),
    // touch targets under 44 px (the range input's own box is its 44 px track)
    smallTargets: () => [...document.querySelectorAll('.vl-ui button, .vl-ui input, .vl-ui a, .vl-ui textarea, .vl-ui [role="button"]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.width < 43.5 || r.height < 43.5); })
      .map((el) => `${nameB(el)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)} ${(el.getAttribute('aria-label') || el.textContent).slice(0, 24)}`),
    // anything sticking out of the viewport sideways (strips that scroll on purpose are excluded)
    hscroll: () => [...document.querySelectorAll('.vl-ui *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1) && !el.closest('.vl-leagues, .vl-sr, svg, .vm-carstrip, .vm-slots, .vl-toast, .is-flipped'); })
      .map((el) => `${nameB(el)} ${Math.round(el.getBoundingClientRect().left)}..${Math.round(el.getBoundingClientRect().right)}`).slice(0, 12),
    // boxes whose content is bigger than they are
    clipped: () => [...document.querySelectorAll('.vl-ui .vl-btn, .vl-ui .vl-stat, .vl-ui .vl-chip, .vl-ui .vm-uptile, .vl-ui .vm-carchip, .vl-ui .vm-carcard, .vl-ui .vm-opt, .vl-ui .vm-slot, .vl-ui .vm-sw, .vl-ui .vm-week__day, .vl-ui .vm-dhist__day, .vl-ui .vm-rdelta > li, .vl-ui .vm-kv, .vl-ui .vm-vs__in, .vl-ui .vl-seg__opt, .vl-ui .vl-tab, .vl-ui .vl-carpick__opt')]
      .filter((el) => visible(el) && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2))
      .map((el) => `${nameB(el)}: ${el.textContent.slice(0, 30)}`),
    // a half of the versus screens taller than its box (content would run under the divider)
    halves: () => [...document.querySelectorAll('.vl-ui .vm-vs__half')].filter((el) => { const inn = el.querySelector('.vm-vs__in'); return inn && inn.offsetHeight > el.clientHeight + 1; })
      .map((el) => `vm-vs__half p${Number(el.dataset.player) + 1}: ${el.querySelector('.vm-vs__in').offsetHeight} in ${el.clientHeight}`),
  };

  /** The screens of engineer B with the parameters worth looking at. */
  function modeCases() {
    const out = [];
    for (const tab of ['upgrades', 'tuning', 'paint', 'mastery', 'dealer']) out.push(['garage', { tab }]);
    out.push(['garage', { tab: 'paint', paint: 'livery' }], ['garage', { tab: 'paint', paint: 'rail' }], ['garage', { tab: 'dealer', carId: 'arclight' }], ['garage', { tab: 'tuning', slot: 'T2' }]);
    out.push(['missions'], ['daily'], ['ranked'], ['ranked', { tab: 'standings' }], ['ranked', { tab: 'season' }], ['ghosts'], ['ghostcard', { link: 'friendT2' }], ['ghostcard', { link: 'replyT1' }],
      ['ghostcard', { link: 'pbT1' }], ['timeAttack'], ['timeAttack', { classId: 'A' }], ['tacard', { slotKey: 'T1', classId: 'C' }], ['tacard', { slotKey: 'T2', classId: 'C' }], ['versus'],
      ['versusready'], ['versusresult'], ['versusresult', { done: '1' }], ['achievements'], ['achievements', { filter: 'close' }], ['achievements', { filter: 'done' }], ['profile'], ['titlepicker'],
      ['importsave'], ['sharemanual'], ['modresults', { kind: 'ta', outcome: 'gold' }], ['modresults', { kind: 'daily', outcome: 'silver' }], ['modresults', { kind: 'ranked', outcome: 'win' }],
      ['modresults', { kind: 'ranked', outcome: 'last' }], ['modresults', { kind: 'ghost', outcome: 'win' }], ['modresults', { kind: 'ghost', outcome: 'loss' }], ['rankednotice'], ['dailylink'], ['pauseranked'], ['pauseversus'], ['pauseversus', { player: '2' }]);
    return out;
  }

  /** Visit B's screens in several save states at this viewport; list layout problems. */
  async function maudit(states = ['fresh', 'first', 'gate', 'mid', 'late', 'champ']) {
    const problems = [];
    let visited = 0;
    ui.setSettings({ reduceMotion: true });
    for (const st of states) {
      for (const [screen, p] of modeCases()) {
        endFakeRace(); versusRun = null;
        H.save = buildState(st);
        try { await open(screen, p || {}); } catch (e) { problems.push({ kind: 'error', where: `${st}/${screen}`, hit: String(e && e.message || e) }); continue; }
        if (screen === 'modresults') finishResults();
        await sleep(screen === 'daily' ? 160 : 30);
        visited++;
        const tag = `${st}/${screen}${p ? `(${Object.values(p).join(' ')})` : ''}`;
        // also the bottom of a long page
        for (const pass of [0, 1]) {
          if (pass === 1) { const scs = [...document.querySelectorAll('.vl-ui .vl-scroll')].filter(visible); if (!scs.some((sc) => sc.scrollHeight > sc.clientHeight + 4)) break; scs.forEach((sc) => { sc.scrollTop = sc.scrollHeight; }); await sleep(10); }
          for (const [kind, fn] of Object.entries(probesB)) for (const hit of fn()) problems.push({ kind, where: tag, hit });
        }
        ui.toasts.clear();
      }
    }
    endFakeRace();
    ui.setSettings({ reduceMotion: false });
    H.save = buildState('first');
    ui.showHome();
    const uniq = (kind) => [...new Set(problems.filter((x) => x.kind === kind).map((x) => x.hit))];
    const kinds = ['error', ...Object.keys(probesB)];
    return {
      viewport: `${innerWidth}x${innerHeight}`, visited,
      counts: Object.fromEntries(kinds.map((k) => [k, uniq(k).length])),
      ...Object.fromEntries(kinds.map((k) => [k, uniq(k).slice(0, 30)])),
      where: Object.fromEntries(kinds.map((k) => [k, [...new Set(problems.filter((x) => x.kind === k).map((x) => `${x.where} :: ${x.hit}`))].slice(0, 30)])),
    };
  }

  /** Play the garage and mode flows through the real router, the real meta and the fake app. */
  async function modecheck() {
    const failed = [];
    let pass = 0;
    const ok = (cond, what) => { if (cond) pass++; else failed.push(what); };
    const $ = (sel) => document.querySelector(`.vl-ui ${sel}`);
    const $$ = (sel) => [...document.querySelectorAll(`.vl-ui ${sel}`)];
    const btn = (text, root = '') => $$(`${root} button`).find((b) => visible(b) && b.textContent.includes(text));
    const press = (text, root = '') => { const b = btn(text, root); if (!b) { failed.push(`missing button "${text}"`); return false; } b.click(); return true; };
    const hudBtn = (text) => [...document.querySelectorAll('#hudbar button')].find((b) => b.textContent.includes(text));
    const toasts = [];
    const push0 = ui.toasts.push;
    ui.toasts.push = (x) => { toasts.push(x); push0(x); };
    const toasted = (text) => toasts.some((x) => `${x.title} ${x.sub || ''}`.includes(text));
    const lastStart = () => { for (let i = log.length - 1; i >= 0; i--) if (log[i][0] === 'startEvent') return log[i][1]; return null; };
    const reset = async (state, screen, params) => { endFakeRace(); versusRun = null; ui.toasts.clear(); toasts.length = 0; log.length = 0; H.save = buildState(state); await open(screen, params || {}); await sleep(40); };
    const text = (sel) => ($(sel) ? $(sel).textContent : '');
    const drag = (el, dx, dy) => {
      const r = el.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2;
      const ev = (type, cx, cy) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, clientX: cx, clientY: cy, button: 0 }));
      ev('pointerdown', x, y); ev('pointermove', x + dx / 2, y + dy / 2); ev('pointermove', x + dx, y + dy); ev('pointerup', x + dx, y + dy);
    };
    ui.setSettings({ reduceMotion: true });
    // one section failing with an exception must not hide the others
    const sec = async (name, fn) => { try { await fn(); } catch (e) { failed.push(`${name}: threw ${e && e.message || e}`); console.error(e); } };

    // ---- locked: every screen says exactly what unlocks it ----
    await sec('locked', async () => {
      for (const [screen, word] of [['garage', 'Finish'], ['missions', 'Finish'], ['daily', 'Beat'], ['ranked', 'Beat'], ['ghosts', 'Beat'], ['timeAttack', 'Finish'], ['versus', 'Finish']]) {
        await reset('tutdone', screen);
        const body = text('.vl-empty');
        ok(!!$('.vl-empty') && /to unlock/.test(body) && /(Finish|Beat|Win|Earn|Complete)/.test(body), `${screen} locked at a new save: says what unlocks it ("${body.slice(0, 70)}") ${word ? '' : ''}`);
      }
    });

    // ---- garage: upgrades ----
    await sec('garage', async () => {
      await reset('mid', 'garage');
      const pr0 = M.carRating(H.save, 'nib');
      ok(!!$('.vm-garage') && $$('.vm-garage__tabs .vl-tab').length === 5 && $('.vm-carchip[aria-checked="true"]').dataset.car === 'nib', 'garage: five tabs, the current car is selected');
      ok(text('.vm-stage__pr').includes(String(pr0)) && text('.vm-stage__name').includes('Nib'), 'garage: the stage names the car and its PR');
      $('.vm-uptile[data-track="brakes"]').click();
      const offer = M.upgradeOffer(H.save, 'nib', 'brakes');
      ok(text('.vm-up__gain').includes(`${offer.pr}`) && text('.vm-up__gain').includes(`${offer.prAfter}`) && text('.vm-up__gain').includes(`+${offer.prAfter - offer.pr}`), `upgrade: PR before → after and the gain (${text('.vm-up__gain')})`);
      ok($$('.vm-up .vm-stat').length >= 1 && $$('.vm-up .vm-stat').every((r) => r.textContent.includes('→')), 'upgrade: every stat row shows before → after');
      const coins0 = H.save.wallet.coins;
      press('Buy', '.vm-up');
      ok(H.save.garage.cars.nib.up.brakes === 1 && H.save.wallet.coins === coins0 - offer.price, `upgrade: bought, ${offer.price} coins spent`);
      ok(toasted('fitted') && toasted(`PR ${offer.pr}`) && log.some((l) => l[0] === 'stinger' && l[1] === 'purchase'), 'upgrade: a toast says what was fitted and the PR change');
      ok(text('.vm-stage__pr').includes(String(M.carRating(H.save, 'nib'))), 'upgrade: the stage PR follows');
      H.save = { ...H.save, wallet: { ...H.save.wallet, coins: 7 } }; ui.refresh();
      const short = M.upgradeOffer(H.save, 'nib', 'brakes');
      ok(btn('Buy', '.vm-up').disabled && text('.vm-up .vm-note').includes(`You need ${(short.price - 7).toLocaleString('en-US')} more coins`), `upgrade: not affordable → disabled and "${text('.vm-up .vm-note').slice(0, 60)}"`);
      H.save = { ...H.save, wallet: { ...H.save.wallet, coins: 900000 } }; ui.refresh();
      for (let i = 0; i < 6 && btn('Buy', '.vm-up'); i++) press('Buy', '.vm-up');
      ok(H.save.garage.cars.nib.up.brakes === M.MAX_LEVEL && !btn('Buy', '.vm-up') && text('.vm-up .vm-note').includes('Top level'), 'upgrade: at the top level the button is gone and the row says so');
    });

    // ---- garage: guided once (02 §12) ----
    await sec('guided once', async () => {
      await reset('first', 'garage');
      await sleep(320);
      ok(!!$('.vl-coach') && text('.vl-coach').includes('Motor') && text('.vm-up__name') === 'Motor', 'first garage visit: the motor is open and its Buy button is pointed at');
      press('Buy', '.vm-up');
      await sleep(320);
      ok(H.save.garage.cars.nib.up.motor === 1 && text('.vm-up__name') === 'Tires' && text('.vl-coach').includes('tires'), 'after the motor the tires are opened and pointed at');
      press('Buy', '.vm-up');
      await sleep(320);
      ok(H.save.garage.cars.nib.up.tires === 1 && !$('.vl-coach'), 'after the tires the guide is over');
      ok(H.save.tutorial.tipsSeen.includes('garage.motor') && H.save.tutorial.tipsSeen.includes('garage.tires'), 'both marks are remembered in the save');
      ui.back(); ui.go('garage');
      await sleep(320);
      ok(!$('.vl-coach'), 'the guide never shows a second time');
    });

    // ---- garage: the stage takes drags ----
    await sec('garage', async () => {
      ui.modes.showroomDrag();
      drag($('.vm-stage'), 60, -10);
      const d = ui.modes.showroomDrag();
      ok(Math.round(d.dx) === 60 && Math.round(d.dy) === -10 && d.active === false && ui.modes.showroomDrag().dx === 0, 'stage: a drag on the free area reaches ui.modes.showroomDrag() once');
      if (app.renderer) {
        ok(log.some((l) => l[0] === 'showroom' && l[1].carId === 'nib' && l[1].paint), 'stage: renderer.showroom got the car and its look');
        ok(!$('.vm-stage__flat'), 'stage: with a showroom there is no flat stand-in over the car');
      } else ok(!!$('.vm-stage__flat svg.vm-car'), 'stage: without a showroom the car is drawn flat');
    });

    // ---- garage: tuning ----
    await sec('garage', async () => {
      await reset('mid', 'garage', { tab: 'tuning' });
      const gearOpen = M.isUnlocked(H.save, 'tuning.gear');
      ok(gearOpen ? !!$('.vm-tune__range') : text('.vm-tune.is-locked').includes('Unlocks when you beat'), 'tuning (mid): locked sliders name the rival that unlocks them');
      await reset('late', 'garage', { tab: 'tuning', slot: 'T2' });
      const car1 = H.save.garage.current;
      ok(text('.vm-setup__mid').includes(M.SLOTS.find((x) => x.slot === 'T2').name), 'tuning: opens on the requested track');
      const before = M.tuneFor(H.save, car1, 'T2').gear;
      $$('.vm-tune .vl-iconbtn').find((b) => b.getAttribute('aria-label').includes('taller')).click();
      ok(M.tuneFor(H.save, car1, 'T2').gear === before + 1 && M.tuneFor(H.save, car1, 'T1').gear === M.tuneFor(H.save, car1, null).gear, 'tuning: one step taller on this track only');
      ok($$('.vm-tune__bars .vm-stat.is-up, .vm-tune__bars .vm-stat.is-down').length >= 2, 'tuning: the bars show what the setup trades');
      ok(M.carRating(H.save, car1) === M.ratingFor(car1, H.save.garage.cars[car1].up), 'tuning: PR does not move');
      press('Reset', '.vm-tab--tuning');
      ok(M.tuneFor(H.save, car1, 'T2').gear === 0 && btn('Reset', '.vm-tab--tuning').disabled, 'tuning: Reset returns to neutral');
    });

    // ---- garage: paint booth ----
    await sec('garage', async () => {
      await reset('mid', 'garage', { tab: 'paint' });
      const booth = M.cosmeticShopView(H.save, { carId: 'nib', kind: 'paint' }).kinds[0].items;
      const sale = booth.find((x) => x.state === 'for_sale' && x.affordable && !x.owned);
      const locked = booth.find((x) => x.state === 'locked' && !x.hidden);
      ok(!!sale && !!locked, 'paint: the mid save has something to buy and something locked');
      if (sale) {
        $(`.vm-sw[data-id="${sale.id}"]`).click();
        ok(text('.vm-pick').includes(sale.name) && !!btn('Buy', '.vm-pick') && text('.vm-stage__pr').includes('Preview'), 'paint: tapping an item previews it and offers Buy with the price');
        const c0 = H.save.wallet.coins;
        press('Buy', '.vm-pick');
        ok(H.save.cosmetics.owned.includes(sale.id) && M.carLook(H.save, 'nib').paint === sale.id && H.save.wallet.coins === c0 - sale.price, 'paint: bought and fitted in one step');
        ok(!text('.vm-stage__pr').includes('Preview') && toasted('bought and fitted'), 'paint: the preview flag clears and a toast confirms');
      }
      if (app.renderer && sale) {
        // an unsaved preview must not stay in the showroom when the garage closes
        const other = M.cosmeticShopView(H.save, { carId: 'nib', kind: 'paint' }).kinds[0].items.find((x) => x.owned && x.id !== M.carLook(H.save, 'nib').paint);
        $(`.vm-sw[data-id="${other.id}"]`).click();
        const shown = () => { for (let i = log.length - 1; i >= 0; i--) if (log[i][0] === 'showroom') return log[i][1]; return {}; };
        ok(shown().paint === other.id && shown().focus === 'paint', 'paint: the showroom gets the preview');
        ui.back();
        ok(shown().paint === M.carLook(H.save, 'nib').paint && shown().focus === null, 'paint: leaving the garage puts the saved look back in the showroom');
        ui.go('garage', { tab: 'paint' });
        await sleep(30);
      }
      if (locked) {
        $(`.vm-sw[data-id="${locked.id}"]`).click();
        ok(text('.vm-pick .vm-note').includes('How to get it') && !btn('Buy', '.vm-pick') && !btn('Fit', '.vm-pick'), `paint: a locked item says how it is earned ("${text('.vm-pick .vm-note').slice(0, 70)}")`);
      }
      H.save = { ...H.save, wallet: { ...H.save.wallet, coins: 3 } }; ui.refresh();
      const pricey = M.cosmeticShopView(H.save, { carId: 'nib', kind: 'paint' }).kinds[0].items.find((x) => x.state === 'for_sale' && !x.owned && x.price > 3);
      if (pricey) { $(`.vm-sw[data-id="${pricey.id}"]`).click(); ok(btn('Buy', '.vm-pick').disabled && text('.vm-pick .vm-note').includes('more coins'), 'paint: not affordable → disabled with the missing amount'); }
    });

    // ---- garage: dealership ----
    await sec('garage', async () => {
      await reset('mid', 'garage', { tab: 'dealer' });
      const rows = M.dealershipView(H.save);
      const lockedCar = rows.find((r) => r.state === 'locked');
      const prize = rows.find((r) => r.state === 'prize');
      const forSale = rows.find((r) => r.state === 'for_sale');
      ok($$('.vm-carcard').length === 10, 'dealer: all ten cars are listed');
      if (lockedCar) { $(`.vm-carcard[data-car="${lockedCar.carId}"]`).click(); ok(/when you beat .+ \(League \d rival\)/.test(text('.vm-deal .vm-note')) && btn('Not on sale yet', '.vm-deal').disabled, `dealer: a locked car names the rival ("${text('.vm-deal .vm-note').slice(0, 80)}")`); }
      if (prize) { $(`.vm-carcard[data-car="${prize.carId}"]`).click(); ok(text('.vm-deal .vm-note').includes('cannot be bought') && text('.vm-deal .vm-note').includes('Beat'), 'dealer: a prize car says it is won, not bought'); }
      if (forSale) {
        $(`.vm-carcard[data-car="${forSale.carId}"]`).click();
        ok(text('.vm-stage__name').toLowerCase().includes(M.carDef(forSale.carId).name.toLowerCase()) && text('.vm-stage__pr').includes('Not owned'), 'dealer: the tapped car goes on the stage');
        ok($$('.vm-deal__cmp .vm-stat').length === 6, 'dealer: six stats against the car you drive');
        if (!forSale.affordable) ok(btn('Buy', '.vm-deal').disabled && text('.vm-deal .vm-note').includes('more coins'), 'dealer: not affordable → the missing amount');
        H.save = { ...H.save, wallet: { ...H.save.wallet, coins: forSale.price + 5 } }; ui.refresh();
        press('Buy', '.vm-deal');
        await sleep(20);
        ok(!!$('.vl-sheet--_confirm') && text('.vl-dialog').includes('cannot be sold'), 'dealer: buying a car asks first');
        press('Buy', '.vl-dialog');
        await sleep(30);
        ok(!!H.save.garage.cars[forSale.carId] && H.save.garage.current === forSale.carId && H.save.wallet.coins === 5, 'dealer: bought, selected, coins spent');
        ok($$('.vm-carchip').some((c) => c.dataset.car === forSale.carId && c.getAttribute('aria-checked') === 'true'), 'dealer: the new car is in the strip and selected');
      }
      await reset('mid', 'garage', { tab: 'mastery' });
      ok($$('.vm-mast__row').length === 5 && /km driven/.test(text('.vm-mast__sub')), 'mastery: five levels and the distance to the next');
    });

    // ---- missions ----
    await sec('missions', async () => {
      await reset('mid', 'missions');
      ok($$('.vm-mission').length === 3 && $$('.vm-mission.is-done').length === 1 && $$('.vm-week__day').length === 7, 'missions: three cards, one paid, and the 7-day cycle');
      const ids0 = H.save.missions.slots.map((x) => x.tpl).join();
      press('Swap', '.vm-mission:not(.is-done)');
      await sleep(20);
      // FIX(review-ui) R2-UI-14: a mission with progress asks before the swap throws it away
      if ($('.vl-sheet--_confirm')) {
        ok(text('.vl-dialog').includes('is lost') && H.save.missions.slots.map((x) => x.tpl).join() === ids0, 'missions: a swap that loses progress asks first');
        press('Swap', '.vl-dialog');
        await sleep(30);
      }
      ok(H.save.missions.slots.map((x) => x.tpl).join() !== ids0 && !btn('Swap') && toasted('Mission swapped'), 'missions: the free swap replaces one mission and is then used');
    });

    // ---- daily ----
    await sec('daily', async () => {
      await reset('mid', 'daily');
      await sleep(200);
      const a0 = H.save.daily.records[TODAY].attempts;
      ok($$('.vm-tier').length === 3 && !!btn(`Try ${a0 + 1}`) && !!btn('Share'), 'daily: three tiers, Try n and Share after a finish');
      press(`Try ${a0 + 1}`);
      await sleep(320);
      ok(lastStart() && lastStart().kind === 'daily' && lastStart().dayKey === TODAY && H.save.daily.records[TODAY].attempts === a0 + 1, 'daily: Start counts the try and hands { kind: daily, dayKey } to the app');
      hudBtn('Finish: gold').click();
      await sleep(60); finishResults(); await sleep(30);
      ok(!!$('.vm-respanel--daily') && text('.vm-respanel--daily').includes('Gold') && H.save.daily.records[TODAY].tier === 3, 'daily: the results screen has the Daily block with the tier');
      press('Share', '.vm-respanel--daily');
      await sleep(120);
      ok(toasted('Result copied') || !!$('.vl-sheet--shareManual'), 'daily: Share copies the result or opens the copy-by-hand sheet');
      if ($('.vl-sheet--shareManual')) { ok($('.vm-sharebox').value.includes('Voltline Daily'), 'daily: the share text is the 03 §6.4 block'); ui.closeSheet(); }
    });

    // ---- ranked ----
    await sec('ranked', async () => {
      await reset('mid', 'ranked');
      const card = M.rankedCard(H.save, TODAY, H.save.garage.current);
      ok($$('.vm-rgrid__row').length === card.fieldSize && $$('.vm-rdelta > li').length === card.fieldSize && !!$('.vm-rgrid__row.is-me'), 'ranked: the card shows the whole grid and the rating change for every position');
      $$('.vl-tab').find((b) => b.dataset.id === 'standings').click();
      ok($$('.vm-stand__row').length === 25 && $$('.vm-stand__row.is-me').length === 1, 'ranked: 25 rows of standings with the player');
      $$('.vl-tab').find((b) => b.dataset.id === 'race').click();
      const r0 = H.save.ranked.rating;
      press('Start ranked race');
      await sleep(320);
      ok(lastStart() && lastStart().kind === 'ranked' && lastStart().carId === H.save.garage.current, 'ranked: Start hands { kind: ranked, carId } to the app');
      ui.pause();
      await sleep(30);
      const lastDelta = card.deltaByPos[card.deltaByPos.length - 1];
      ok(!!$('.vm-rpause') && !btn('Restart', '.vl-sheet--pause') && !!btn('Forfeit', '.vl-sheet--pause') && text('.vm-rpause .vm-note').includes(String(Math.abs(lastDelta))),
        `ranked pause: no Restart, and Forfeit names the stake (${text('.vm-rpause .vm-note').slice(0, 80)})`);
      press('Resume', '.vl-sheet--pause');
      ok(!$('.vl-sheet--pause') && log.some((l) => l[0] === 'resumeRace') && ui.mode === 'race', 'ranked pause: Resume goes back to the race');
      hudBtn('Finish: win').click();
      await sleep(60); finishResults(); await sleep(60);
      ok(!!$('.vm-respanel--ranked') && H.save.ranked.rating === r0 + card.deltaByPos[0] && text('.vm-rk__delta').includes(String(card.deltaByPos[0])), `ranked: a win moves the rating by the promised ${card.deltaByPos[0]}`);
      ok($$('.vm-rk__chip').length === card.opponents.length && !btn('Retry', '.vl-res__foot'), 'ranked: one chip per opponent, and no Retry');
    });

    // ---- ranked: forfeit from the pause sheet ----
    await sec('ranked forfeit', async () => {
      await reset('mid', 'ranked');
      const card = M.rankedCard(H.save, TODAY, H.save.garage.current);
      const r0 = H.save.ranked.rating;
      const n0 = H.save.ranked.races;
      press('Start ranked race');
      await sleep(320);
      ui.pause();
      await sleep(30);
      press('Forfeit', '.vl-sheet--pause');
      await sleep(30);
      ok(!!$('.vl-sheet--_confirm') && text('.vl-dialog').includes('last place'), 'forfeit asks first and says what it costs');
      press('Forfeit', '.vl-dialog');
      await sleep(60);
      const last = card.deltaByPos[card.deltaByPos.length - 1];
      ok(H.save.ranked.rating === r0 + last && H.save.ranked.races === n0 + 1 && log.some((l) => l[0] === 'forfeitRace'), `forfeit: last place is applied (${last}) and the race is used up`);
      ok(ui.mode === 'menu' && ui.current().name === 'ranked' && !!$('.vm-rk__notice') && text('.vm-rk__notice').includes('Forfeit'), 'forfeit: back on the ladder with the Forfeit panel and its chips');
    });

    // ---- ghosts ----
    await sec('ghosts', async () => {
      await reset('mid', 'ghosts');
      ok($$('.vm-grow').length === 2 && $$('.vm-mylap').length === 1, 'ghosts: two received challenges and one own lap');
      const field = $('.vm-paste .vl-input');
      field.value = 'not a link at all'; field.dispatchEvent(new Event('input', { bubbles: true }));
      press('Open', '.vm-paste');
      ok(toasted('Challenge not opened') && !$('.vl-sheet--ghostCard'), 'ghosts: a bad paste is refused in words');
      field.value = `https://voltline.example/#g=${GH.friendT6.payload}`; field.dispatchEvent(new Event('input', { bubbles: true }));
      press('Open', '.vm-paste');
      await sleep(30);
      const t6open = M.leagueUnlocked(H.save, M.SLOTS.find((x) => x.slot === 'T6').league);
      ok(!!$('.vl-sheet--ghostCard') && text('.vm-gcard').includes('Okonkwo-Baptiste') && ui.modes.ghosts.rx().some((x) => x.id === GH.friendT6.id), `ghosts: a pasted link is stored and its card opens (T6 open: ${t6open})`);
      ui.closeSheet();
      $$('.vm-grow')[1].click();
      await sleep(30);
      ok(!!$('.vl-sheet--ghostCard') && !!btn('Race', '.vm-gcard'), 'ghosts: a received challenge opens its card');
      const up = $$('.vm-gcard__trow .vl-iconbtn').find((b) => b.getAttribute('aria-label') === 'Gear ratio: one step up');
      if (up) up.click();
      ok(!up || text('.vm-gcard__trow').includes('The sender used 0'), 'ghosts: the receiver can move an unlocked tuning slider, and the card says what the sender used');
      press('Race', '.vm-gcard');
      await sleep(320);
      ok(lastStart() && lastStart().kind === 'ghost' && !!lastStart().payload && lastStart().tune && lastStart().tune.gear === (up ? 1 : 0) && lastStart().tune.magnet === 0,
        'ghosts: Race hands { kind: ghost, id, payload, tune } to the app');
      const linkId = lastStart().id;
      hudBtn('Finish: win').click();
      await sleep(60); finishResults(); await sleep(30);
      ok(!!$('.vm-respanel--ghost.is-won') && !!btn('Send it back') && H.save.ghostLinks.beaten.includes(linkId), 'ghosts: a win shows "Send it back" and is remembered');
      press('Send it back');
      await sleep(150);
      // FIX(review-ui) R1-UI-16: the first share by a player still called "Player" asks for a driver name first
      const askedName = !!$('.vl-sheet--driverName');
      if (askedName) { press('Skip', '.vl-sheet--driverName'); await sleep(150); }
      ok(!askedName || H.save.profile.name === 'Player', 'ghosts: a driver name is asked for only while the profile has the default one');
      // the shared link carries the player's current name (R1-UI-16): the canned reply was made as "Mara"
      const r0 = __ghost.decode(GH.replyT1.payload);
      const sentId = r0.ghost.name === H.save.profile.name ? GH.replyT1.id : __ghost.decode(__ghost.encode({ ...r0.ghost, name: H.save.profile.name }).payload).id;
      ok(H.save.ghostLinks.created.includes(sentId) && (toasted('Challenge link copied') || !!$('.vl-sheet--shareManual')), 'ghosts: sending it back marks the reply as made here and shares it');
      if ($('.vl-sheet--shareManual')) { ok($('.vm-sharebox').value.includes('#g='), 'ghosts: the link is in the copy-by-hand sheet'); ui.closeSheet(); }
    });

    // ---- time attack ----
    await sec('time attack', async () => {
      await reset('mid', 'timeAttack');
      ok($$('.vm-tarow').length >= 11 && $$('.vm-tarow.is-locked').every((r) => /Opens with League|needs its licence|own no class/.test(r.textContent)), 'time attack: every track is listed; locked rows say why');
      $('.vm-tarow[data-slot="T1"]').click();
      await sleep(30);
      ok(!!$('.vl-sheet--taCard') && $$('.vm-ghostpick .vm-opts').length === 2, 'time attack: the card has two ghost slots');
      $$('.vm-ghostpick .vm-opts')[1].querySelectorAll('.vm-opt')[4].click();
      ok(ui.settings().taGhosts['T1:C'].b === 'gold', 'time attack: the ghost choice is remembered per track and class');
      press('Start', '.vm-tacard');
      await sleep(320);
      ok(lastStart() && lastStart().kind === 'timeAttack' && lastStart().slotKey === 'T1' && lastStart().ghosts.a === 'pb' && lastStart().ghosts.b === 'gold', 'time attack: Start hands the track, class, car and both ghosts to the app');
      hudBtn('Finish: gold').click();
      await sleep(60); finishResults(); await sleep(30);
      ok(!!$('.vm-respanel--share') && !!btn('Share lap'), 'time attack: the results offer the best lap as a challenge');
    });

    // ---- versus ----
    await sec('versus', async () => {
      await reset('mid', 'versus');
      $$('.vl-seg__opt').find((b) => b.textContent.includes('Single')).click();
      press('Start', '.vm-foot');
      await sleep(320);
      ok(lastStart() && lastStart().kind === 'versus' && lastStart().setup.series === 1 && ui.current().name === 'versusReady', 'versus: Start hands the setup over and the READY screen shows');
      const pads = $$('.vm-vs__pad');
      pads[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 11 }));
      await sleep(950);
      ok(ui.current().name === 'versusReady' && pads[0].classList.contains('is-ready'), 'versus: one player holding is not enough');
      pads[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 12 }));
      await sleep(1000);
      ok(log.some((l) => l[0] === 'versusReady' && l[1] === true) && ui.mode === 'race', 'versus: both halves held for 0.8 s starts the race');
      ui.modes.versusPause(1);
      await sleep(30);
      ok(!!$('.vm-vpause.is-p2') && text('.vm-vpause').includes('Paused by player 2') && !!btn('End series', '.vm-vpause'), 'versus pause: the sheet is for the player who paused');
      const votes = $$('.vm-vpause__vote .vl-btn');
      votes[0].click();
      ok(votes[0].getAttribute('aria-pressed') === 'true' && !log.some((l) => l[0] === 'restartRace') && !!$('.vm-vpause'), 'versus pause: one player alone cannot restart the race');
      press('Resume', '.vm-vpause');
      ok(!$('.vm-vpause') && ui.mode === 'race', 'versus pause: Resume goes back to the race');
      hudBtn('Player 2 wins').click();
      await sleep(60);
      // FIX(review-ui) R2-UI-13: a single race reads Won / Lost, not Series won / lost
      ok(ui.current().name === 'versusResult' && text('.vm-vs__half--p2 .vm-vs__verdict').includes('Won') && text('.vm-vs__half--p1 .vm-vs__verdict').includes('Lost') && !text('.vm-vs__half--p2 .vm-vs__verdict').includes('Series') && H.save.versus.p2Wins === 2, 'versus: the result is drawn for each player and the series is committed once');
      press('Change setup');
      await sleep(30);
      ok(ui.current().name === 'versus' && log.some((l) => l[0] === 'versusResult' && l[1] === 'setup'), 'versus: Change setup returns to the setup screen');
    });

    // ---- achievements, profile ----
    await sec('achievements, profile', async () => {
      await reset('late', 'achievements');
      ok($$('.vm-ach__row').length === 45, 'awards: 45 rows');
      $$('.vl-tab').find((b) => b.dataset.id === 'close').click();
      ok($$('.vm-ach__row').length > 0 && $$('.vm-ach__row').length <= 12 && $$('.vm-ach__row.is-done').length === 0, 'awards: Closest lists unfinished awards only');
      await reset('mid', 'profile');
      const nameIn = $('.vm-prof__id .vl-input');
      nameIn.value = 'Volta'; nameIn.dispatchEvent(new Event('input', { bubbles: true }));
      press('Save', '.vm-prof__name');
      ok(H.save.profile.name === 'Volta', 'profile: the name is changed');
      const exported = M.exportSave(H.save);
      press('Export save');
      await sleep(150);
      ok(toasted('Save copied') || !!$('.vl-sheet--shareManual'), 'profile: Export copies the save or shows it for copying by hand');
      if ($('.vl-sheet--shareManual')) ui.closeSheet();
      press('Import save');
      await sleep(30);
      const area = $('.vm-import textarea');
      area.value = 'VL1.garbage'; area.dispatchEvent(new Event('input', { bubbles: true }));
      ok(btn('Import', '.vm-import').disabled && !!$('.vm-import .vm-note.is-bad'), 'profile: a damaged save text is refused in words');
      const other = M.exportSave(buildStateA('late'));
      area.value = other; area.dispatchEvent(new Event('input', { bubbles: true }));
      ok(!btn('Import', '.vm-import').disabled && text('.vm-import__cmp').includes('stars'), 'profile: a valid save is previewed against the current one');
      press('Import', '.vm-import');
      await sleep(30);
      ok(!!$('.vl-sheet--_confirm'), 'profile: Import asks before replacing');
      press('Replace', '.vl-dialog:not(.vm-import)');
      await sleep(40);
      ok(M.totalStars(H.save) >= 141 && log.some((l) => l[0] === 'importSave' && l[1] === true) && toasted('Save imported'), 'profile: the save is replaced through the app');
      press('Reset progress');
      await sleep(30); press('Reset', '.vl-dialog');
      await sleep(30); press('Yes, erase progress', '.vl-dialog');
      await sleep(60);
      ok(M.totalStars(H.save) === 0 && ui.current().name === 'title' && exported.length > 100, 'profile: reset asks twice, then starts over at the title');
    });

    ui.toasts.push = push0;
    ui.toasts.clear();
    endFakeRace();
    ui.setSettings({ reduceMotion: false, taGhosts: {} });
    H.save = buildState('first');
    ui.showHome();
    return { pass, fail: failed.length, failed };
  }

  /** What a screenshot run should visit: [name, screen, params, scrollToEnd]. */
  function shotlist() {
    return modeCases().map(([screen, p]) => ({ name: `${screen}${p ? `-${Object.values(p).join('-')}` : ''}`, screen, params: p || {} }));
  }

  return { isModeSpec, modeRaceButtons, openMode, modResults, maudit, modecheck, shotlist, probesB, resetVersus: () => { versusRun = null; } };
}
