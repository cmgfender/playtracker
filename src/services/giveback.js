// Memory given back when nobody is using the server. Working out the pages of a big library takes a
// few hundred MB for a moment, and V8 keeps what it once took until it needs to collect again, which
// a quiet server never does: with 45 MB in use it went on holding 250. Once it has been quiet for a
// while this collects once, in the way that hands the emptied pages back to the system.
//
// It needs node's --expose-gc (the image and `npm start` pass it); without it nothing is done.

import { trimTitleCaches } from './titles.js';

const MB = 1048576;
// (asked for this way because the iPhone app's engine, which bundles this file, has no node:v8)
const total = () => process.getBuiltinModule('node:v8').getHeapStatistics().total_heap_size;

export class GiveBack {
  /**
   * idle: whether nothing is being answered, prepared or synced right now.
   * lastRequest: when a request last came in or was answered (ms).
   * quiet: how long it must have been so. every: how often to look. apart: the least time between two.
   * grown: how much the heap must have grown since the last time (the pause is not worth less).
   */
  constructor({ idle, lastRequest, log, gc = globalThis.gc, heap = total, quiet = 5000, every = 2500, apart = 60_000, grown = 24 * MB }) {
    Object.assign(this, { idle, lastRequest, log, gc, heap, quiet, every, apart, grown });
    this.at = -Infinity; // when it last collected, and what the heap held after
    this.left = 0;
  }

  start() {
    if (this.timer || typeof this.gc !== 'function') return;
    this.timer = setInterval(() => this.tick(), this.every);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  tick(now = Date.now()) {
    if (now - this.at < this.apart || now - this.lastRequest() < this.quiet || !this.idle()) return false;
    const before = this.heap();
    if (before - this.left < this.grown) return false;
    const t0 = performance.now();
    trimTitleCaches();
    // (last-resort: the empty pages go back to the system, where a plain collection keeps them for later)
    this.gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
    this.at = now;
    this.left = this.heap();
    this.log?.debug?.(`Gave back ${Math.round((before - this.left) / MB)} MB of memory in ${Math.round(performance.now() - t0)} ms`);
    return true;
  }
}
