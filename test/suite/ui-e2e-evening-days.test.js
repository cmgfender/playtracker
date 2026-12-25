// Vestigo web UI, end to end: what was done late in the evening keeps its own day, west of Greenwich
// too, where it is tomorrow in UTC by then.
import './helpers/import-export-tz.js'; // first: sets the timezone before anything reads it
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, installFetchGuard, startApp, openPage, waitView, skipReason } from './helpers/ui-e2e-harness.js';

test('the trophy case says the evening you finished a set, not the day after', { skip: skipReason || false }, async () => {
  const guard = installFetchGuard();
  const browser = await chromium.launch(); const app = await startApp();
  try {
    const { id } = await app.ok('/games', { method: 'POST', body: { title: 'Late Night', status: 'completed' } });
    await app.ok('/sessions', { method: 'POST', body: { game_id: id, minutes: 60, ended_at: new Date(2026, 4, 20, 22).getTime() } });
    const entry = app.db.prepare('SELECT id FROM entries WHERE game_id = ?').get(id).id;
    const put = app.db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, unlocked_at, first_seen_at, updated_at) VALUES (?, ?, ?, 1, ?, 1, 1)');
    for (let i = 0; i < 5; i++) put.run(entry, `a${i}`, `Star ${i}`, new Date(2026, 4, 20, 21, i).getTime());
    const h = await openPage(browser, app.origin);
    try {
      await h.page.goto(`${app.origin}/milestones`); await waitView(h.page);
      assert.match(await h.page.locator('.tc-set', { hasText: 'Late Night' }).innerText(), /May 20, 2026/);
      assert.deepEqual(h.rec.pageErrors, []);
    } finally { await h.close(); }
    assert.deepEqual(guard.external, []);
  } finally { await browser.close(); app.close(); guard.restore(); }
});
