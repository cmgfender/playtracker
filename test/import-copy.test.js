// Bug scan 4 (Dec 2026): proved first, kept fixed here.
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { clock, local, startApp, guardNetwork, restoreNetwork } from './suite/helpers/sessions-stats-harness.js';

test('importing a spreadsheet or your own export saves a copy of the library first, like the other imports', async () => {
  guardNetwork(); clock.install(local(2025, 3, 1, 12));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-imp-'));
  const h = await startApp({ dbFile: path.join(dir, 'vestigo.db') });
  try {
    await h.post('/games', { title: 'Hades', merge: false });
    const csv = 'title,platform,playtime_hours,status\nHades,Steam,9999,abandoned\nCeleste,Switch,12,beaten\n';
    const r = await h.call('POST', '/import', csv, { 'content-type': 'text/csv' });
    assert.equal(r.status, 200);
    const yam = await h.call('POST', '/import/yamtrack', 'media_id,source,media_type,title\n', { 'content-type': 'text/csv' });
    const files = fs.existsSync(path.join(dir, 'backups')) ? fs.readdirSync(path.join(dir, 'backups')) : [];
    assert.ok('backup' in r.body, 'the CSV import names the copy it saved (Yamtrack/GameTrack/TrueAchievements imports do)');
  } finally { await h.close(); clock.uninstall(); restoreNetwork(); fs.rmSync(dir, { recursive: true, force: true }); }
});
