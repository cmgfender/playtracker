// @ts-check
// Long answers worked out a part at a time. The server has one thread: while it works out an answer
// that takes seconds (the TV showcase on a big library), nothing else is answered, not even the page
// itself, and a browser opening Vestigo just then shows nothing at all. An answer made of remembered
// parts (memo in stats.js) can have its parts worked out one by one, with whoever is waiting answered
// in between; the answer itself is then put together from them in one go, so it is never half old
// and half new.

/**
 * Let the server answer what has arrived. Two turns: a new connection is accepted in the first and its
 * request read in the second.
 */
export async function nextTurn(_took = 0) {
  for (let i = 0; i < 2; i++) await new Promise((r) => { setImmediate(r); });
}

/**
 * Work out `parts` in order, letting others in after each one: `pause` is told how long the part took
 * (ms), and may throw to stop there.
 */
export async function inTurns(parts, pause = nextTurn) {
  for (const part of parts) {
    const t = performance.now();
    part();
    await pause(performance.now() - t);
  }
}
