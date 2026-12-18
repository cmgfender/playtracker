// On the phone a Steam enrichment run is saved only when it ends, and the app is suspended long
// before 300 paced titles finish: small runs there, so each one's achievements and dates are kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { SyncService, DEVICE_STEAM_ENRICH } from '../src/services/sync.js';
import { providers } from '../src/providers/index.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };

async function firstRun(onDevice) {
  const db = openDb(':memory:');
  const svc = new SyncService({ db, settings: new Settings(db), log: quiet, onDevice });
  const acc = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state, last_sync_at) VALUES ('steam', 'me', 0, ?, ?, ?)")
    .run(JSON.stringify({ api_key: 'k', steam_id: 'me' }), JSON.stringify({ steamid64: '76561198000000000' }), Date.now()).lastInsertRowid);
  for (let i = 1; i <= 60; i++) {
    const g = Number(db.prepare('INSERT INTO games(title, norm_title, created_at, updated_at) VALUES (?, ?, 0, 0)').run(`Game ${i}`, `game ${i}`).lastInsertRowid);
    db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, baseline_min, first_seen_at) VALUES (?, ?, 'steam', ?, ?, ?, ?, 0)")
      .run(acc, g, String(1000 + i), `Game ${i}`, 100 + i, 100 + i);
  }
  const asked = [];
  const { enrich, achievements } = providers.steam;
  const prevFetch = globalThis.fetch;
  providers.steam.enrich = async (account, entries) => {
    asked.push(entries.length);
    return { updates: entries.map((e) => ({ entryId: e.id, anchors: [], done: true, achievements: null })) };
  };
  providers.steam.achievements = undefined;
  globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const out = await svc.enrich(acc);
    svc.stopping = true; // no follow-up run after the test
    const saved = db.prepare('SELECT COUNT(*) n FROM entries WHERE account_id = ? AND enriched_at IS NOT NULL').get(acc).n;
    return { asked, out, saved };
  } finally {
    providers.steam.enrich = enrich;
    providers.steam.achievements = achievements;
    globalThis.fetch = prevFetch;
  }
}

test('on the phone a Steam enrichment run is small and saved before the next', async () => {
  const { asked, out, saved } = await firstRun(true);
  assert.deepEqual(asked, [DEVICE_STEAM_ENRICH]);
  assert.equal(saved, DEVICE_STEAM_ENRICH, 'the run’s titles are kept');
  assert.equal(out.remaining, 60 - DEVICE_STEAM_ENRICH, 'the rest is left for the next run');
});

test('a server still reads up to 300 Steam titles in one run', async () => {
  const { asked, saved } = await firstRun(false);
  assert.deepEqual(asked, [60]);
  assert.equal(saved, 60);
});
