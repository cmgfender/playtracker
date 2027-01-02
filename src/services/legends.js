// Legends: the stories in a career. Where Insights digs for findings and Milestones hands out badges,
// a legend follows one thread from where it began to where it stands:
//   series      a franchise (your Zelda career) - with its timeline, eras and versions (franchises.js)
//   maker       the people behind the games (your Nintendo career), curated and from IGDB's developers
//   generation  a console generation (your Xbox 360 and PS3 era)
//   trend       something games were into for a while (when space marines were cool)
//   genre       a kind of game, or the world it keeps (your role-playing career, your horror years)
//   platform    where you played (your Xbox career)
//   era         a stretch of your life you name (college, high school): what you played in it
//   career      all of it
// Every legend also says where it stands: its share of the career and its place among its kind.
// The data: src/data/legends/ (generations, makers, trends, genres) and src/data/franchises/ (series).

import { HttpError } from '../util.js';
import { PLAYED_ON } from './playedon.js';
import { dayKey, isKept, unnamedGames, namedKey, playedGameIds, keptMemo, keptLibraryMemo, libraryMemo, letGo } from './stats.js';
import { franchiseIndex, franchiseList, franchiseDetail } from './franchises.js';
import { milestones } from './milestones.js';
import { membership, unitGame, careerGames } from './legends/members.js';
import { isConsole } from './legends/consoles.js';
import { GENS, GEN_BY_ID, MAKER_BY_ID, TREND_LIST, TREND_BY_ID, GENRE_LIST, GENRE_BY_ID } from './legends/catalog.js';
import { listEras, suggestEras, dismissedEras } from './legends/eras.js';
import { studioIndex, studioDetail, studioBrief, studiosToFind, knownStudio } from './studios.js';
import { careerPlays, windowPlays, platformPlays, brief, tell } from './legends/story.js';

export { addEra, updateEra, removeEra, listEras, dismissEra } from './legends/eras.js';
export const LEGEND_KINDS = ['series', 'developer', 'maker', 'generation', 'trend', 'genre', 'platform', 'era', 'career'];

/** A trend shows up from this many of its games in a library. */
const TREND_MIN_GAMES = 2;
/** A genre, from this many: one horror game is not a horror career. */
const GENRE_MIN_GAMES = 3;
const PLATFORM_NAMES = { __proto__: null, steam: 'Steam', xbox: 'Xbox', psn: 'PlayStation', retroachievements: 'RetroAchievements', romm: 'RomM', gamevault: 'GameVault', lichess: 'Lichess', guildwars2: 'Guild Wars 2', questarr: 'Questarr', chesscom: 'Chess.com', activitywatch: 'ActivityWatch', pcgames: 'PC games', gamescrobbler: 'GameScrobbler', tetrio: 'TETR.IO', drop: 'Drop', gaseous: 'Gaseous', onlinego: 'Online-Go', homeassistant: 'Home Assistant', rescuetime: 'RescueTime', zaparoo: 'Zaparoo', muos: 'muOS', lishogi: 'Lishogi', tachi: 'Tachi', itch: 'itch.io', nintendo: 'Nintendo Switch', switch: 'Nintendo Switch (imported games)', manual: 'games added by hand' };
// (a console you typed by its key: its own name, Xbox 360 and not X360)
const platformName = (p) => PLATFORM_NAMES[p] || (p !== 'xbox' && PLAYED_ON[p]) || (/^(?:pc|gog|ea|vr|ps[1-5])$/.test(p) ? p.toUpperCase() : String(p).replace(/^\w/, (c) => c.toUpperCase()));
// a place play happened: a console by its own name (a Switch you played on is not "imported games"), else the platform's
const placeName = (p) => (isConsole(p) ? PLAYED_ON[p] : platformName(p));

// (a generation's members are a game's play on its consoles; a series' can be parts of a game - see legends/members.js)
const unitAt = (units, id) => { const x = units?.get(id); return x && unitGame(x); };
const playsOf = (m, ids) => careerPlays((ids || []).map((id) => unitAt(m.genUnits, id) ?? unitAt(m.placeUnits, id) ?? m.units?.get(id) ?? m.games.get(id)).filter(Boolean));
/** The plays of a platform legend (legends/members.js placeLegends): its units, with whether each was played there at all. */
const placePlays = (m, place) => { const us = (m.sets.place?.get(place) || []).map((id) => unitAt(m.placeUnits, id)).filter(Boolean); return careerPlays(us).map((p, i) => ({ ...p, seen: us[i].seen })); };
const eraWindow = (era, today) => ({ from: era.from, to: era.to && era.to < today ? era.to : today });
const weeksOf = (w) => Math.max(1, (new Date(`${w.to}T12:00`) - new Date(`${w.from}T12:00`)) / (7 * 86_400_000));
const round1 = (n) => Math.round(n * 10) / 10;
const minutesOf = (plays) => plays.reduce((a, p) => a + p.minutes, 0);

/** A kind's legends by minutes, the most played first: [[id, minutes]]; of those with at least `least` games. */
const rankOf = (m, kind, least = 1) => [...m.sets[kind]].filter(([, ids]) => ids.length >= least).map(([id, ids]) => [id, minutesOf(playsOf(m, ids))]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);

/**
 * Where every legend stands: the career's minutes, and each kind's legends by minutes, the most played
 * first ({ total, rank: { maker: [[id, minutes]], ... } }). A legend with no time has no place. (A series: seriesStandings.)
 */
function standings(db, now) {
  return keptLibraryMemo(db, `legends:standing:${dayKey(now)}`, () => {
    const m = membership(db, { now });
    const rank = {};
    const least = { trend: TREND_MIN_GAMES, genre: GENRE_MIN_GAMES };
    for (const kind of ['maker', 'generation', 'trend', 'genre']) {
      rank[kind] = rankOf(m, kind, least[kind]);
    }
    // platforms: where it was played (a console, else Steam, a PC), as Legends lists them
    rank.platform = [...(m.sets.place || [])].map(([id]) => [id, minutesOf(placePlays(m, id))]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
    return { total: [...m.games.values()].reduce((a, g) => a + g.minutes, 0), rank };
  });
}

/**
 * A series' membership and standing, from the part of it a series page needs: no makers, trends,
 * genres or consoles worked out (two thirds of the wait on a big library, and none of it shown).
 */
function seriesCareer(db, now) {
  const { games, units, seriesNames, seriesSets } = careerGames(db, { now });
  return { games, units, seriesNames, sets: { series: seriesSets } };
}
const seriesStandings = (db, now) => keptMemo(db, `legends:standing:series:${dayKey(now)}`, () => {
  const m = seriesCareer(db, now);
  // (the series the list shows: one you have only a demo or a soundtrack of is not among them)
  const index = franchiseIndex(db, { now });
  return { total: [...m.games.values()].reduce((a, g) => a + g.minutes, 0), rank: { series: rankOf(m, 'series').filter(([id]) => index.get(id)?.totals.games > 0) } };
});

/** Dated play on no console (Steam, a PC, a phone): { minutes, share (% of the career), from, to (years), places: [{ id, name, minutes }] } | null. */
function offConsole(places, total) {
  const by = new Map(); let minutes = 0; let from = null; let to = null;
  for (const [ym, x] of places || []) for (const [p, mm] of x) {
    if (isConsole(p) || !(mm > 0)) continue;
    by.set(p, (by.get(p) || 0) + mm); minutes += mm;
    const y = Number(ym.slice(0, 4)); if (from == null || y < from) from = y; if (to == null || y > to) to = y;
  }
  if (!(minutes >= 60)) return null;
  return { minutes: Math.round(minutes), share: total > 0 ? round1((minutes / total) * 100) : null, from, to,
    places: [...by].sort((a, b) => b[1] - a[1]).map(([id, mm]) => ({ id, name: placeName(id), minutes: Math.round(mm) })) };
}

/**
 * The Legends page: your eras, then the legends found in your library, the most played first.
 * { career, eras: [...], suggested: [...] (eras found in your play, to adopt), series: [...] (the top 8; `series_total` in all), makers, generations (oldest first), trends, genres, platforms }
 * A card: { kind, id, name, tagline?, games, played, minutes, from, to (the years you played it), top, covers }.
 */
/**
 * The most played series, as Legends' first page lists them. Kept by itself: it is a few cards, and the
 * series pages' whole index need not be held for it (a server with very little memory lets that go).
 */
export const topSeries = (db, { now = Date.now() } = {}) => libraryMemo(db, `legends:series-top:${dayKey(now)}`, () => franchiseList(db, { now, limit: 8 }));

const homeKey = (today, eras, settings, unnamed) => `legends:home:${today}:${JSON.stringify(eras)}:${dismissedEras(settings).join(',')}${namedKey(unnamed)}`;
/** Is the Legends page's answer there already (isKept)? */
export const legendsKept = (db, settings, { now = Date.now(), named = false } = {}) => isKept(db, homeKey(dayKey(now), listEras(settings), settings, unnamedGames(db, named)));

/** (named: no card's top game or cover is a hidden game, and no era found in your play is called after one.) */
export function legends(db, settings, { now = Date.now(), named = false } = {}) {
  const today = dayKey(now);
  const unnamed = unnamedGames(db, named);
  const eras = listEras(settings);
  return keptLibraryMemo(db, homeKey(today, eras, settings, unnamed), () => {
    // (the games first, then the series, whose index can go before the rest: on a very small server they do not all fit)
    careerGames(db, { now });
    const fr = topSeries(db, { now });
    letGo(db, 'franchises:');
    const m = membership(db, { now });
    const card = (kind, id, name, plays, extra = {}) => ({ kind, id, name, ...extra, ...brief(plays, unnamed) });
    const eraUnlocks = db.prepare(`SELECT COUNT(*) n, COUNT(DISTINCT e.game_id) games FROM achievements a JOIN entries e ON e.id = a.entry_id
      WHERE e.excluded = 0 AND a.unlocked = 1 AND a.unlocked_at >= ? AND a.unlocked_at < ?`);
    const byMinutes = (a, b) => b.minutes - a.minutes || b.games - a.games || a.name.localeCompare(b.name);
    const all = careerPlays([...m.games.values()]);
    return {
      // (its games played: the count every page uses)
      career: { ...card('career', 'all', 'Your career', all), played: playedGameIds(db).size },
      // an era also counts what was unlocked in it: consoles that report no playtime (the Xbox 360) leave only that
      eras: eras.map((e) => {
        const w = eraWindow(e, today);
        const u = eraUnlocks.get(new Date(`${w.from}T00:00`).getTime(), new Date(`${w.to}T00:00`).getTime() + 86_400_000);
        const plays = windowPlays(db, m.games, w.from, w.to);
        return card('era', String(e.id), e.name, plays, { from_day: e.from, to_day: e.to, note: e.note, unlocks: u.n, unlock_games: u.games, weekly: round1(minutesOf(plays) / 60 / weeksOf(w)) });
      }),
      suggested: suggestEras(db, settings, { today, platformName: placeName, places: m.places, consoleEnds: m.consoleEnds, unnamed }),
      series: fr.items.map((f) => ({ kind: 'series', id: f.id, name: f.name, games: f.games, played: f.played, minutes: f.minutes, from: f.first_day ? Number(f.first_day.slice(0, 4)) : null, to: f.last_day ? Number(f.last_day.slice(0, 4)) : null,
        covers: f.covers.slice(0, 3), mainline: f.mainline, your_era: f.your_era?.name || null })),
      series_total: fr.total,
      makers: [...m.sets.maker].map(([id, ids]) => card('maker', id, MAKER_BY_ID.get(id)?.name || m.studios.get(id), playsOf(m, ids))).filter((c) => c.played > 0).sort(byMinutes).slice(0, 24),
      generations: GENS.filter((g) => m.sets.generation.has(g.id)).map((g) => card('generation', g.id, g.name, playsOf(m, m.sets.generation.get(g.id)), { tagline: g.short, from_day: g.fromDay, to_day: g.toDay })),
      // play on a computer (or a phone): alongside every generation, in none of them
      off_console: offConsole(m.places, minutesOf(all)),
      trends: TREND_LIST.filter((t) => (m.sets.trend.get(t.id) || []).length >= TREND_MIN_GAMES).map((t) => card('trend', t.id, t.name, playsOf(m, m.sets.trend.get(t.id)), { tagline: t.tagline, peak: { from: t.from, to: t.to } }))
        .filter((c) => c.played > 0).sort(byMinutes),
      genres: GENRE_LIST.filter((g) => (m.sets.genre.get(g.id) || []).length >= GENRE_MIN_GAMES).map((g) => card('genre', g.id, g.name, playsOf(m, m.sets.genre.get(g.id)), { tagline: g.tagline }))
        .filter((c) => c.played > 0).sort(byMinutes),
      // by the console it was played on (a PS4 game on your PS5 is the PS5's), else where (Steam, a PC)
      platforms: [...(m.sets.place?.keys() || [])].map((id) => card('platform', id, placeName(id), placePlays(m, id))).filter((c) => c.played > 0).sort(byMinutes),
    };
  });
}

/**
 * The studios, each with the games that credit it: narrower than Makers, with no parent company and no
 * publisher. A game two studios made counts once for each. A well-known studio's own list
 * (data/studios.js) also brings its games that came with no credit.
 */
function developerIndex(db, now) {
  return libraryMemo(db, `legends:credits:${dayKey(now)}`, () => {
    const { games } = careerGames(db, { now });
    const { credits } = studioIndex(db, { now });
    const items = [];
    for (const [id, { name, ids }] of credits) items.push({ kind: 'developer', id, name, ...brief(careerPlays([...ids].map((x) => games.get(x)).filter(Boolean))), ...studioBrief(db, id, { now }) });
    items.sort((a, b) => b.minutes - a.minutes || b.games - a.games || a.name.localeCompare(b.name));
    const rank = { developer: items.filter((c) => c.minutes > 0).map((c) => [c.id, c.minutes]) };
    const total = [...games.values()].reduce((sum, g) => sum + g.minutes, 0);
    return { items, standing: { total, rank } };
  });
}

/** Every studio with a game of yours, the most played first, and the well-known ones you have nothing of. */
export function developers(db, { now = Date.now() } = {}) {
  return { items: developerIndex(db, now).items, others: studiosToFind(db, { now }) };
}

/** One legend's story, or null: { kind, id, name, tagline, window, totals, chapters, years, months, games, series, platforms, ...its kind's own }. */
export function legend(db, settings, kind, id, { now = Date.now() } = {}) {
  if (!LEGEND_KINDS.includes(kind)) throw new HttpError(400, `kind must be one of ${LEGEND_KINDS.join(', ')}`);
  const today = dayKey(now);
  const eras = listEras(settings);
  return keptLibraryMemo(db, `legends:one:${kind}:${id}:${today}:${kind === 'era' ? JSON.stringify(eras) : ''}`, () => {
    const m = kind === 'series' || kind === 'developer' ? seriesCareer(db, now) : membership(db, { now });
    const L = { kind, id: String(id), today, seriesNames: m.seriesNames, window: null };
    let own = {};
    if (kind === 'series') {
      const f = franchiseDetail(db, id, { now });
      if (!f) return null;
      Object.assign(L, { id: f.id, name: f.name, tagline: f.curated ? null : 'A series in your library', series: f, plays: playsOf(m, m.sets.series.get(f.id)),
        // counted as the Series page counts it: two editions of one entry are one game, an add-on is none
        count: { games: f.games, played: f.played, finished: f.finished } });
      own = { series_detail: f };
    } else if (kind === 'developer') {
      // (any name a studio goes by opens its page; a well-known one has a page with no game of yours too)
      const known = knownStudio(id);
      const credit = studioIndex(db, { now }).credits.get(known?.id || id);
      if (!credit && !known) return null;
      const ids = credit?.ids || new Set();
      Object.assign(L, { id: known?.id || id, name: known?.name || credit.name, tagline: 'Games in your library that credit this studio, including the ones it made with others.', plays: careerPlays([...ids].map((x) => m.games.get(x)).filter(Boolean)) });
      own = { studio_detail: studioDetail(db, { id: L.id, name: L.name, ids, seriesNames: m.seriesNames, now }) };
    } else if (kind === 'maker') {
      const name = MAKER_BY_ID.get(id)?.name || m.studios.get(id);
      if (!name) return null;
      Object.assign(L, { name, tagline: MAKER_BY_ID.has(id) ? 'The games they made and published' : 'A studio you keep coming back to', plays: playsOf(m, m.sets.maker.get(id)) });
      own = { studio_detail: studioDetail(db, { name, ids: new Set(m.sets.maker.get(id)), seriesNames: m.seriesNames, now }) };
    } else if (kind === 'generation') {
      const g = GEN_BY_ID.get(id);
      if (!g) return null;
      // (yourTo: when it ended for you - your play moved to the next consoles; see legends/members.js)
      const yourTo = m.genEnds?.get(id) ?? null;
      // the consoles of it you played on, the most played first
      const cons = new Map();
      for (const uid of m.sets.generation.get(id) || []) for (const [k, v] of m.genUnits.get(uid)?.u.consoles || []) cons.set(k, (cons.get(k) || 0) + v);
      Object.assign(L, { name: g.name, tagline: g.note, gen: { ...g, yourTo }, plays: playsOf(m, m.sets.generation.get(id)),
        consoles: [...cons].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => PLAYED_ON[k] || k) });
      // where your play went next: the first game on a later generation's consoles
      if (g.toDay) {
        let next = null;
        for (const later of GENS.filter((x) => x.index > g.index)) for (const uid of m.sets.generation.get(later.id) || []) {
          const x = m.genUnits.get(uid); const d = x?.u.years[0]?.first;
          if (d && (!next || d < next.day)) next = { day: d, console: [...x.u.consoles].sort((a, b) => b[1] - a[1])[0]?.[0], game: { id: x.g.id, title: x.g.title } };
        }
        if (next) L.next = { name: PLAYED_ON[next.console] || 'next consoles', day: next.day, game: next.game };
      }
      own = { generation: { short: g.short, from_day: g.fromDay, to_day: g.toDay, your_to_day: yourTo } };
    } else if (kind === 'trend') {
      const t = TREND_BY_ID.get(id);
      if (!t) return null;
      Object.assign(L, { name: t.name, tagline: t.tagline, trend: t, plays: playsOf(m, m.sets.trend.get(id)) });
      own = { peak: { from: t.from, to: t.to } };
    } else if (kind === 'genre') {
      const g = GENRE_BY_ID.get(id);
      if (!g || (m.sets.genre.get(id) || []).length < GENRE_MIN_GAMES) return null;
      Object.assign(L, { name: g.name, tagline: g.tagline, plays: playsOf(m, m.sets.genre.get(id)) });
    } else if (kind === 'platform') {
      if (m.sets.place?.has(id)) {
        Object.assign(L, { name: placeName(id), tagline: isConsole(id) ? 'Everything you played on it' : 'Everything you played there', plays: placePlays(m, id) });
      } else {
        // a store's own id (an older link: /legend/platform/psn): everything on that account, whatever the console
        if (!m.sets.platform.has(id)) return null;
        Object.assign(L, { name: platformName(id), tagline: 'Everything you played there', plays: platformPlays(db, m.games, id) });
      }
    } else if (kind === 'era') {
      const e = eras.find((x) => String(x.id) === String(id));
      if (!e) return null;
      const w = eraWindow(e, today);
      // the whole record's pace, to set the era's against
      const all = [...m.games.values()];
      const firsts = all.map((g) => g.years[0]?.first).filter(Boolean).sort();
      const datedAll = all.reduce((a, g) => a + g.dated, 0);
      const weeks = firsts[0] ? Math.max(1, (new Date(`${today}T12:00`) - new Date(`${firsts[0]}T12:00`)) / (7 * 86_400_000)) : 0;
      Object.assign(L, { name: e.name, tagline: e.note || 'An era of your own', era: e, window: w, plays: windowPlays(db, m.games, w.from, w.to),
        allFirst: new Map(all.filter((g) => g.years[0]).map((g) => [g.id, g.years[0].first])), careerWeekly: weeks ? datedAll / 60 / weeks : 0 });
      const unlockedIn = db.prepare('SELECT COUNT(*) n FROM achievements a JOIN entries e ON e.id = a.entry_id WHERE e.excluded = 0 AND a.unlocked = 1 AND a.unlocked_at >= ? AND a.unlocked_at < ?');
      const unlocks = (x) => unlockedIn.get(new Date(`${x.from}T00:00`).getTime(), new Date(`${x.to}T00:00`).getTime() + 86_400_000).n;
      L.achievements = unlocks(w);
      // an era still going: the last 30 days against the era so far
      if (!e.to || e.to >= today) {
        const since = dayKey(new Date(`${today}T12:00`).getTime() - 29 * 86_400_000);
        const from30 = since > w.from ? since : w.from;
        const recent = db.prepare('SELECT COALESCE(SUM(minutes), 0) m FROM play_days WHERE excluded = 0 AND estimated IN (0, 1) AND day >= ? AND day <= ?').get(from30, today).m;
        L.pace = { recent: recent / 60 / weeksOf({ from: from30, to: today }), days: Math.round(weeksOf({ from: from30, to: today }) * 7) + 1 };
      }
      // every era side by side: the same few measures of each, so one can be set against another
      const measured = eras.map((x) => {
        const xw = eraWindow(x, today);
        const plays = xw.from <= today ? windowPlays(db, m.games, xw.from, xw.to) : [];
        const minutes = minutesOf(plays);
        return { id: String(x.id), name: x.name, from: x.from, to: x.to, minutes: Math.round(minutes), weekly: round1(minutes / 60 / weeksOf(xw)), games: plays.filter((p) => p.minutes > 0).length,
          fresh: plays.filter((p) => L.allFirst.get(p.game.id) >= xw.from).length, achievements: xw.from <= today ? unlocks(xw) : 0, top: plays.sort((a, b) => b.minutes - a.minutes)[0]?.game.title || null };
      });
      L.compare = { eras: measured, career: { minutes: Math.round(all.reduce((a, g) => a + g.minutes, 0)), weekly: round1(L.careerWeekly) } };
      // the badges earned in it (Milestones has them all)
      const ms = milestones(db, { now, all: true, limit: 5000 }).reached.filter((x) => x.day && x.precision !== 'year' && x.day >= w.from && x.day <= w.to);
      own = { era: e, milestones: [...ms.filter((x) => x.notable), ...ms.filter((x) => !x.notable)].slice(0, 12), compare: L.compare };
    } else {
      Object.assign(L, { id: 'all', name: 'Your career', tagline: 'Everything, from the first game on record', plays: careerPlays([...m.games.values()]) });
      L.count = { ...L.count, played: playedGameIds(db).size };
    }
    if (kind !== 'era') L.achievements = L.plays.reduce((a, p) => a + (p.game.unlocked || 0), 0);
    const story = tell(L);
    // where it stands: its share of all the time on record, and its place among its kind
    const st = kind === 'series' ? seriesStandings(db, now) : kind === 'developer' ? developerIndex(db, now).standing : standings(db, now);
    const list = st.rank[kind] || null;
    const at = list ? list.findIndex((x) => x[0] === L.id) : -1;
      // (first of one is no place: left out)
    const ranked = at >= 0 && list.length > 1;
    const standing = { share: st.total > 0 && kind !== 'career' ? round1((story.totals.minutes / st.total) * 100) : null, rank: ranked ? at + 1 : null, of: ranked ? list.length : null,
      achievements: L.achievements || 0, weekly: kind === 'era' ? round1(story.totals.minutes / 60 / weeksOf(L.window)) : null };
    return { kind, id: L.id, name: L.name, tagline: L.tagline || null, window: L.window, standing, ...story, ...own };
  });
}
