// Days before a day. Every game played on one day asks for the same few.
import { addDays, dayKey, parseDay } from './stats.js';

let from, days;
export function ago(day, n) {
  if (day !== from) { from = day; days = new Map(); }
  let d = days.get(n);
  if (!d) days.set(n, d = dayKey(addDays(parseDay(day), -n)));
  return d;
}
