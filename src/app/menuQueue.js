// Voltline app — work that waits for the menus. Some things must never land over a live race (a challenge link that
// arrives as a fragment change opens a sheet, R2-APP-04; the "Update downloaded" toast plays a sound, R2-APP-11):
// they run at once when the menus are up, otherwise at the first `flush()` after the race (main.js flushes from the
// display loop). No DOM: the page state is read through the two functions given.

/**
 * Create the queue.
 * @param {{ live: () => boolean, screen: () => (string|null) }} o live: a race with the player in it is on stage
 *   (paused or not); screen: the name of the top menu screen (null before the first one)
 * @returns {{ whenMenus: (key: string, fn: () => void, opts?: { overResults?: boolean }) => boolean,
 *   flush: () => void, readonly size: number }}
 */
export function createMenuQueue(o) {
  const jobs = new Map();                      // key → { fn, overResults }; a later job with the same key replaces it
  const ready = (overResults) => {
    if (o.live()) return false;
    const name = o.screen();
    return !!name && (overResults || name !== 'results');
  };
  const run = (fn) => { try { fn(); } catch (e) { console.error(e); } };
  return {
    /**
     * Run `fn` now if the menus are up, else once they are.
     * @param {string} key one job per key (the newest wins)
     * @param {() => void} fn
     * @param {{ overResults?: boolean }} [opts] overResults: the results screen counts as menus (a toast may show
     *   there; a sheet should wait for the next screen)
     * @returns {boolean} true when it ran now
     */
    whenMenus(key, fn, opts = {}) {
      const overResults = !!opts.overResults;
      if (ready(overResults)) {
        jobs.delete(key);
        run(fn);
        return true;
      }
      jobs.set(key, { fn, overResults });
      return false;
    },
    /** Run every waiting job whose moment has come. @returns {void} */
    flush() {
      if (!jobs.size) return;
      for (const [key, job] of [...jobs]) {
        if (!ready(job.overResults)) continue;
        jobs.delete(key);
        run(job.fn);
      }
    },
    /** @returns {number} jobs waiting */
    get size() { return jobs.size; },
  };
}
