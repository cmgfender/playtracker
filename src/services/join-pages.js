import { correction } from './changes.js';
import { samePage, openPage } from './classics.js';
import { mergeGames } from './library.js';
import { normalizeTitle } from './titles.js';
import { yearless } from './franchises/catalog.js';
import { releaseOf, splitSystem } from './franchises/parts.js';
import { copyPlatform } from './release-evidence.js';
import { assumedSql } from './assumed.js';
import { familyOf } from './platforms.js';
import { PLAYED_ON } from './playedon.js';

/** The setting that says it was done. */
export const PAGES_JOINED = 'pages_joined';

/**
 * Once per library: before 1.3.2 a play remembered or typed for another console than the one the
 * library had made a second game, "Assassin's Creed II (2009) (Xbox 360)", kept apart from the
 * first. Its plays go on the first one's page, as such a play does now. Only a game Vestigo named
 * that way itself is touched, with nothing in it but plays you typed, and only where the other page
 * is the same game (samePage). Each is a fix of its own in Recent fixes, with Undo.
 * Returns how many pages were joined.
 */
export function joinSplitPages(db, log = null) {
  let done;
  try { done = db.prepare('SELECT 1 FROM settings WHERE key = ?').get(PAGES_JOINED); } catch { return 0; }
  if (done) return 0;
  const entries = db.prepare('SELECT * FROM entries WHERE game_id = ? ORDER BY id');
  const names = Object.values(PLAYED_ON);
  const split = db.prepare(`SELECT g.id, g.title, m.igdb_id, m.release_date FROM games g LEFT JOIN game_meta m ON m.game_id = g.id
    WHERE g.merge_locked = 1 AND g.hidden = 0 AND g.title LIKE '%)' ORDER BY g.id`).all().filter((g) => names.some((n) => g.title.endsWith(` (${n})`)));
  let n = 0;
  for (const g of split) {
    // (one page that can't be read or joined stays apart; the others still join, and none is tried again,
    // so a join you undo stays undone)
    try {
      const own = entries.all(g.id);
      if (!own.length || !own.every((e) => e.account_id == null && String(e.ext_id).startsWith('playthrough:'))) continue;
      const metas = own.map((e) => JSON.parse(e.meta || '{}'));
      if (metas.some((m) => m.memory?.apart)) continue;
      const { name, system } = splitSystem(g.title);
      const title = yearless(name);
      const year = metas.map((m) => m.memory?.release_year).find(Number.isInteger) ?? (g.release_date ? new Date(g.release_date).getUTCFullYear() : null);
      const others = db.prepare('SELECT id, title FROM games WHERE id <> ? AND hidden = 0').all(g.id)
        .filter((x) => normalizeTitle(yearless(splitSystem(x.title).name)) === normalizeTitle(title)).map((x) => x.id);
      if (!others.length) continue;
      const page = samePage(db, { title, platform: copyPlatform(own[0], metas[0]), year, igdb_id: g.igdb_id || undefined,
        release: releaseOf(name, null, system) || releaseOf(name, year, system) }, others);
      if (!page) continue;
      correction(db, { kind: 'merge', label: `Put ${g.title} on the page of ${db.prepare('SELECT title FROM games WHERE id = ?').get(page).title}`, scope: { games: [page, g.id], deep: true } }, () => {
        // the hours you typed take the place of the hours assumed from achievements, as they do when
        // added on that page. Hours on another make of console are other play: both count
        const assumed = db.prepare(`SELECT id, platform FROM entries WHERE game_id = ? AND ${assumedSql('entries')}`).all(page);
        for (const e of own.filter((x) => x.playtime_min > 0 && !x.excluded)) {
          const mine = assumed.filter((a) => familyOf(a.platform) === familyOf(e.platform));
          for (const a of mine) db.prepare('DELETE FROM entries WHERE id = ?').run(a.id);
          if (assumed.length && !mine.length) db.prepare("UPDATE entries SET meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.keep_assumed', json('true')) WHERE id = ?").run(e.id);
        }
        mergeGames(db, page, [g.id]);
        openPage(db, page);
        const base = db.prepare('SELECT title FROM games WHERE id = ?').get(page).title;
        db.prepare('UPDATE entries SET title = ? WHERE game_id = ? AND account_id IS NULL AND title = ?').run(base, page, g.title);
      });
      n++;
    } catch (e) { log?.warn?.(`Could not put game ${g.id} on one page with its other consoles: ${e.message}`); }
  }
  db.prepare("INSERT INTO settings(key, value) VALUES (?, '1') ON CONFLICT(key) DO NOTHING").run(PAGES_JOINED);
  return n;
}
