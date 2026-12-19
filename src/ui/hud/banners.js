// Voltline HUD — banner logic (03-competitive.md §8.1, §8.4–8.6): which message is on screen, for how long, and
// what replaces what. Pure (no DOM); the view only copies `main` and `note` to the screen when their `seq`
// changes. The clock is the sim time of the snapshot, so banners freeze with a paused race.
//
//   main   the big centre line: countdown, GO, FINAL LAP, the lap time at the line, PASSED <name>, the finish stamp
//   note   the smaller line under it: launch call, "<name> passes you", "+1 (off track)", "−2 places", "OUT: <name>"

import { fmtLap, fmtDelta, ordinal, fmtInt } from './format.js';
import { medalOf, MEDAL_KEYS } from './timing.js';

/** Durations in seconds (03 §8). */
export const BANNER_T = Object.freeze({
  count: 1.02, go: 0.8, launch: 0.9, passed: 1.2, passedMerge: 0.6, passesYou: 1.0, offTrack: 1.0, places: 1.2,
  finalLap: 1.5, out: 1.5, lap: 2.2, medal: 2.0, level: 1.4, custom: 1.6,
});

const PRIO = { count: 6, go: 6, finish: 9, medal: 4, finalLap: 3, lap: 2, passed: 2, level: 2, custom: 3 };

function slot() {
  return { seq: 0, kind: '', text: '', sub: '', tone: '', t0: 0, t1: 0, prio: 0, sticky: false };
}

function put(s, now, kind, text, sub, tone, dur, prio, sticky) {
  s.seq++;
  s.kind = kind;
  s.text = text;
  s.sub = sub || '';
  s.tone = tone || '';
  s.t0 = now;
  s.t1 = now + dur;
  s.prio = prio || 0;
  s.sticky = !!sticky;
}

function clear(s) {
  if (s.kind === '') return;
  s.seq++;
  s.kind = '';
  s.text = '';
  s.sub = '';
  s.tone = '';
  s.prio = 0;
  s.sticky = false;
}

/**
 * Create the banner state of one player's view.
 * @param {{ me: number, mode: string, name: (carIndex: number) => string, indexOf: (carId: string) => number,
 *   medals?: object|null, pb?: number, lone?: boolean }} ctx
 *   me: car index of this view's player; name(ci): display name; indexOf(id): car index of an id;
 *   medals: Time Attack thresholds; pb: stored best lap in seconds (0 = none); lone: a race with one car
 * @returns {{ feed: (cur: object, events: object[]) => void, show: (o: object) => void,
 *   main: object, note: object, finished: () => boolean }}
 *   feed: once per frame with the snapshot and the events drained since the last call;
 *   show({ text, sub, tone, duration, note }): a message from the session ("GHOST BEATEN", "PHOTO FINISH");
 *   main / note: `{ seq, kind, text, sub, tone }` (kind '' = nothing shown)
 */
export function createBanners(ctx) {
  const main = slot();
  const note = slot();
  const me = ctx.me;
  const mode = ctx.mode;
  const timed = mode === 'EDGE' || mode === 'RUSH';
  let now = -1e9;
  let passCount = 0;
  let passT = -1e9;
  let posAtDeslot = 0;
  let finalLapShown = false;
  let bestLap = ctx.pb > 0 ? ctx.pb : 0;
  let medalBest = medalOf(bestLap, ctx.medals);
  let done = false;
  let lastPos = 0;

  const upper = (ci) => String(ctx.name(ci) || '').toUpperCase();

  function setMain(kind, text, sub, tone, dur, sticky) {
    const prio = PRIO[kind] || 1;
    if (main.kind !== '' && (main.sticky || (now < main.t1 && main.prio > prio))) return false;
    put(main, now, kind, text, sub, tone, dur, prio, sticky);
    return true;
  }

  function setNote(kind, text, tone, dur) {
    put(note, now, kind, text, '', tone, dur, 1, false);
  }

  function finishStamp(cur) {
    if (done) return;
    done = true;
    const c = cur.cars[me];
    main.sticky = false;
    main.prio = 0;
    // a one-car drive (the shakedown) has no place to stamp: FINISH and the best lap, as Time Attack (R2-UI-11)
    if (mode === 'TA' || ctx.lone) {
      setMain('finish', 'FINISH', c.bestLap > 0 ? `BEST ${fmtLap(c.bestLap).trim()}` : '', 'volt', 1e9, true);
    } else if (mode === 'EDGE') {
      setMain('finish', 'TIME', cur.edge ? `${fmtInt(cur.edge.score)} PTS` : '', 'volt', 1e9, true);
    } else if (mode === 'RUSH') {
      setMain('finish', 'TIME', cur.rush ? `${cur.rush.count} PASSED` : '', 'volt', 1e9, true);
    } else {
      setMain('finish', `${c.pos}${ordinal(c.pos)}`, 'FINISH', c.pos === 1 ? 'volt' : 'plain', 1e9, true);
    }
  }

  function feed(cur, events) {
    now = cur.time;
    const car = cur.cars[me];
    let lapEvt = null;
    let finalNow = false;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      switch (e.type) {
        case 'countdown':
          setMain('count', String(e.n), '', e.n === 1 ? 'amber' : 'red', BANNER_T.count);
          break;
        case 'go':
          main.prio = 0;
          setMain('go', 'GO', '', 'green', BANNER_T.go);
          break;
        case 'launch':
          if (e.ci === me) {
            if (e.kind === 'PERFECT') setNote('launch', 'PERFECT LAUNCH +10', 'green', BANNER_T.launch);
            else if (e.kind === 'HELD') setNote('launch', 'WHEELSPIN', 'amber', BANNER_T.launch);
          }
          break;
        case 'overtake': {
          const by = ctx.indexOf(e.by);
          const of = ctx.indexOf(e.of);
          if (by === me) {
            if (now - passT <= BANNER_T.passedMerge && main.kind === 'passed') passCount++; else passCount = 1;
            passT = now;
            const text = passCount > 1 ? `PASSED ${passCount} CARS` : `PASSED ${upper(of)}`;
            if (main.kind === 'passed') main.prio = 0;
            setMain('passed', text, '', 'green', BANNER_T.passed);
          } else if (of === me) {
            setNote('passesYou', `${upper(by)} PASSES YOU`, 'red', BANNER_T.passesYou);
          }
          break;
        }
        case 'deslot':
          if (e.ci === me) {
            posAtDeslot = car.pos;
            setNote('deslot', e.cause === 'bump' ? 'KNOCKED OFF' : 'DESLOTTED', 'red', cur.deslotTime > 0 ? cur.deslotTime : 1.8);
          }
          break;
        case 'reslot':
          if (e.ci === me && posAtDeslot > 0) {
            const lost = car.pos - posAtDeslot;
            if (lost > 0) setNote('places', `−${lost} PLACE${lost > 1 ? 'S' : ''}`, 'red', BANNER_T.places);
            else if (note.kind === 'deslot') clear(note);
            posAtDeslot = 0;
          }
          break;
        case 'finalLap':
          if (!finalLapShown) {
            finalLapShown = true;
            finalNow = true;
          }
          break;
        case 'lap':
          if (e.ci === me) lapEvt = e;
          break;
        case 'eliminated':
          if (e.ci === me) {
            done = true;
            main.sticky = false;
            main.prio = 0;
            setMain('finish', 'OUT', `${e.pos}${ordinal(e.pos)}`, 'red', 1e9, true);
          } else {
            setNote('out', `OUT: ${upper(e.ci)}`, 'red', BANNER_T.out);
          }
          break;
        case 'finish':
          if (e.ci === me) finishStamp(cur);
          break;
        case 'rushPass':
          if (e.level > 0 && e.count % 4 === 0) setMain('level', `LEVEL ${e.level + 1}`, 'TRAFFIC SPEEDS UP', 'amber', BANNER_T.level);
          break;
        default:
      }
    }

    // A place gained from a car that is off the track is not an overtake (01 §13.2): say so (03 §8.4).
    if (lastPos > 0 && car.pos < lastPos && cur.state === 'RUNNING' && !cur.rush) {
      const behind = cur.order[car.pos];
      if (behind !== undefined && cur.cars[behind].mode === 'DESLOTTED') {
        setNote('offTrack', `+${lastPos - car.pos} (OFF TRACK: ${upper(behind)})`, 'arc', BANNER_T.offTrack);
      }
    }
    lastPos = car.pos;

    // The line: lap time with the change against the best so far, the medal it earned, FINAL LAP.
    // (The sim's emit() overwrites `lap.time` with the tick time, so the lap time is read from the snapshot.)
    if (lapEvt && !lapEvt.outLap && !done && !car.finished && !timed && car.lastLap > 0) {
      const t = car.lastLap;
      const d = bestLap > 0 ? t - bestLap : null;
      const isBest = bestLap === 0 || t < bestLap;
      let sub = d === null ? '' : fmtDelta(d);
      if (lapEvt.clean) sub = sub ? `${sub}  CLEAN +10` : 'CLEAN +10';
      const medal = medalOf(t, ctx.medals);
      if (medal > medalBest) {
        medalBest = medal;
        setMain('medal', `${MEDAL_KEYS[medal].toUpperCase()} MEDAL`, fmtLap(t).trim(), `medal${medal}`, BANNER_T.medal);
      } else if (finalNow) {
        setMain('finalLap', 'FINAL LAP', `${fmtLap(t).trim()}${d === null ? '' : `  ${fmtDelta(d)}`}`, 'amber', BANNER_T.finalLap);
        finalNow = false;
      } else {
        setMain('lap', fmtLap(t).trim(), sub, isBest && d !== null ? 'green' : 'plain', BANNER_T.lap);
      }
      if (isBest) bestLap = t;
    }
    if (finalNow && !done) setMain('finalLap', 'FINAL LAP', '', 'amber', BANNER_T.finalLap);

    // A clock-limited mode ends without a line crossing.
    if (!done && car.finished) finishStamp(cur);

    if (main.kind !== '' && !main.sticky && now >= main.t1) clear(main);
    if (note.kind !== '' && now >= note.t1) clear(note);
  }

  function show(o) {
    const dur = o.duration > 0 ? o.duration : BANNER_T.custom;
    if (o.note) setNote('custom', String(o.text || '').toUpperCase(), o.tone || 'arc', dur);
    else setMain('custom', String(o.text || '').toUpperCase(), String(o.sub || '').toUpperCase(), o.tone || 'volt', dur);
  }

  return { feed, show, main, note, finished: () => done };
}
