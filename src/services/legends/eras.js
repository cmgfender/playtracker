// Your own eras: stretches of your life you name ("College", "High school", "After the wedding"),
// each a legend of what you played in it. Kept in settings (key legend_eras), so they travel with
// backups and need no schema of their own.

import { playMemo } from '../stats.js';
import { gameMonthsTo } from '../play-months.js';
import { HttpError, scanRows } from '../../util.js';
import { GENS } from './catalog.js';
import { keyGeneration, consoleLaunch } from './consoles.js';
import { monthGames, segmentEras } from '../insights.js';

const generationOf = (place) => { const i = keyGeneration(place); return i == null ? null : GENS[i]; };

const KEY = 'legend_eras';
const DISMISSED = 'legend_eras_dismissed';
const MAX = 60;
const pad = (n) => String(n).padStart(2, '0');

/** "2012", "2012-09" or "2012-09-01" as a day: the first of the period, or its last (`end`). Null when empty. */
function day(v, end, field) {
  if (v == null || v === '') return null;
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(String(v).trim());
  if (!m) throw new HttpError(400, `${field} must be a date: 2012, 2012-09 or 2012-09-01`);
  const y = Number(m[1]); const mo = m[2] ? Number(m[2]) : (end ? 12 : 1);
  const last = new Date(y, mo, 0).getDate();
  const d = m[3] ? Number(m[3]) : (end ? last : 1);
  if (y < 1970 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > last) throw new HttpError(400, `${field} is not a real date`);
  return `${y}-${pad(mo)}-${pad(d)}`;
}

function clean(body, was = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const name = 'name' in b ? String(b.name ?? '').trim().replace(/\s+/g, ' ') : was.name;
  if (!name) throw new HttpError(400, 'An era needs a name');
  if (name.length > 60) throw new HttpError(400, 'An era\'s name is at most 60 characters');
  const from = 'from' in b ? day(b.from, false, 'from') : was.from;
  if (!from) throw new HttpError(400, 'An era needs the date it began');
  const to = 'to' in b ? day(b.to, true, 'to') : (was.to ?? null);
  if (to && to < from) throw new HttpError(400, 'An era ends after it begins');
  const note = 'note' in b ? String(b.note ?? '').trim().slice(0, 200) : (was.note || '');
  return { name, from, to, note };
}

/** Your eras, oldest first: [{ id, name, from (YYYY-MM-DD), to (YYYY-MM-DD | null: still going), note }]. */
export function listEras(settings) {
  const v = settings.get(KEY);
  return (Array.isArray(v) ? v : []).filter((e) => e && e.id && e.name && e.from).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.id - b.id));
}

export function addEra(settings, body) {
  const all = listEras(settings);
  if (all.length >= MAX) throw new HttpError(400, `At most ${MAX} eras`);
  const era = { id: all.reduce((a, e) => Math.max(a, e.id), 0) + 1, ...clean(body) };
  settings.set({ [KEY]: [...all, era] });
  return era;
}

export function updateEra(settings, id, body) {
  const all = listEras(settings);
  const was = all.find((e) => e.id === id);
  if (!was) throw new HttpError(404, 'No such era');
  const era = { id, ...clean(body, was) };
  settings.set({ [KEY]: all.map((e) => (e.id === id ? era : e)) });
  return era;
}

export function removeEra(settings, id) {
  const all = listEras(settings);
  if (!all.some((e) => e.id === id)) throw new HttpError(404, 'No such era');
  settings.set({ [KEY]: all.filter((e) => e.id !== id) });
  return { ok: true };
}

// ---- eras found in your play, to adopt with one click

const ym = (k) => { const [y, m] = k.split('-').map(Number); return y * 12 + m - 1; };
const ymKey = (n) => `${Math.floor(n / 12)}-${pad((n % 12) + 1)}`;
const lastDay = (k) => { const [y, m] = k.split('-').map(Number); return `${k}-${pad(new Date(y, m, 0).getDate())}`; };

/** The chapters one game led become an era to suggest from this many months together. */
const MIN_MONTHS = 4;
/** Months away (a break, a month of this and that) that still keep a game's chapters one era. */
const GAP_MONTHS = 2;

/**
 * A game's era by name: "The Witcher 3 months" (a numbered game's subtitle of two words or more left
 * off, Halo 3: ODST kept whole; a brand in front left off, Marvel's Spider-Man 2 as Spider-Man 2; "The" not
 * doubled), "years" from a year and a half, "month" for one.
 */
export function eraName(title, months) {
  let t = String(title || '').trim().replace(/^(?:Marvel's|Tom Clancy's|Sid Meier's|Disney's)\s+(?=\S)/i, '');
  const m = /^(.*?\b(?:\d+|[IVX]{1,5}))\s*(?::|\s[-–—]\s)\s*\S+\s+\S.*$/.exec(t);
  if (m && m[1].length >= 3) t = m[1];
  return `${/^the\s/i.test(t) ? '' : 'The '}${t} ${months >= 18 ? 'years' : months === 1 ? 'month' : 'months'}`;
}
/** Where play is entered by hand or imported: no place to have "years" in. */
const NOT_A_PLACE = new Set(['manual', 'import', 'custom']);
/** A platform owns a year with this share of its hours. */
const PLATFORM_SHARE = 0.7;

/** The keys of suggestions set aside. */
export const dismissedEras = (settings) => { const v = settings.get(DISMISSED); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; };
export function dismissEra(settings, key) {
  const k = String(key || '').slice(0, 80);
  if (!/^(?:game|platform|generation|surge|quiet):[\w-]+:\d{4}$/.test(k)) throw new HttpError(400, 'No such suggestion');
  settings.set({ [DISMISSED]: [...new Set([...dismissedEras(settings), k])].slice(-200) });
  return { ok: true };
}

/**
 * What suggestEras() reads of play up to `today`, kept until play changes: { months: Map YYYY-MM ->
 * { total, plats: Map platform -> minutes }, gameRuns: the stretches one game led that lasted, [{ game_id,
 * from, to (YYYY-MM), months, mine (its minutes), all (everything's), played (months with play), led (of them) }] }.
 * (Only what comes of each month's games is kept, not the games: a big library has tens of thousands.)
 */
function chapters(db, today, byPlace) {
  return playMemo(db, `era-chapters:${today}:${byPlace ? 'places' : 'platforms'}`, () => {
    // By game, then platform: of two played as much in a month the lower id leads it, and a game's
    // platforms are next to each other, so they add straight onto its month.
    const months = new Map();
    // (with `places` no platform is asked for, and the months Legends has read will do)
    const rows = (byPlace && gameMonthsTo(db, today)) || scanRows(db, `SELECT substr(day, 1, 7) k, game_id, platform, SUM(minutes) m, SUM(minutes * estimated) e
        FROM play_days WHERE excluded = 0 AND day <= ? GROUP BY k, game_id, platform ORDER BY k, game_id, platform`, today);
    let game = null; // the game being added up, and its month
    const put = () => { if (game) months.get(game.k).games.add(game); };
    for (const r of rows) {
      if (!months.has(r.k)) months.set(r.k, { total: 0, games: monthGames(), plats: new Map() });
      const x = months.get(r.k);
      if (game && game.k === r.k && game.game_id === r.game_id) { game.m += r.m; game.e += r.e; }
      else { put(); game = { k: r.k, game_id: r.game_id, m: r.m, e: r.e }; }
      x.total += r.m;
      if (!byPlace) x.plats.set(r.platform, (x.plats.get(r.platform) || 0) + r.m);
    }
    put();
    if (!months.size) return { months, gameRuns: [] };
    // the stretches one game led: the career's chapters (insights.js segmentEras, the same ones the
    // timeline and the TV tell), the ones that lasted
    const keys = [...months.keys()].sort();
    const span = [];
    for (let n = ym(keys[0]); n <= ym(keys.at(-1)); n++) {
      const k = ymKey(n); const x = months.get(k);
      span.push({ month: k, games: x?.games || [] });
    }
    // a game's chapters a short pause apart (a month off, a month of this and that) are one era of it
    const gameRuns = [];
    let gap = [];
    for (const c of segmentEras(span)) {
      if (c.kind !== 'game') { gap.push(c); continue; }
      const last = gameRuns.at(-1);
      const pause = gap.reduce((t, x) => t + x.months, 0);
      if (last && last.game_id === c.game_id && pause <= GAP_MONTHS) last.to = c.to;
      else gameRuns.push({ game_id: c.game_id, from: c.from, to: c.to });
      gap = [];
    }
    return {
      months: new Map([...months].map(([k, x]) => [k, { total: x.total, plats: x.plats }])),
      gameRuns: gameRuns.flatMap((c) => {
        // (a run's months are spread out one run at a time, then let go)
        const within = span.filter((x) => x.month >= c.from && x.month <= c.to).map((x) => ({ month: x.month, games: [...x.games] }));
        if (within.length < MIN_MONTHS) return [];
        const played = within.filter((x) => x.games.length);
        return [{
          ...c, months: within.length, played: played.length,
          mine: within.reduce((t, x) => t + (x.games.find((y) => y.game_id === c.game_id)?.m || 0), 0),
          all: within.reduce((t, x) => t + x.games.reduce((u, y) => u + y.m, 0), 0),
          led: played.filter((x) => x.games.reduce((t, y) => (y.m > t.m ? y : t)).game_id === c.game_id).length,
        }];
      }),
    };
  });
}

/**
 * Stretches of a career that stand out by themselves, each one an era to adopt: the months one game
 * kept coming back and was played more than any other ("The Fortnite years"), and the years one console
 * held nearly all the play ("The Xbox 360 years", when another had its own) or, between them, one
 * generation's consoles in their years ("The PlayStation and Nintendo 64 years"), each from the first month you played
 * there to the last. `places`, `consoleEnds`: membership's play by month and console, and when each console's era
 * ended for you (legends/members.js); without them, by the platform each copy is on. Not the ones an era of yours already covers, nor those set aside.
 * [{ key, name, from (YYYY-MM-DD), to (YYYY-MM-DD | null: still going), minutes, why, game?: { id, title, cover_url } }]
 */
export function suggestEras(db, settings, { today, platformName = (p) => p, places = null, consoleEnds = null, limit = 4, unnamed = null } = {}) {
  const { months, gameRuns } = chapters(db, today, !!places);
  if (!months.size) return [];
  const nowYm = ym(today.slice(0, 7));
  const out = [];
  const title = db.prepare('SELECT id, title, cover_url FROM games WHERE id = ?');
  const seen = new Set();
  for (const c of gameRuns) {
    if (unnamed?.has(c.game_id)) continue; // (such an era is called after its game)
    const g = title.get(c.game_id);
    if (!g) continue;
    const { months: n, mine, all, played, led } = c;
    const going = ym(c.to) >= nowYm - 1;
    const pct = Math.round((mine / (all || 1)) * 100);
    const key = `game:${c.game_id}:${c.from.slice(0, 4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, name: eraName(g.title, n), from: `${c.from}-01`, to: going ? null : lastDay(c.to), minutes: Math.round(mine),
      why: led === played ? `Your most played game every month you played, ${pct}% of your play then` : `${pct}% of your play over ${n} months, the most played in ${led} of them`, game: g });
  }
  // the years a place held: a console (or Steam, a PC) with nearly all of a year's play - else one
  // console generation, between its consoles ("The PlayStation and N64 years") - two years or more in a
  // row, and only when the record has more than one such place (else it is the whole career)
  const years = new Map(); // year -> { total, plats: Map place -> minutes }
  const placeMonths = new Map(); // place -> [YYYY-MM] it was played in
  const add = (k, p, m) => {
    const y = Number(k.slice(0, 4));
    if (!years.has(y)) years.set(y, { total: 0, plats: new Map() });
    const yr = years.get(y);
    yr.total += m; yr.plats.set(p, (yr.plats.get(p) || 0) + m);
    if (m > 0) { if (!placeMonths.has(p)) placeMonths.set(p, []); placeMonths.get(p).push(k.slice(0, 7)); }
  };
  if (places) {
    for (const [k, x] of places) { if (k.slice(0, 7) > today.slice(0, 7)) continue; for (const [p, m] of x) add(k, p, m); }
  } else {
    for (const [k, x] of months) for (const [p, m] of x.plats) if (!NOT_A_PLACE.has(p)) add(k, p, m);
  }
  // a console's year counts for its generation while the console's era lasted for you
  const inItsYear = (p, y) => {
    const from = consoleLaunch(p); if (!from || Number(from.slice(0, 4)) > y) return false;
    const end = consoleEnds?.get(p); return end == null || Number(end.slice(0, 4)) >= y;
  };
  const owner = [...years].sort((a, b) => a[0] - b[0]).map(([y, x]) => {
    let top = null; for (const [p, m] of x.plats) if (!top || m > top.m) top = { p, m };
    if (top && top.m >= x.total * PLATFORM_SHARE && top.m >= 20 * 60) return { y, p: `platform:${top.p}`, m: top.m, plats: new Map([[top.p, top.m]]) };
    // a generation's consoles together
    const gens = new Map();
    for (const [p, m] of x.plats) { const g = generationOf(p); if (g && inItsYear(p, y)) { const v = gens.get(g.id) || { m: 0, plats: new Map() }; v.m += m; v.plats.set(p, m); gens.set(g.id, v); } }
    let gt = null; for (const [id, v] of gens) if (!gt || v.m > gt.v.m) gt = { id, v };
    if (gt && gt.v.plats.size > 1 && gt.v.m >= x.total * PLATFORM_SHARE && gt.v.m >= 20 * 60) return { y, p: `generation:${gt.id}`, m: gt.v.m, plats: gt.v.plats };
    return { y, p: null, m: 0 };
  });
  const runs = [];
  for (const o of owner) {
    const last = runs.at(-1);
    if (o.p && last && last.p === o.p && last.to === o.y - 1) { last.to = o.y; last.minutes += o.m; for (const [p, m] of o.plats) last.plats.set(p, (last.plats.get(p) || 0) + m); } else if (o.p) runs.push({ p: o.p, from: o.y, to: o.y, minutes: o.m, plats: new Map(o.plats) });
  }
  if (new Set(runs.map((r) => r.p)).size > 1) {
    const and = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
    const monthName = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 15).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    for (const r of runs.filter((x) => x.to - x.from >= 1)) {
      const [kind, id] = r.p.split(':');
      const names = [...r.plats].sort((a, b) => b[1] - a[1]).map(([p]) => platformName(p)).slice(0, 3);
      // from the first month you played there in those years to the last
      const ms = [...r.plats.keys()].flatMap((p) => placeMonths.get(p) || []).filter((k) => Number(k.slice(0, 4)) >= r.from && Number(k.slice(0, 4)) <= r.to).sort();
      const first = ms[0] || `${r.from}-01`; const last = ms.at(-1) || `${r.to}-12`;
      const going = ym(last) >= nowYm - 1;
      out.push({ key: `${kind}:${id}:${r.from}`, name: `The ${kind === 'platform' ? platformName(id) : and(names)} years`, from: `${first}-01`, to: going ? null : lastDay(last), minutes: Math.round(r.minutes),
        why: `Nearly all you played from ${monthName(first)} to ${going ? 'today' : monthName(last)} was ${kind === 'platform' ? 'there' : `on ${and(names)}`}` });
    }
  }
  // stretches of life the hours themselves mark: months far busier than your usual, and long quiet ones
  const life = lifeEras(months, today);
  out.push(...life);
  // not what an era of yours already covers (most of the suggestion inside it), nor what was set aside
  const eras = listEras(settings);
  const gone = new Set(dismissedEras(settings));
  const days = (a, b) => Math.max(0, (new Date(`${b}T12:00`) - new Date(`${a}T12:00`)) / 86_400_000 + 1);
  const covered = (s) => eras.some((e) => {
    const sTo = s.to || today; const eTo = e.to || today;
    const both = days(s.from > e.from ? s.from : e.from, sTo < eTo ? sTo : eTo);
    return both >= days(s.from, sTo) * 0.6 && both >= days(e.from, eTo) * 0.6;
  });
  const keep = out.filter((s) => !gone.has(s.key) && !covered(s)).sort((a, b) => b.minutes - a.minutes);
  // (a quiet stretch has few hours by its nature: it is not crowded out by them)
  const top = keep.slice(0, limit);
  const quiet = keep.find((s) => s.key.startsWith('quiet:'));
  if (quiet && !top.includes(quiet) && top.length >= limit) top[limit - 1] = quiet;
  return top;
}

/** A stretch this many times busier than your usual month, this many months running. */
const SURGE = 2;
const SURGE_MONTHS = 3;
/** A stretch with under this share of your usual month, this many months running, with play before and after. */
const QUIET = 0.25;
const QUIET_MONTHS = 6;
const SEASONS = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];

/**
 * Eras the hours mark by themselves: "The busy spring of 2020" (months at SURGE times your usual
 * month, the median of every month from your first to your last) and "The quiet months of 2019"
 * (months with hardly any play, between play). Each { key, name, from, to, minutes, why }.
 */
export function lifeEras(months, today) {
  const keys = [...months.keys()].filter((k) => k <= today.slice(0, 7)).sort();
  if (keys.length < 2) return [];
  const span = [];
  for (let n = ym(keys[0]); n <= ym(keys.at(-1)); n++) span.push({ k: ymKey(n), m: months.get(ymKey(n))?.total || 0 });
  if (span.length < 12) return [];
  const sorted = span.map((x) => x.m).sort((a, b) => a - b);
  const usual = sorted[Math.floor(sorted.length / 2)];
  if (!(usual >= 5 * 60)) return [];
  const h = (m) => { const n = Math.round(m / 60); return `${n.toLocaleString('en-US')} hour${n === 1 ? '' : 's'}`; };
  const nowYm = ym(today.slice(0, 7));
  const out = [];
  const runs = (test) => {
    const rs = []; let r = null;
    span.forEach((x, i) => { if (test(x)) { if (!r) r = { a: i, b: i }; else r.b = i; } else if (r) { rs.push(r); r = null; } });
    if (r) rs.push(r);
    return rs;
  };
  const when = (a, b) => {
    const [ya, ma] = span[a].k.split('-').map(Number); const [yb, mb] = span[b].k.split('-').map(Number);
    const n = b - a + 1;
    if (n <= 4 && SEASONS[ma - 1] === SEASONS[mb - 1]) return `${SEASONS[ma - 1]} of ${ma === 12 ? ya + 1 : ya}`;
    if (n >= 12) return ya === yb ? `year, ${ya}` : `years, ${ya} to ${yb}`;
    return ya === yb ? `months of ${ya}` : `months of ${ya} and ${yb}`;
  };
  for (const r of runs((x) => x.m >= usual * SURGE)) {
    const n = r.b - r.a + 1;
    if (n < SURGE_MONTHS) continue;
    const minutes = span.slice(r.a, r.b + 1).reduce((t, x) => t + x.m, 0);
    const going = ym(span[r.b].k) >= nowYm - 1;
    out.push({ key: `surge:all:${span[r.a].k.slice(0, 4)}`, name: `The busy ${when(r.a, r.b)}`, from: `${span[r.a].k}-01`, to: going ? null : lastDay(span[r.b].k), minutes: Math.round(minutes),
      why: `${(minutes / n / usual).toFixed(1).replace(/\.0$/, '')} times your usual month: ${h(minutes / n)} a month against ${h(usual)}` });
  }
  for (const r of runs((x) => x.m < usual * QUIET)) {
    const n = r.b - r.a + 1;
    // (not the months still going: a quiet spell is one you came back from)
    if (n < QUIET_MONTHS || r.a === 0 || r.b === span.length - 1) continue;
    const minutes = span.slice(r.a, r.b + 1).reduce((t, x) => t + x.m, 0);
    const back = span[r.b + 1].k;
    out.push({ key: `quiet:all:${span[r.a].k.slice(0, 4)}`, name: `The quiet ${when(r.a, r.b)}`, from: `${span[r.a].k}-01`, to: lastDay(span[r.b].k), minutes: Math.round(minutes),
      why: `${minutes >= 60 ? `Only ${h(minutes)}` : 'Hardly any play'} in ${n} months, against ${h(usual)} in a usual month. You came back in ${new Date(Number(back.slice(0, 4)), Number(back.slice(5, 7)) - 1, 15).toLocaleString('en-US', { month: 'long', year: 'numeric' })}` });
  }
  return out;
}
