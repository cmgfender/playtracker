// Suggested statuses on a real library (Charles, Dec 11): Xbox 360 games a TrueAchievements import
// brought back three days ago, with assumed hours from their achievements, were offered as
// "Played 3 days ago". Nobody played them then: the only date they have is when Vestigo first saw
// them (the undated history's window end). Walked through the real import path, end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { importTrueAchievements } from '../src/services/trueachievements.js';
import { reconcileAssumed } from '../src/services/assumed.js';
import { statusSuggestions } from '../src/services/statussuggest.js';

const DAY = 86_400_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const ach = (id, name, unlocked) => ({ ta_id: id, name, points: 10, unlocked, unlocked_at: null });

test('360 games imported days ago with assumed hours are not suggested as Playing', async () => {
  const a = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  try {
    const d = a.app.db;
    a.app.settings.set({ assumed_hours: true });
    const now = Date.now();
    const imported = now - 3 * DAY;
    const games = ['Aegis Wing', 'Banjo-Kazooie: Nuts & Bolts', "Brothers in Arms: Hell's Highway"].map((title, i) => ({
      title, platform: 'Xbox 360', achievements_won: 3, gamerscore_won: 30, minutes: null,
      achievements: [ach(`${i}1`, 'One', true), ach(`${i}2`, 'Two', true), ach(`${i}3`, 'Three', true), ach(`${i}4`, 'Four', false)],
    }));
    const res = importTrueAchievements(d, { source: 'trueachievements', games }, { settings: a.app.settings.all(), now: imported });
    assert.equal(res.created, 3);
    for (const e of d.prepare("SELECT * FROM entries WHERE ext_id LIKE 'import:trueachievements%'").all()) {
      d.prepare('UPDATE entries SET first_seen_at = ? WHERE id = ?').run(imported, e.id);
      d.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, ttb_extra, ttb_complete, fetched_at) VALUES (?, ?, 'title', ?, 120, 160, 240, 1)").run(e.game_id, 100 + e.id, e.title);
    }
    reconcileAssumed(d, a.app.settings);
    const assumed = d.prepare("SELECT id FROM entries WHERE ext_id LIKE 'assumed:%'").all();
    assert.equal(assumed.length, 3, 'each gets assumed hours');
    // the shape on Charles's server: undated history whose window ends when the import arrived
    const hist = d.prepare(`SELECT kind, window_end FROM sessions WHERE entry_id IN (${assumed.map((x) => x.id).join(',')})`).all();
    assert.ok(hist.length && hist.every((s) => s.kind !== 'play'), JSON.stringify(hist));

    const r = statusSuggestions(d, { now });
    const playing = r.items.filter((x) => x.status === 'playing');
    assert.deepEqual(playing.map((x) => `${x.title}: ${x.why}`), [], 'nothing played lately');
    // through the API the iPhone and the web page read
    const port = await new Promise((ok) => a.server.listen(0, '127.0.0.1', () => ok(a.server.address().port)));
    const api = await fetch(`http://127.0.0.1:${port}/api/v1/statuses/suggestions`).then((x) => x.json());
    assert.equal(api.items.filter((x) => x.status === 'playing').length, 0, JSON.stringify(api.items));
  } finally { a.close(); }
});
