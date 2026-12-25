// Xbox's activity history: OpenXBL lists it, and an old example of a "played" item carries when the
// session began, when it ended and how long it was. Whether Xbox still fills it is not known, so it
// is asked carefully: a few requests at first, no more once it turns out to be empty or refused, and
// never a request the syncs need.
//
// The sessions only say when play from before tracking happened (services/sync/dated.js): Xbox's own
// MinutesPlayed stays the total.
const EMPTY_PAGES = 3; // pages with no session at all before the list is taken as having none
const PAGES_A_SYNC = 8;
const MAX_PAGES = 200;
const LONGEST = 7 * 24 * 60; // minutes
const AGAIN_MS = 24 * 3_600_000;

const time = (v) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };

/** The activity items in a reply, wherever it keeps them. */
function itemsOf(body) {
  const list = Array.isArray(body) ? body : body?.activityItems ?? body?.items ?? body?.activity;
  return Array.isArray(list) ? list.filter((x) => x && typeof x === 'object') : [];
}

/** Sessions of play in a reply: [{ extId, key, start, end, minutes }]. An item of anyone else, or with no start and end, is none. */
export function playedSessions(body, xuid = null, now = Date.now()) {
  const out = [];
  for (const it of itemsOf(body)) {
    const titleId = String(it.titleId ?? '');
    if (!/^\d+$/.test(titleId) || titleId === '0') continue;
    if (xuid && it.userXuid != null && String(it.userXuid) !== String(xuid)) continue;
    const start = time(it.startTime); const end = time(it.endTime);
    if (start == null || end == null || start < Date.UTC(2005, 0, 1) || end <= start || end > now) continue;
    const span = Math.round((end - start) / 60_000);
    // (its own length can be shorter, when the game was suspended; never longer)
    const long = Math.round(Number(it.sessionDurationInMinutes));
    const minutes = long > 0 ? Math.min(long, span) : span;
    // (days on end is a console left on, not play)
    if (minutes > 0 && minutes <= LONGEST) out.push({ extId: titleId, key: `${titleId}:${it.startTime}`, start, end, minutes });
  }
  return out;
}

/**
 * Read on through the activity history. `ask(url)` makes one request and `left()` says how many the
 * sync can spare. Gives { dated, activity }: what to date, and what to remember in the account's
 * state (where to go on from, and why it stopped: end, none, refused).
 */
export async function readActivity({ base, state, xuid, ask, left, unwrap, tokenOf, now = Date.now() }) {
  const was = state.activity || {};
  if (was.done || (was.failed_at && now - was.failed_at < AGAIN_MS && now >= was.failed_at)) return null;
  const at = { token: was.token || null, pages: was.pages || 0, sessions: was.sessions || 0, at: now };
  const games = new Map();
  const done = (why) => { at.done = why; at.token = null; };
  for (let n = 0; n < PAGES_A_SYNC && !at.done && left() > 0; n++) {
    let reply;
    try {
      reply = await ask(`${base}/activity/history${at.token ? `?continuationToken=${encodeURIComponent(at.token)}` : ''}`);
    } catch (err) {
      if (err.status >= 400 && err.status < 500 && !err.rateLimited) done('refused');
      else at.failed_at = now;
      at.status = err.status || null;
      break;
    }
    const body = unwrap(reply);
    const items = itemsOf(body);
    // (field names only, for diagnostics: what the list looks like now is not documented)
    if (!was.keys && !at.keys && items.length) at.keys = [...new Set(items.slice(0, 20).flatMap((x) => Object.keys(x)))].slice(0, 40);
    const found = playedSessions(body, xuid, now);
    at.pages++; at.sessions += found.length;
    for (const { extId, ...s } of found) {
      if (!games.has(extId)) games.set(extId, new Map());
      games.get(extId).set(s.key, s);
    }
    const next = tokenOf(reply);
    if (!at.sessions && (at.pages >= EMPTY_PAGES || !next)) done('none');
    else if (!next || next === at.token || at.pages >= MAX_PAGES) done('end');
    else at.token = next;
  }
  if (was.keys) at.keys = was.keys;
  return { activity: at, dated: [...games].map(([extId, m]) => ({ extId, sessions: [...m.values()], note: 'Xbox’s own record of the session' })) };
}
