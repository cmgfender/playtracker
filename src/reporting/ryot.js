// Ryot (github.com/IgnisDA/ryot), the self-hosted tracker, through its "Generic Json" integration: a
// private link that takes Ryot's own export format.
//
// What Ryot does with it decides what is sent:
//  - A finished game is added as a completed entry, and sent again it is added again. So each one goes
//    ONCE, with its whole time and dates, and never a second time.
//    When the answer to one is lost, nothing can tell whether it arrived: it goes on the "Completed"
//    list instead, which does no harm twice. So Ryot is asked for an answer just before, and a server
//    that is off leaves nothing in doubt.
//  - The time on an entry can't be changed later. So a game still being played sends no time: it goes
//    on Ryot's "In Progress" list, and its hours follow when it is finished.
//  - An entry without an end date is dated today. So a finished game whose day is unknown only goes on
//    the "Completed" list.
//  - Ryot finds games by IGDB id: a game IGDB has not matched can't be sent.
// Ryot queues what it is sent and answers before reading it, so a mistake there shows only in Ryot.
import { ReportError, address, request } from './common.js';

const LISTS = { playing: 'In Progress', backlog: 'Watchlist', wishlist: 'Watchlist' };
const iso = (t) => new Date(t).toISOString();

/** Midday of a full local day ('2025-03-09'), or null: a year or a month alone is no day. */
function midday(day) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime() : null;
}

/** When a game was finished: the day you gave, else its last play when that fits what you gave. */
function finishedAt(g) {
  const said = [g.completed_on, g.beaten_on].filter(Boolean);
  for (const d of said) { const t = midday(d); if (t) return t; }
  if (!g.last_played) return null;
  if (!said.length) return g.last_played;
  const d = new Date(g.last_played);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return said.some((s) => day.startsWith(s)) ? g.last_played : null;
}

export const ryot = {
  id: 'ryot',
  label: 'Ryot',
  about: 'Your self-hosted Ryot gets each game you finish, with its hours, dates and rating, and lists what you are playing or plan to play.',
  site: 'https://github.com/IgnisDA/ryot',
  onPhone: true,
  fields: [{ key: 'url', label: 'Your Ryot link', secret: true, placeholder: 'https://ryot.example.com/_i/int_...',
    help: 'In Ryot, open Settings › Integrations, add “Generic Json”, and copy the link it gives you.' }],
  notes: [
    'Each finished game is sent once, because Ryot would add it again. If its hours change later, change them in Ryot.',
    'If the connection drops just as a finished game is sent, it goes on Ryot’s Completed list instead of being added twice. Check its hours there.',
    'Games you are still playing go on Ryot’s In Progress list. Their hours follow when you finish them.',
    'Ryot finds games through IGDB, so IGDB must be set up in Ryot, and a game needs a match in Vestigo.',
  ],

  check(config) {
    const url = address(config.url);
    if (!/\/_i\/[^/]+$/.test(new URL(url).pathname)) throw new ReportError('A Ryot integration link has /_i/ in it. Copy it from Ryot again', { status: 400, field: 'url' });
    return { url };
  },
  where: (config) => new URL(config.url).host,

  rows({ db }) {
    const all = db.prepare(`SELECT g.id, g.title, g.status, g.rating, g.started_on, g.beaten_on, g.completed_on, m.igdb_id,
        COALESCE(SUM(CASE WHEN e.excluded = 0 AND e.ext_id NOT LIKE 'assumed:%' THEN e.playtime_min END), 0) minutes,
        MAX(CASE WHEN e.excluded = 0 THEN e.last_played_at END) last_played
      FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
      WHERE g.hidden = 0 AND g.status IN ('beaten', 'completed', 'playing', 'backlog', 'wishlist')
      GROUP BY g.id ORDER BY g.title COLLATE NOCASE`).all();
    // finished games that left without an answer, and may be there
    const doubt = new Set(db.prepare(`SELECT key FROM reports_sent t WHERE target = 'ryot:trying' AND sig = 'left'
      AND NOT EXISTS (SELECT 1 FROM reports_sent s WHERE s.target = 'ryot' AND s.key = t.key)`).all().map((r) => r.key));
    const rows = new Map();
    let unmatched = 0;
    for (const g of all) {
      if (!g.igdb_id) { unmatched++; continue; }
      const item = { lot: 'video_game', source: 'igdb', source_id: g.title, identifier: String(g.igdb_id), reviews: [], collections: [], seen_history: [] };
      const done = g.status === 'beaten' || g.status === 'completed';
      const ended = done && !doubt.has(`done:${g.igdb_id}`) ? finishedAt(g) : null;
      if (ended) {
        const started = midday(g.started_on);
        item.seen_history.push({
          state: 'completed', progress: '100', ended_on: iso(ended),
          ...(started && started <= ended ? { started_on: iso(started) } : {}),
          ...(g.minutes > 0 ? { manual_time_spent: String(Math.round(g.minutes) * 60) } : {}),
        });
        // (out of 100 there, whatever scale Ryot shows)
        if (g.rating) item.reviews.push({ rating: String(Math.min(100, Math.round(g.rating * 10))), comments: [] });
        const key = `done:${g.igdb_id}`;
        if (!rows.has(key)) rows.set(key, { key, sig: 'done', once: true, title: g.title, item });
      } else {
        const list = done ? 'Completed' : LISTS[g.status];
        item.collections.push({ collection_id: '', collection_name: list, creator_user_id: '', created_on: iso(0), last_updated_on: iso(0), rank: '0' });
        const key = `list:${g.igdb_id}`;
        if (!rows.has(key)) rows.set(key, { key, sig: list, title: g.title, item });
      }
    }
    return { rows: [...rows.values()], unmatched };
  },

  batch: 50,
  async send(rows, { config, fetch, trying }) {
    const go = (metadata) => request(config.url, { name: 'Ryot', fetch, body: { metadata } });
    const finished = rows.filter((r) => r.once);
    const note = (sig) => { if (finished.length) trying?.(finished.map((r) => ({ key: r.key, sig }))); };
    if (finished.length) await go([]);
    note('left');
    try { await go(rows.map((r) => r.item)); } catch (err) {
      if (!err.unsure) note('refused'); // (it said no: they can go again)
      throw err;
    }
    return rows.map((r) => r.key);
  },
  async test({ config, fetch }) {
    await request(config.url, { name: 'Ryot', fetch, body: { metadata: [] } });
    return 'Ryot answered. If nothing arrives there, check the link.';
  },
};
