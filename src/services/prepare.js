// Pages prepared again after a change. Every cached answer is dropped by a write (a sync, an edit),
// so the first visit after one computes the page afresh: a second or more for the Apple TV's
// showcase or Home's milestones on a big library. This keeps a short list of the reads that were
// slow to compute and were asked for lately, and once the data has settled and nobody is waiting on
// the server, asks them again itself, one at a time, so the next visit finds them ready.
//
// Only GETs are replayed, only ones a client really made, and only their JSON answers (no exports,
// backups, sign-ins or outside lookups). A replay is the same call the client would make: same
// handler, same query, same cache keys.

import { dataVersion } from './stats.js';
import { flushRollups } from './rollup.js';
import { plannerStats } from '../db.js';
import { nextTurn } from './turns.js';
import { hasRoom } from './small.js';

/** Thrown inside a replayed read to stop it: somebody is waiting, or the data changed. */
class GiveWay extends Error {}

/** Reads never replayed: streams and files, credentials, the server's own state, lookups elsewhere. */
const NEVER = /^\/api\/v1\/(export|backup|backups|logs|system|health|auth|platforms|pair|tokens|igdb|yamtrack|gametrack|reporting|syncs|accounts|settings|now-playing|timer|changes)(\/|$)/;

export class Prepare {
  /**
   * minMs: a read is worth preparing when it took at least this long to answer (cold).
   * keep: how many reads are kept (the most recently asked). maxAge: forgotten when not asked for this long.
   * settle: the data must hold still, and the server be idle, this long before preparing starts.
   * warm: work every page shares, done after the kept reads (so a page not asked for lately, such as
   * a game opened for the first time, still finds most of its answer ready).
   */
  constructor({ db, router, log, minMs = 40, keep = 16, maxAge = 2 * 86_400_000, settle = 2000, every = 3000, warm = [] }) {
    Object.assign(this, { db, router, log, minMs, keep, maxAge, settle, every, warm });
    this.reads = new Map(); // path + query -> { at: last asked (ms), cost: the longest it took to answer (ms) }
    this.busy = 0; // requests being answered right now
    this.lastRequest = 0;
    this.arrived = 0; // requests so far, and when the last one came in
    this.arrivedAt = 0;
    this.prepared = null; // the data version the list was last prepared for
    this.seen = null; // the data version last seen, and when it changed
    this.seenAt = 0;
    this.running = false;
    this.stats = { runs: 0, answers: 0, ms: 0 };
  }

  start() {
    if (this.timer) return;
    // (with work to warm, the first quiet moment after starting prepares it too)
    this.prepared = this.warm.length ? null : dataVersion(this.db);
    this.timer = setInterval(() => { this.tick().catch((e) => this.log?.warn?.(`Preparing pages failed: ${e.message}`)); }, this.every);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  /** A request began (busy) or ended. */
  begin() { this.busy++; this.arrived++; this.lastRequest = this.arrivedAt = Date.now(); }
  end() { this.busy = Math.max(0, this.busy - 1); this.lastRequest = Date.now(); }

  /**
   * The pause between the parts of a long answer a client is waiting for (services/turns.js): a page
   * being opened asks for some fifty things in a row, and would otherwise wait for one more part in
   * each gap between them. So the long answer holds until nothing new has come in for a moment, but
   * never more than `most` ms in all. An answer that was ready (its parts took no time) never waits,
   * and one whose parts have come to less than `long` ms so far only lets the others in: waiting for
   * quiet would take longer than all of the work. Nor does one wait when memory is too short for two.
   */
  holdBack({ quiet = 150, most = 3000, long = 250 } = {}) {
    let left = most; let spent = 0;
    return async (took = 0) => {
      spent += took;
      if (took < 20 || !hasRoom()) return;
      await nextTurn();
      if (spent < long) return;
      while (left > 0 && Date.now() - this.arrivedAt < quiet) {
        await new Promise((r) => { setTimeout(r, 25); });
        left -= 25;
      }
    };
  }

  /** A GET answered with JSON in `ms`: kept when it was slow to make, or is already kept (asked again). */
  note(pathAndQuery, ms) {
    const path = pathAndQuery.split('?')[0];
    if (NEVER.test(path) || !path.startsWith('/api/v1/')) return;
    if (ms < this.minMs && !this.reads.has(pathAndQuery)) return;
    const cost = Math.max(ms, this.reads.get(pathAndQuery)?.cost || 0);
    this.reads.delete(pathAndQuery); // re-inserted: the map is kept in the order they were last asked
    this.reads.set(pathAndQuery, { at: Date.now(), cost });
    while (this.reads.size > this.keep) this.reads.delete(this.reads.keys().next().value);
  }

  /** Every few seconds: prepare when the data changed, has since held still, and nothing is being asked. */
  async tick(now = Date.now()) {
    if (this.running) return false;
    const ver = dataVersion(this.db);
    if (ver !== this.seen) { this.seen = ver; this.seenAt = now; }
    if (ver === this.prepared) return false;
    if (now - this.seenAt < this.settle || this.busy || now - this.lastRequest < this.settle) return false;
    return this.run();
  }

  /**
   * Ask every kept read again, the quickest first: Home and the library are ready before the seconds
   * the TV's showcase takes. Stops early when a request or a write comes in, also between the parts of
   * a long read (services/turns.js); the parts already done stay ready.
   */
  async run() {
    if (this.running) return false;
    this.running = true;
    const t0 = Date.now();
    let n = 0;
    try {
      flushRollups(this.db);
      // the planner's statistics, refreshed where the change grew or shrank a table a lot
      plannerStats(this.db);
      const start = dataVersion(this.db);
      const cutoff = Date.now() - this.maxAge;
      // let a request that arrived meanwhile go first: it is answered, and preparing waits for quiet again
      // (a page being opened has gaps between its requests: any that came in since the start stops it)
      const arrived = this.arrived;
      const pause = async () => {
        await nextTurn();
        if (this.busy || this.arrived !== arrived || dataVersion(this.db) !== start) throw new GiveWay();
      };
      for (const [url, { at }] of [...this.reads].reverse().sort((a, b) => a[1].cost - b[1].cost)) {
        if (at < cutoff) { this.reads.delete(url); continue; }
        await pause();
        if (await this.ask(url, pause)) n++;
      }
      for (const w of this.warm) {
        await pause();
        try { w(this.db); } catch (e) { this.log?.warn?.(`Preparing pages failed: ${e.message}`); }
      }
      // (a read that wrote something would change the version: it is what was prepared for, not a new change)
      this.prepared = dataVersion(this.db);
      return true;
    } catch (e) {
      if (e instanceof GiveWay) return false;
      throw e;
    } finally {
      this.running = false;
      if (n) { this.stats.runs++; this.stats.answers += n; this.stats.ms += Date.now() - t0; }
    }
  }

  async ask(url, pause) {
    const u = new URL(url, 'http://localhost');
    let m;
    try { m = this.router.match('GET', u.pathname); } catch { m = null; }
    if (!m?.route || m.methodNotAllowed) { this.reads.delete(url); return false; }
    const refuse = () => { throw new Error('not a JSON read'); };
    const ctx = {
      req: { method: 'GET', url, headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res: null,
      params: m.params, query: Object.fromEntries(u.searchParams), cookies: {}, auth: { ok: true, via: 'prepare' }, body: {}, rawBody: '', rawType: null,
      setCookie: refuse, stream: refuse, sendRaw: refuse, pause,
    };
    try {
      await m.route.handler(ctx);
      return true;
    } catch (e) {
      if (e instanceof GiveWay) throw e;
      this.reads.delete(url); // it failed (or was not a plain read): not asked again
      return false;
    }
  }
}
