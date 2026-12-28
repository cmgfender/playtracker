// Overwatch: from the page Blizzard sends when you ask for your own data (battle.net, privacy). It is one long
// page of tables, each under its name. Two are read: "Hero Stat" (what you did with each hero in each mode, the
// time played among it) and "Player Map Stat" (matches entered and won on each map). The rest, such as chats,
// purchases and addresses, is not looked at or kept.
import { cells, elements, plain } from './callofduty.js';
import { normalizeTitle } from './titles.js';

/** The setting the numbers are kept in: they are the player's, whatever platform it was played on. */
const KEPT = 'overwatch_stats';
const HEROES = 'hero stat';
const MAPS = 'player map stat';
const MOST_SECONDS = 200_000 * 3600; // longer than Overwatch has existed: not a time

export const isBlizzardReport = (text) => /<h[1-6][^>]*>\s*(hero stat|player map stat)\s*<\/h/i.test(text);
/** Overwatch and Overwatch 2, one game under two names. */
export const isOverwatch = (title) => /^overwatch( 2)?( (standard|origins|legendary|game of the year) edition)?$/.test(normalizeTitle(title || ''));

/** "Final Rpl {0}:Blow:Blows;" is "Final Blows": the page has the game's own text, with both forms of a word. */
const named = (stat) => stat.replace(/(?:\brpl )?\{0\}:[^:;]*:([^:;]*);/gi, '$1').replace(/\s+/g, ' ').trim().toLowerCase();
const amount = (v) => { const n = /^\d+(\.\d+)?(e\+?\d+)?$/i.test(v || '') ? Number(v) : NaN; return n > 0 && n < 1e15 ? n : 0; };

/** A table's rows as { hero|map, mode, season, stat, value }. The largest of one listed twice: a joined account's leftovers follow its total. */
function read(inside) {
  const rows = inside.split(/<tr(?=[\s>])[^>]*>/i).slice(1);
  const head = cells(rows[0] || '').map((x) => x.toLowerCase());
  const col = (name) => head.indexOf(name);
  const at = { of: Math.max(col('hero'), col('map')), mode: col('stat context type'), season: col('stat context name'), stat: col('stat'), value: col('amount') };
  const out = new Map();
  if (at.of < 0 || at.stat < 0 || at.value < 0) return out;
  for (const r of rows.slice(1)) {
    const c = cells(r);
    const value = amount(c[at.value]);
    if (!value || !c[at.stat]) continue;
    const row = { of: c[at.of] || '', mode: (c[at.mode] || '').toUpperCase(), season: c[at.season] || '', stat: named(c[at.stat]), value };
    const key = JSON.stringify([row.of, row.mode, row.season, row.stat]);
    if (!(out.get(key)?.value >= value)) out.set(key, row);
  }
  return out;
}
const sum = (rows, stat, only = () => true) => rows.reduce((n, r) => (r.stat === stat && only(r) ? n + r.value : n), 0);
const ranked = (r) => r.mode === 'RANKED' || /\branked\b/i.test(r.season);

/** { minutes, stats } of a page's text. The page has the same tables twice, once with names and once with ids: the fuller one counts, not both. */
export function overwatchStats(files) {
  const heroes = []; const maps = [];
  for (const f of files) {
    let title = '';
    for (const [name, inside] of elements(f.text, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table'])) {
      if (name !== 'table') { title = plain(inside).toLowerCase(); continue; }
      if (title === HEROES) heroes.push([...read(inside).values()]); else if (title === MAPS) maps.push([...read(inside).values()]);
    }
  }
  const time = (rows) => sum(rows, 'time played', (r) => r.value < MOST_SECONDS);
  const names = (rows) => new Set(rows.map((r) => r.of).filter((x) => x && !/^0x/i.test(x))).size;
  const fullest = (tables, of) => tables.sort((a, b) => of(b) - of(a) || names(b) - names(a))[0] || [];
  const h = fullest(heroes, time); const m = fullest(maps, (rows) => sum(rows, 'map enters'));
  const by = new Map();
  for (const r of h) if (r.stat === 'time played' && r.value < MOST_SECONDS && r.of && !/^0x/i.test(r.of)) by.set(r.of, (by.get(r.of) || 0) + r.value);
  const most = [...by].sort((a, b) => b[1] - a[1]);
  const minutes = Math.round(time(h) / 60);
  const [played, won] = [sum(m, 'map enters'), sum(m, 'map wins')];
  const n = (label, value) => ({ label, value: Math.round(value), format: 'number' });
  const t = (label, seconds) => ({ label, value: Math.round(seconds / 60), format: 'minutes' });
  const stats = [
    { label: 'Most played hero', value: most[0]?.[0] || '', format: 'text' },
    n('Matches won', won),
    { label: 'Matches won, share', value: played >= won ? Math.round((won / played) * 1000) / 10 || 0 : 0, format: 'percent' },
    n('Eliminations', sum(h, 'eliminations')),
    n('Final blows', sum(h, 'final blows')),
    t('Time in ranked matches', sum(h, 'time played', (r) => ranked(r) && r.value < MOST_SECONDS)),
    n('Matches played', played),
    t('Time in matches', time(h)),
    n('Damage to heroes', sum(h, 'hero damage done')),
    n('Healing done', sum(h, 'healing done')),
    n('Deaths', sum(h, 'deaths')),
    n('Heroes played', by.size),
    ...most.slice(0, 5).map(([hero, s]) => t(`Time as ${hero}`.slice(0, 80), s)),
  ].filter((s) => s.value);
  return { minutes, stats };
}

export function overwatch(files) {
  const { minutes, stats } = overwatchStats(files);
  if (!stats.length) return { rows: [], left_out: 0, notes: ['There is no Overwatch play in this page. The numbers can only be read from a page in English.'] };
  return { rows: [{ title: 'Overwatch 2', platform: 'battlenet', playtime_minutes: minutes }], left_out: 0, notes: [], place: (db, rows) => place(db, rows, stats) };
}

/**
 * Blizzard adds up every platform you played on, and an account that counts Overwatch has its share of those hours
 * already. So where one does, only the numbers are taken. They are kept for the game, and replaced by the next page's.
 */
function place(db, rows, stats) {
  const accounts = db.prepare("SELECT e.title, g.title game FROM entries e JOIN games g ON g.id = e.game_id WHERE e.account_id IS NOT NULL AND e.excluded = 0 AND e.playtime_min > 0 AND (e.title LIKE 'overwatch%' OR g.title LIKE 'overwatch%')").all();
  const counted = accounts.some((e) => isOverwatch(e.title) || isOverwatch(e.game));
  // (one here already, under either name, keeps its name)
  const mine = db.prepare("SELECT title FROM games WHERE title LIKE 'overwatch%' ORDER BY id").all().find((g) => isOverwatch(g.title));
  const hours = Math.round((rows[0]?.playtime_minutes || 0) / 60).toLocaleString('en-US');
  return {
    rows: counted ? [] : rows.filter((r) => r.playtime_minutes > 0).map((r) => ({ ...r, title: mine?.title || r.title })),
    counted: counted ? 1 : 0,
    notes: [`${stats.length} of your Overwatch numbers will show on the game’s page and the Overwatch series page.`,
      ...(counted ? [`Blizzard counts ${hours}h in matches on all platforms together. An account in Vestigo already counts Overwatch, so these hours are not added.`] : ['The hours are time in matches, on all platforms together.'])],
    then: () => db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEPT, JSON.stringify({ stats, at: Date.now() })),
  };
}

/** What is kept for whichever of these games is Overwatch, as services/gamestats.js shows it. */
export function overwatchKept(db, ids) {
  let kept;
  try { kept = JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(KEPT)?.value || 'null'); } catch { kept = null; }
  if (!Array.isArray(kept?.stats) || !kept.stats.length) return [];
  // (someone with both names in the library sees them once on the series page: with the one played most)
  const game = db.prepare(`SELECT g.id, g.title FROM games g LEFT JOIN entries e ON e.game_id = g.id AND e.excluded = 0
    WHERE g.id IN (SELECT value FROM json_each(?)) GROUP BY g.id ORDER BY COALESCE(SUM(e.playtime_min), 0) DESC, g.id`).all(JSON.stringify(ids)).find((g) => isOverwatch(g.title));
  return game ? [{ game_id: game.id, entry_id: null, platform: 'battlenet', account_name: null, title: game.title, read_at: kept.at, stats: kept.stats }] : [];
}
