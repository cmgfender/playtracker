// How a game's running total is laid out across the page, month by month.
//
// A game played for six months in 2011 and never since spans fifteen years of months: drawn one
// slot each, the play is a sliver at the left and fourteen flat years fill the chart. So the
// months are grouped into columns: every month with play (or an unlock) and the short pauses
// between them keep a slot of their own; a long pause becomes one narrow break ("4 yrs"); the
// quiet months from the last play to today become one tail ("Quiet since May 2012"). A lead
// column, the month before the first, starts the curve at 0 so the first month reads as a climb.
//
// No imports: the page draws with it and the tests read it as it is.

/** A pause this many months long or longer, between plays, is drawn as a break. */
export const GAP_MONTHS = 6;
/** The quiet months after the last play are drawn as a tail once there are this many. */
export const TAIL_MONTHS = 3;

const active = (s) => (s.minutes || 0) > 0 || (s.unlocked || 0) > 0;

/** "2012-05" -> the month before, "2012-04". */
export function prevMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** A number of months in words: "8 months", "1 year", "14 years" (short: "8 mo", "14 yrs"). */
export function spanWords(months, { short = false } = {}) {
  if (months < 12) return short ? `${months} mo` : `${months} month${months === 1 ? '' : 's'}`;
  const y = Math.floor(months / 12); // as the story counts them: 14 years 6 months is 14 years
  return short ? `${y} yr${y === 1 ? '' : 's'}` : `${y} year${y === 1 ? '' : 's'}`;
}

/**
 * The columns of a monthly running total (series as GET /games/:id/stats gives it, keys "YYYY-MM"):
 *   { kind: 'lead', key }                         the month before the first, at 0
 *   { kind: 'month', s, after_gap }               one month (after_gap: the first after a break)
 *   { kind: 'gap', s, from, to, months }          a long pause, s its last month (the total holds)
 *   { kind: 'tail', s, from, to, months, since }  the quiet months to today; since = the last month played
 * Months with nothing before the first play are dropped (the series starts there anyway).
 */
export function curveColumns(series, { gapMonths = GAP_MONTHS, tailMonths = TAIL_MONTHS } = {}) {
  const list = series || [];
  const first = list.findIndex(active);
  if (first < 0) return list.map((s) => ({ kind: 'month', s, after_gap: false }));
  let last = list.length - 1;
  while (last > first && !active(list[last])) last--;
  const cols = [{ kind: 'lead', key: prevMonth(list[first].key) }];
  let afterGap = false;
  for (let i = first; i <= last;) {
    if (active(list[i])) { cols.push({ kind: 'month', s: list[i], after_gap: afterGap }); afterGap = false; i++; continue; }
    let j = i;
    while (j <= last && !active(list[j])) j++;
    const months = j - i;
    if (months >= gapMonths) {
      cols.push({ kind: 'gap', s: list[j - 1], from: list[i].key, to: list[j - 1].key, months });
      afterGap = true;
    } else {
      for (let k = i; k < j; k++) cols.push({ kind: 'month', s: list[k], after_gap: false });
    }
    i = j;
  }
  const quiet = list.length - 1 - last;
  if (quiet >= tailMonths) cols.push({ kind: 'tail', s: list.at(-1), from: list[last + 1].key, to: list.at(-1).key, months: quiet, since: list[last] });
  else for (let k = last + 1; k < list.length; k++) cols.push({ kind: 'month', s: list[k], after_gap: false });
  return cols;
}

/**
 * The months of a game by month, with each long pause as one empty column and nothing after the
 * last play: [{ kind: 'month', s } | { kind: 'gap', from, to, months }], at most `limit`, the latest.
 */
export function monthColumns(series, { limit = 36, gapMonths = GAP_MONTHS } = {}) {
  const cols = curveColumns(series, { gapMonths, tailMonths: 1 }).filter((c) => c.kind === 'month' || c.kind === 'gap');
  return cols.slice(-limit);
}
