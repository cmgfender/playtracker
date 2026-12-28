// Hours a platform can name by month (Steam's Year in Review: each game, each month, from 2022 on).
// They say when play from before tracking happened, never that there was more of it: each month's hours
// come out of the history the platform's total already counts, and only their days are estimated.
const MIN = 60_000;
const NOISE = 0.03; // a remainder this small is rounding, or play the platform did not date

/** 'YYYY-MM' as its first and last moment here, or null. */
export function monthSpan(key) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key);
  return m ? [new Date(Number(m[1]), Number(m[2]) - 1, 1).getTime(), new Date(Number(m[1]), Number(m[2]), 1).getTime() - 1] : null;
}

/** [[start, end, minutes]] with their minutes raised to add up to `total`, in the same proportions. */
function raised(parts, total) {
  const sum = parts.reduce((a, p) => a + p[2], 0);
  let before = 0; let given = 0;
  return parts.map(([start, end, m]) => {
    before += m;
    const upTo = Math.round((before / sum) * total); const part = upTo - given;
    given = upTo;
    return [start, end, part];
  });
}

/**
 * An entry's history (`ev`, inference.js evidenceFor) placed by month. `months`: { 'YYYY-MM': minutes };
 * `from`: the first moment the record covers; `to`: where it ends (later play is on no list yet).
 * `tracked(start, end)`: minutes of that time already here as sessions. `infer(ev, { free })` estimates
 * one part, `free` without the room other games leave in a day. Null when no month is from before
 * tracking: the usual estimate is as good then.
 */
export function inferMonths(ev, { months, from, to }, { tracked, infer }) {
  const T = ev.trackingStart;
  const last = ev.lastPlayedAt != null ? Math.min(ev.lastPlayedAt, T) : null;
  let room = Math.max(0, Math.round(ev.minutes || 0));
  let parts = [];
  // the latest first: a total too small for all of them is short of the oldest
  for (const key of Object.keys(months || {}).sort().reverse()) {
    const span = monthSpan(key);
    if (!span || span[0] >= T || room <= 0) continue;
    const [start, end] = span;
    const minutes = Math.min(room, Math.round(months[key]) - tracked(start, end));
    if (!(minutes > 0)) continue;
    // (a first or last played date inside the month bounds it; one that contradicts it does not)
    const s = ev.firstPlayedAt > start && ev.firstPlayedAt < end ? ev.firstPlayedAt : start;
    const e = Math.min(end, T, last != null && last > s ? last : Infinity);
    parts.push([(e - s) / MIN >= minutes ? s : start, e, minutes]);
    room -= minutes;
  }
  if (!parts.length) return null;
  parts.reverse();

  const out = [];
  if (room > 0) {
    const open = last != null && last >= to && T > to; // played since the record ends
    const older = !(ev.firstPlayedAt >= from) && !(ev.releaseAt >= from) && !(ev.accountCreatedAt >= from);
    if (open) {
      const m = older ? Math.min(room, ev.recent?.minutes || 0) : room;
      if (m > 0) { out.push(infer({ ...ev, minutes: m, firstPlayedAt: Math.max(to, ev.firstPlayedAt ?? 0), anchors: ev.anchors.filter((a) => a >= to) })); room -= m; }
    }
    const early = ev.anchors.some((a) => a < from) || ev.firstPlayedAt < from && ev.firstPlayedAt != null;
    if (room > 0 && older && (early || room > ev.minutes * NOISE)) {
      const anchors = ev.anchors.filter((a) => a < from);
      out.push(infer({ ...ev, minutes: room, recent: null, playCount: null, trackingStart: from, lastPlayedAt: anchors.length ? null : from - 1, anchors }));
      room = 0;
    }
    if (room > 0) parts = raised(parts, parts.reduce((a, p) => a + p[2], 0) + room);
  }
  for (const [start, end, minutes] of parts) {
    const one = { minutes, trackingStart: end + 1, lastPlayedAt: null, firstPlayedAt: null, anchors: ev.anchors.filter((a) => a >= start && a <= end), recent: null, playCount: null, dateAdded: null, releaseAt: null, accountCreatedAt: null, mode: 'auto', manual: { start, end, coarse: true } };
    // (days other games fill leave too little room: the month is known, so it holds them all the same)
    let r = infer(one);
    if (r.undated > 0) r = infer(one, { free: true });
    for (const c of r.chunks) Object.assign(c, { confidence: 'high', why: 'history', basis: one.anchors.some((a) => a >= c.start && a <= c.end) ? 'anchored' : null });
    out.push(r);
  }
  const chunks = out.flatMap((r) => r.chunks).sort((a, b) => a.start - b.start);
  const placed = parts.reduce((a, p) => a + p[2], 0);
  return {
    chunks, undated: out.reduce((a, r) => a + r.undated, 0),
    confidence: placed * 2 >= ev.minutes ? 'high' : 'medium',
    window: chunks.length ? [chunks[0].start, chunks.at(-1).end] : null,
    reasons: [`The platform’s own record of the hours in ${parts.length} ${parts.length === 1 ? 'month' : 'months'}`, ...(out.length > parts.length ? ['The rest is from outside that record'] : [])],
  };
}
