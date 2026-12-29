// Is this a server with very little memory (`node --max-old-space-size=64`, or a small container or
// machine: start.sh)? It has no room for the answers of every page at once, nor for much beside them.

const heap = typeof process !== 'undefined' ? process.getBuiltinModule?.('node:v8')?.getHeapStatistics().heap_size_limit : 0;
export const SMALL = heap > 0 && heap < 200 * 1024 * 1024;

/**
 * Is there room to answer something else before this is done? A long answer holds what it has worked out
 * so far, and on such a server two of them at once can be more than fits: then it is finished first.
 */
export function hasRoom() {
  if (!SMALL) return true;
  const { used_heap_size: used, heap_size_limit: limit } = process.getBuiltinModule('node:v8').getHeapStatistics();
  return used < limit * 0.6;
}

/** The memory such a server may use for what it works out, and how much of it is free (bytes), after collecting what is no longer used when that is asked for. */
export function memory(collect = false) {
  if (collect && typeof globalThis.gc === 'function') globalThis.gc();
  const { used_heap_size: used, heap_size_limit: limit } = process.getBuiltinModule('node:v8').getHeapStatistics();
  return { limit, free: limit - used };
}

/** On such a server, collect what the last pages left behind before something large starts. */
export function makeRoom() {
  if (SMALL && typeof globalThis.gc === 'function') /** @type {any} */ (globalThis.gc)({ type: 'major', execution: 'sync', flavor: 'last-resort' });
}
