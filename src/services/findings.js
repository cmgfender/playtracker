import { catalogConflicts } from './catalog-conflicts.js';
// Findings, for Insights: what stands out in a range of your play that you would not think to look
// for - how long after release you get to games, how much one game or one series takes, the day
// that carries your week, play after midnight, what you start and what you finish.
// A finding: { id, title, parts, score }; `parts` as a legend's chapters have them (services/legends/story.js):
// text, { g: game id, t: title }, { d: day, p: day|month|year }, { b: a figure }, { l: href, t: text }.
// The most telling come first; one that the range cannot support is left out, never guessed.

import { dayKey, resolveRange, parseDay, keptLibraryMemo, playRows, playRange, countedSittingMemo, sittingParts } from './stats.js';
import { careerGames } from './legends/members.js';
import { hrs } from './legends/story.js';
import { weekdayMinutes } from './insights.js';
import { finishedIn } from './statusdates.js';

const DAY = 86_400_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const G = (g) => ({ g: g.id, t: g.title });
const B = (text) => ({ b: text });
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** "Unreal Engine 4" and "Unreal Engine 5" are one family: the name without its version. */
export const engineFamily = (name) => String(name).replace(/(?:\s+(?:v?\d+(?:\.\d+)*|[ivx]{1,4}))+$/i, '').trim() || String(name);

/**
 * What each copy was played in each year of a range, by game, then copy, then year: [{ game_id, entry_id, y (YYYY), m, f (first day) }].
 * The months before the last few are not added up again for a day of play (stats.js playRange), so a year may come in two parts.
 */
function playedYears(db, opts) {
  const out = [];
  // (a list of its own: the rows given are kept)
  for (const r of [...playRange(db, 'p', opts, (from) => `SELECT p.game_id, p.entry_id, substr(p.day, 1, 4) y, SUM(p.minutes) m, MIN(p.day) f ${from} GROUP BY p.game_id, p.entry_id, y`)]
    .sort((a, b) => a.game_id - b.game_id || a.entry_id - b.entry_id || (a.y < b.y ? -1 : a.y > b.y ? 1 : a.f < b.f ? -1 : 1))) {
    const last = out.at(-1);
    if (last && last.entry_id === r.entry_id && last.game_id === r.game_id && last.y === r.y) last.m += r.m; else out.push({ ...r });
  }
  return out;
}

/**
 * GET /stats/findings: { range: { from, to, label }, findings: [{ id, title, parts, score }] }
 * `estimates`: 'exclude' leaves history dated by inference out (tracked play only).
 */
export function findings(db, { range = '365d', platform = null, estimates = 'include', weekStartsOn = 1, now = Date.now(), limit = 8 } = {}) {
  return keptLibraryMemo(db, `findings:${range}:${platform}:${estimates}:${weekStartsOn}:${limit}:${dayKey(now)}`, () => {
    const r = resolveRange(range, now, weekStartsOn);
    const where = ['p.excluded = 0'];
    const args = [];
    if (platform) { where.push('p.platform = ?'); args.push(platform); }
    if (estimates === 'exclude') where.push('p.estimated = 0');
    const W = where.join(' AND ');
    const toDay = dayKey(r.to);
    let fromDay = dayKey(r.from);
    if (r.from === 0) fromDay = db.prepare(`SELECT MIN(p.day) d FROM play_days p WHERE ${W}`).get(...args).d || toDay;
    const whole = r.from === 0;
    // the range in words, where a finding would otherwise say "here": "in the last 365 days", "in 2026"
    const span = whole ? 'in all' : /^\d{4}(-\d{2})?$/.test(r.label) ? `in ${r.label}` : /^This /.test(r.label) ? r.label.toLowerCase() // ("this year", not "in this year")
      : `in ${r.label.charAt(0).toLowerCase()}${r.label.slice(1)}`.replace(/^in last /, 'in the last ');
    const { games, units, seriesNames } = careerGames(db, { now });
    // a game holding two releases (an original and its remake): each entry's play goes with its own release
    const unitOfEntry = new Map();
    for (const u of units?.values() || []) for (const id of u.part.entries) unitOfEntry.set(id, u);
    const out = [];
    const add = (id, title, score, ...parts) => out.push({ id, title, score: Math.round(score), parts: parts.flat(Infinity).filter((x) => x !== '' && x != null && x !== false) });

    // what was played in the range, by game and year
    const per = new Map();
    for (const row of playedYears(db, { platform, estimates, fromDay, toDay })) {
      const g = games.get(row.game_id);
      if (!g) continue;
      if (!per.has(g.id)) per.set(g.id, { game: g, minutes: 0, years: [], first: row.f, releases: [] });
      const x = per.get(g.id);
      x.minutes += row.m; x.years.push({ year: Number(row.y), minutes: row.m });
      const u = unitOfEntry.get(row.entry_id);
      if (u) x.releases.push({ year: Number(row.y), minutes: row.m, release: u.release_year });
      if (row.f < x.first) x.first = row.f;
    }
    const played = [...per.values()].sort((a, b) => b.minutes - a.minutes);
    const total = played.reduce((a, x) => a + x.minutes, 0);
    if (!played.length || total < 60) return { range: { from: fromDay, to: toDay, label: r.label }, findings: [] };

    // how long after release you get to games
    let lagSum = 0; let lagMin = 0; let oldest = null;
    for (const x of played) {
      if (x.releases.length) {
        // its releases, each against its own year: the 2026 remake is not 28 years late
        for (const y of x.releases) { lagSum += Math.max(0, y.year - y.release) * y.minutes; lagMin += y.minutes; }
        const old = x.releases.filter((y) => y.minutes >= 60).reduce((a, y) => (a == null || y.release < a ? y.release : a), null);
        if (old != null && (!oldest || old < oldest.year)) oldest = { game: x.game, year: old };
        continue;
      }
      const ry = x.game.hubYear ?? x.game.release_year ?? x.game.entry?.year;
      if (!ry) continue;
      for (const y of x.years) { lagSum += Math.max(0, y.year - ry) * y.minutes; lagMin += y.minutes; }
      if (x.minutes >= 60 && (!oldest || ry < oldest.year)) oldest = { game: x.game, year: ry };
    }
    if (lagMin >= total * 0.5 && played.length >= 4) {
      const lag = Math.round((lagSum / lagMin) * 10) / 10;
      add('lag', lag < 1 ? 'Right on release' : 'Behind the release calendar', 62 + Math.min(20, lag * 3),
        lag < 1 ? ['You play games ', B('the year they come out'), `: ${lag === 0 ? 'none' : `${lag} years`} behind, on average.`] : ['On average you get to a game ', B(`${lag} year${lag === 1 ? '' : 's'}`), ' after it came out.'],
        oldest && oldest.year < new Date(parseDay(toDay)).getFullYear() - 5 ? [' The oldest of them: ', G(oldest.game), ` (${oldest.year}).`] : '');
    }

    // one game, or many
    if (played.length >= 4) {
      const p1 = pct(played[0].minutes, total); const p3 = pct(played.slice(0, 3).reduce((a, x) => a + x.minutes, 0), total);
      if (p1 >= 25) add('concentration', 'One game', 45 + p1 / 2, G(played[0].game), ' alone is ', B(`${p1}%`), ` of it; your top three make ${p3}%.`);
      else if (p3 <= 40) add('concentration', 'Spread thin', 50, 'No game owns this: your most played, ', G(played[0].game), ', is only ', B(`${p1}%`), ` of it; ${count(played.length - 1, 'other game')} share the rest.`);
    }

    // one series
    const bySeries = new Map();
    for (const x of played) if (x.game.series) { const s = bySeries.get(x.game.series) || { id: x.game.series, minutes: 0, games: 0 }; s.minutes += x.minutes; s.games++; bySeries.set(s.id, s); }
    const topSeries = [...bySeries.values()].sort((a, b) => b.minutes - a.minutes)[0];
    if (topSeries && topSeries.games >= 2 && pct(topSeries.minutes, total) >= 20) {
      add('series', 'One series', 42 + pct(topSeries.minutes, total) / 3, { l: `/legend/series/${encodeURIComponent(topSeries.id)}`, t: seriesNames.get(topSeries.id) || topSeries.id }, ' is ', B(`${pct(topSeries.minutes, total)}%`), ` of it, across ${count(topSeries.games, 'game')}.`);
    }

    // the day that carries the week
    // tracked play only, whatever `estimates` says: history dated by inference has no real weekdays,
    // and this has to name the same day as the favourite weekday on Today and in Year in review
    // (a night running to 5 a.m.: Friday's session past midnight is Friday's, see weekdayMinutes)
    const wm = weekdayMinutes(db, { fromDay, toDay, platform });
    const wd = wm.minutes.map((m, w) => ({ w, m })).filter((x) => x.m >= 0.5);
    const wdTotal = wd.reduce((a, x) => a + x.m, 0);
    const spanDays = Math.round((parseDay(toDay) - parseDay(fromDay)) / DAY) + 1;
    if (wd.length >= 5 && spanDays >= 28) {
      const best = wd.reduce((a, x) => (x.m > a.m ? x : a)); const worst = wd.reduce((a, x) => (x.m < a.m ? x : a));
      const x = worst.m > 0 ? Math.round((best.m / worst.m) * 10) / 10 : null;
      const day = (w) => (wm.nights ? `${WEEKDAYS[w]} night` : WEEKDAYS[w]);
      if (x && x >= 1.6) add('weekday', wm.nights ? 'Your night' : 'Your day', 40 + Math.min(30, x * 5), B(`${day(best.w)}s`), ` carry ${pct(best.m, wdTotal)}% of your tracked play, ${x}× your quietest (${day(worst.w)}).`);
    }

    // after midnight (tracked play with exact hours only); the same night, 12a-6a, as the Highlights'
    // "timed play is in the night" and Year in review's favorite time, so the two never differ
    const hf = ['h.excluded = 0', 'h.estimated = 0', ...(platform ? ['h.platform = ?'] : [])].join(' AND ');
    const hours = db.prepare(`SELECT SUM(CASE WHEN h.hour < 6 THEN h.minutes ELSE 0 END) late, SUM(CASE WHEN h.hour >= 6 AND h.hour < 12 THEN h.minutes ELSE 0 END) morning, SUM(h.minutes) total
      FROM play_hours h WHERE ${hf} AND h.day >= ? AND h.day <= ?`).get(...(platform ? [platform] : []), fromDay, toDay);
    if (hours.total >= 600) {
      const late = pct(hours.late, hours.total); const morning = pct(hours.morning, hours.total);
      if (late >= 10) add('late', 'After midnight', 50 + late / 2, B(`${late}%`), ` of your play with exact times happens between midnight and 6 a.m.: ${hrs(hours.late)} of it.`);
      else if (morning >= 25) add('late', 'Before noon', 48 + morning / 3, B(`${morning}%`), ' of your play with exact times happens before noon.');
    }

    // old favourites and new (a range that is not the whole record)
    if (!whole) {
      const fresh = played.filter((x) => (x.game.years[0]?.first || x.first) >= fromDay);
      const known = total - fresh.reduce((a, x) => a + x.minutes, 0);
      if (played.length >= 4 && spanDays >= 28) {
        const p = pct(known, total);
        add('known', p >= 50 ? 'Old favorites' : 'New ground', 44 + Math.abs(p - 50) / 2, p >= 50 ? [B(`${p}%`), ' of it went to games you already knew.'] : [B(`${100 - p}%`), ' of it went to games you had never played before.'],
          fresh.length ? [` ${count(fresh.length, 'game')} ${fresh.length === 1 ? 'was' : 'were'} new to you`, ', ', G(fresh[0].game), ' the biggest.'] : ' Nothing in it was new to you.');
      }
    }

    // what you start, what you finish
    const started = played.filter((x) => whole || (x.game.years[0]?.first || x.first) >= fromDay);
    if (started.length >= 5) {
      const done = started.filter((x) => x.game.state === 'finished').length;
      add('finish', 'Starting and finishing', 46 + (done ? 0 : 6), whole ? `You have played ${count(started.length, 'game')} and finished ` : `${count(started.length, 'game')} ${started.length === 1 ? 'was' : 'were'} new to you ${span} (play from before tracking counts). You have finished `, done ? [`${done}: `, B(`1 in ${Math.round((started.length / done) * 10) / 10}`), '.'] : [B('none of them'), ' yet.']);
    }

    // a taste and no more (the whole record: games left for good)
    const cutoff = dayKey(parseDay(toDay) - 90 * DAY);
    const tasted = [...games.values()].filter((g) => g.minutes > 0 && g.minutes < 60 && g.years.length && g.years.at(-1).last < cutoff && (!platform || g.plat.has(platform)));
    if (whole && tasted.length >= 3) {
      const ex = tasted.sort((a, b) => a.minutes - b.minutes)[0];
      add('tasted', 'A taste and no more', 38 + Math.min(20, tasted.length), B(count(tasted.length, 'game')), ' got less than an hour from you and never a second look. ', G(ex), ` got ${hrs(ex.minutes)}.`);
    }

    // rare company
    const t0 = parseDay(fromDay); const t1 = parseDay(toDay) + DAY;
    const rare = db.prepare(`SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0 AND a.unlocked = 1 AND a.rarity IS NOT NULL AND a.rarity < 5 AND a.unlocked_at >= ? AND a.unlocked_at < ?${platform ? ' AND e.platform = ?' : ''}`)
      .get(t0, t1, ...(platform ? [platform] : [])).n;
    if (rare >= 1) {
      const top = db.prepare(`SELECT a.name, a.rarity, e.game_id FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0 AND a.unlocked = 1 AND a.rarity IS NOT NULL AND a.unlocked_at >= ? AND a.unlocked_at < ?${platform ? ' AND e.platform = ?' : ''}
        ORDER BY a.rarity, a.unlocked_at DESC, a.id LIMIT 1`).get(t0, t1, ...(platform ? [platform] : []));
      const g = top && games.get(top.game_id);
      add('rare', 'Rare company', 48 + Math.min(20, rare), rare === 1 ? ['One of your unlocks ', span, ' is one fewer than 1 in 20 players have.'] : [B(`${rare.toLocaleString('en-US')} of your unlocks`), ` ${span} are ones fewer than 1 in 20 players have.`],
        g && top.name ? [' The rarest: ', B(top.name), ' in ', G(g), ` (${top.rarity < 10 ? (Math.round(top.rarity * 10) / 10).toFixed(1) : Math.round(top.rarity)}%).`] : '');
    }

    // under the hood: the engines (as far as IGDB names them)
    const ids = played.map((x) => x.game.id);
    const fam = new Map(); let known = 0; const withEngine = new Set();
    for (const t of db.prepare("SELECT game_id, name FROM game_tags WHERE kind = 'engine' AND game_id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids))) {
      const k = engineFamily(t.name);
      const f = fam.get(k) || { name: k, minutes: 0, games: new Set() };
      if (!f.games.has(t.game_id)) { f.minutes += per.get(t.game_id).minutes; f.games.add(t.game_id); }
      fam.set(k, f);
      if (!withEngine.has(t.game_id)) { withEngine.add(t.game_id); known += per.get(t.game_id).minutes; }
    }
    const engines = [...fam.values()].sort((a, b) => b.minutes - a.minutes);
    if (withEngine.size >= 5 && engines.length >= 2) {
      const [a, b] = engines;
      add('engine', 'Under the hood', 58 + pct(a.minutes, known) / 4, B(a.name), ` runs ${pct(a.minutes, known)}% of what you played here with a known engine (${count(a.games.size, 'game')}); ${b.name} is next at ${pct(b.minutes, known)}%.`);
    }

    // the longest day
    const big = db.prepare(`SELECT p.day, SUM(p.minutes) m FROM play_days p WHERE ${W} AND p.estimated = 0 AND p.day >= ? AND p.day <= ? GROUP BY p.day ORDER BY m DESC LIMIT 1`).get(...args, fromDay, toDay);
    if (big && big.m >= 240) {
      const lead = db.prepare(`SELECT p.game_id, SUM(p.minutes) m FROM play_days p WHERE ${W} AND p.estimated = 0 AND p.day = ? GROUP BY p.game_id ORDER BY m DESC LIMIT 1`).get(...args, big.day);
      const g = lead && games.get(lead.game_id);
      // to the minute, as Activity and the Trophy case give the same day ("10h 18m", not "10 hours")
      add('longest_day', 'The longest day', 30 + Math.min(30, big.m / 30), B(`${Math.floor(Math.round(big.m) / 60)}h${Math.round(big.m) % 60 ? ` ${Math.round(big.m) % 60}m` : ''}`), ' on ', { d: big.day, p: 'day' }, g ? [lead.m >= big.m * 0.8 ? ', nearly all of it ' : ', most of it ', G(g), '.'] : '.');
    }

    // ---- what changed: this range against the one before it, the same length (sittings with real play only)
    const t0r = parseDay(fromDay); const t1r = parseDay(toDay) + DAY;
    const sittings = (a, b) => countedSittingMemo(db, `finding-sittings:${a}:${b}:${platform}`, () => {
      const parts = sittingParts(db, `finding-sittings:${a}:${b}:${platform}`, (from, to) => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(s.minutes), 0) m FROM sessions s JOIN entries e ON e.id = s.entry_id
        WHERE s.kind = 'play' AND s.source != 'import' AND s.minutes > 0 AND e.excluded = 0 AND s.sort_time >= ? AND s.sort_time < ?${platform ? ' AND e.platform = ?' : ''}`).get(Math.max(a, from ?? a), Math.min(b, to ?? b), ...(platform ? [platform] : [])));
      const n = parts.reduce((t, p) => t + p.n, 0);
      return { n, avg: n ? parts.reduce((t, p) => t + p.m, 0) / n : null };
    });
    if (!whole && spanDays >= 28) {
      const len = t1r - t0r;
      const nowS = sittings(t0r, t1r); const before = sittings(t0r - len, t0r);
      if (nowS.n >= 10 && before.n >= 10 && before.avg > 0) {
        const change = nowS.avg / before.avg - 1;
        if (Math.abs(change) >= 0.2 && Math.abs(nowS.avg - before.avg) >= 10) {
          add('changed', change < 0 ? 'Shorter sittings' : 'Longer sittings', 40 + Math.min(25, Math.abs(change) * 40), `Your sessions got ${change < 0 ? 'shorter' : 'longer'}: `, B(hrs(nowS.avg)), ` on average ${span}, against ${hrs(before.avg)} in the ${spanDays} days before.`);
        }
      }
    }

    // comfort games: the ones you keep going back to, month after month (tracked play)
    const ids2 = played.filter((x) => x.minutes >= 60).map((x) => x.game.id);
    if (ids2.length) {
      const mine = new Set(ids2); const months = new Map();
      for (const x of playRange(db, 'p', { toDay, estimates: 'exclude' }, (from) => `SELECT game_id, COUNT(*) months, SUM(m) m, MAX(m) top FROM (SELECT p.game_id, substr(p.day, 1, 7) ym, SUM(p.minutes) m ${from} GROUP BY p.game_id, ym HAVING m >= 30) GROUP BY game_id`)) {
        const was = months.get(x.game_id); // (its months before the last few)
        if (mine.has(x.game_id)) months.set(x.game_id, was ? { ...x, months: was.months + x.months, m: was.m + x.m, top: Math.max(was.top, x.top) } : x);
      }
      const rot = [...months.values()]
        // (a game binged in one month and then dipped into is not a comfort game: no month holds most of it)
        .filter((x) => x.months >= 8 && x.top <= x.m * 0.4).sort((a, b) => b.months - a.months || b.m - a.m || a.game_id - b.game_id);
      const c = rot[0] && games.get(rot[0].game_id);
      if (c) add('comfort', 'Comfort game', 44 + Math.min(20, rot[0].months), G(c), ' has been in your rotation for ', B(`${rot[0].months} different months`), `, ${hrs(rot[0].m)} of tracked play in all.`, rot[1] && games.get(rot[1].game_id) ? [' Next: ', G(games.get(rot[1].game_id)), ` (${rot[1].months} months).`] : '');
    }

    // when you start: the usual start of a sitting with real times, weeknights and weekends (a night
    // runs to 5 a.m.: a start at 1 a.m. is late Friday, not early Saturday)
    const median = (xs) => { const v = [...xs].sort((a, b) => a - b); return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : null; };
    const starts = countedSittingMemo(db, `finding-starts:${t0r}:${t1r}:${platform}`, () => {
      const parts = sittingParts(db, `finding-starts:${t0r}:${t1r}:${platform}`, (from, to) => {
        const weeknight = []; const weekend = [];
        for (const { t } of db.prepare(`SELECT s.started_at t FROM sessions s JOIN entries e ON e.id = s.entry_id WHERE s.kind = 'play' AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL
          AND s.minutes >= 15 AND e.excluded = 0 AND s.sort_time >= ? AND s.sort_time < ?${platform ? ' AND e.platform = ?' : ''}`).all(Math.max(t0r, from ?? t0r), Math.min(t1r, to ?? t1r), ...(platform ? [platform] : []))) {
          const d = new Date(t); let h = d.getHours() + d.getMinutes() / 60; let w = d.getDay();
          if (h < 5) { h += 24; w = (w + 6) % 7; }
          (w === 5 || w === 6 ? weekend : weeknight).push(h);
        }
        return { weeknight: Float64Array.from(weeknight), weekend: Float64Array.from(weekend) };
      });
      const weeknight = parts.flatMap((p) => [...p.weeknight]); const weekend = parts.flatMap((p) => [...p.weekend]);
      return { a: median(weeknight), b: median(weekend), all: median([...weeknight, ...weekend]), weeknights: weeknight.length, weekends: weekend.length };
    });
    const clock = (h) => { const m = Math.round((h % 24) * 2) / 2; const hh = Math.floor(m) % 24; const half = m % 1 ? ':30' : ''; return hh === 0 && !half ? 'midnight' : hh === 12 && !half ? 'noon' : `${hh % 12 || 12}${half} ${hh < 12 ? 'a.m.' : 'p.m.'}`; };
    if (starts.weeknights + starts.weekends >= 12) {
      const { a, b } = starts; const both = starts.weeknights >= 6 && starts.weekends >= 6;
      if (both && Math.abs(a - b) >= 1.5) add('starts', 'When you start', 36, 'You usually start around ', B(clock(a)), ' on weeknights and around ', B(clock(b)), ' on Friday and Saturday.');
      else add('starts', 'When you start', 34, 'You usually start around ', B(clock(starts.all)), both ? ', weekends included.' : '.');
    }

    // binge or slow burn: a game that got most of its hours at once, or one taken slowly (tracked play,
    // games first played in the range, so their first week is in it)
    const fresh2 = played.filter((x) => x.minutes >= 8 * 60 && (x.game.years[0]?.first || x.first) >= fromDay).map((x) => x.game.id);
    if (fresh2.length) {
      const firstWeek = playRows(db, `SELECT p.game_id, SUM(p.minutes) m, SUM(CASE WHEN p.day < date(f.d, '+7 days') THEN p.minutes ELSE 0 END) w, MIN(p.day) d0, MAX(p.day) d1
        FROM play_days p JOIN (SELECT game_id, MIN(day) d FROM play_days WHERE excluded = 0 AND estimated = 0 GROUP BY game_id) f ON f.game_id = p.game_id
        WHERE p.excluded = 0 AND p.estimated = 0 AND p.day <= ? AND p.game_id IN (SELECT value FROM json_each(?)) GROUP BY p.game_id`, toDay, JSON.stringify(fresh2)).filter((x) => x.m >= 8 * 60);
      const binge = firstWeek.filter((x) => x.w / x.m >= 0.35).sort((a, b) => b.w / b.m - a.w / a.m || a.game_id - b.game_id)[0];
      const slow = firstWeek.filter((x) => x.w / x.m <= 0.1 && (parseDay(x.d1) - parseDay(x.d0)) / DAY >= 120).sort((a, b) => a.w / a.m - b.w / b.m || a.game_id - b.game_id)[0];
      if (binge && games.get(binge.game_id)) add('binge', 'A binge', 38 + pct(binge.w, binge.m) / 4, G(games.get(binge.game_id)), ': ', B(`${pct(binge.w, binge.m)}% of its hours`), ' came in its first week.',
        slow && games.get(slow.game_id) ? [' ', G(games.get(slow.game_id)), ` was the slow burn: ${pct(slow.w, slow.m)}% in its first week, ${hrs(slow.m)} over ${Math.round((parseDay(slow.d1) - parseDay(slow.d0)) / (30 * DAY))} months.`] : '');
      else if (slow && games.get(slow.game_id)) add('binge', 'A slow burn', 36, G(games.get(slow.game_id)), ': only ', B(`${pct(slow.w, slow.m)}% of its hours`), ` in its first week, ${hrs(slow.m)} over ${Math.round((parseDay(slow.d1) - parseDay(slow.d0)) / (30 * DAY))} months.`);
    }

    // what you finish, by length (IGDB's typical time to beat; hidden without it)
    const conflicts=catalogConflicts(db);
    const ttb = db.prepare(`SELECT g.id, COALESCE(m.ttb_main, m.ttb_extra) t FROM games g JOIN game_meta m ON m.game_id = g.id WHERE COALESCE(m.ttb_main, m.ttb_extra) > 0
      AND g.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(played.filter((x) => x.minutes >= 60 && !conflicts.has(x.game.id)).map((x) => x.game.id)));
    const shortG = ttb.filter((x) => x.t < 20 * 60); const longG = ttb.filter((x) => x.t > 60 * 60);
    // finished in the range, by the dates Year in review counts (all time: every finished game; a game
    // finished years ago and replayed now is not one you finished in this range)
    const doneHere = whole ? null : new Set(finishedIn(db, fromDay, toDay).map((f) => f.game_id));
    const fin = (xs) => xs.filter((x) => (doneHere ? doneHere.has(x.id) : games.get(x.id)?.state === 'finished')).length;
    if (shortG.length >= 4 && longG.length >= 3) {
      const fs = fin(shortG); const fl = fin(longG);
      if (fs + fl >= 2) add('finish_length', 'What you finish', 40 + Math.abs(pct(fs, shortG.length) - pct(fl, longG.length)) / 4, whole ? 'You finished ' : `${span.charAt(0).toUpperCase()}${span.slice(1)}, you finished `, B(`${fs} of ${shortG.length}`), ' games under 20 hours you played, and ', B(`${fl} of ${longG.length}`), ' over 60.');
    }

    out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return { range: { from: fromDay, to: toDay, label: r.label }, findings: out.slice(0, limit) };
  });
}
