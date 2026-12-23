// Reporting play sessions to Questarr, against a stand-in written from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { questarr } from '../src/reporting/questarr.js';

const MIN = 60_000; const T = Date.UTC(2026, 4, 1, 20);
questarr.gap = 0;
function server() {
  const s = { games: [{ id: 'u1', title: 'Hades' }, { id: 'u2', title: 'Something Else', steamAppId: 77 }], got: [], scope: 'library:write', down: 0, lose: 0 };
  s.fetch = async (url, o) => {
    const path = new URL(url).pathname.replace('/api/integration', '');
    if (o.headers.Authorization !== 'Bearer KEY') return Response.json({}, { status: 401 });
    if (path === '/ping') return Response.json({ service: 'questarr', usingApiKey: true, scope: s.scope });
    if (path === '/library') return Response.json({ games: s.games, count: s.games.length });
    if (s.down && s.got.length >= s.down) return Response.json({}, { status: 500 });
    const b = JSON.parse(o.body);
    if (!s.games.some((g) => g.id === b.gameId)) return Response.json({ code: 'GAME_NOT_FOUND' }, { status: 404 });
    if (s.got.some((x) => x.gameId === b.gameId && x.startedAt === b.startedAt)) return Response.json({ duplicate: true });
    s.got.push(b); if (s.lose-- > 0) return Response.json({}, { status: 502 }); return Response.json({ duplicate: false }, { status: 201 });
  };
  return s;
}
const connect = (r) => r.configure('questarr', { config: { url: 'nas.lan:5000', key: 'KEY' }, on: true });
function start(s) {
  const l = library();
  const play = (game, at, minutes, { span = minutes, source = 'manual', kind = 'play', timed = true } = {}) => l.db.prepare('INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES ((SELECT id FROM entries WHERE game_id = ?), ?, ?, ?, ?, ?, ?, ?, 1)').run(game, source, kind, minutes, at, at + span * MIN, timed ? at : null, timed ? at + span * MIN : null);
  return { ...l, play, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [questarr] }) };
}

test('timed sessions go once, Steam and unknown times stay out, and a game not there yet waits', async () => {
  const s = server(); const { add, play, r } = start(s);
  const hades = add('HADES', { platform: 'xbox' }); const steam = add('On Steam'); const later = add('Later', { platform: 'psn' });
  play(hades, T, 45); play(hades, T + 200 * MIN, 30, { span: 90 }); play(hades, T + 900 * MIN, 60, { timed: false }); play(hades, T + 1900 * MIN, 60, { source: 'inferred' });
  play(steam, T, 60); play(later, T, 20);
  const st = connect(r); assert.deepEqual([st.pending, st.unit], [3, 'session']);
  assert.equal((await r.send('questarr')).sent, 2);
  assert.deepEqual(s.got, [{ gameId: 'u1', startedAt: new Date(T).toISOString(), endedAt: new Date(T + 45 * MIN).toISOString() }, { gameId: 'u1', startedAt: new Date(T + 200 * MIN).toISOString(), endedAt: new Date(T + 230 * MIN).toISOString() }]);
  assert.equal(r.status('questarr').pending, 1);
  s.games.push({ id: 'u3', title: 'Later' }); await r.send('questarr', { all: true });
  assert.equal(s.got.length, 3); assert.equal(r.status('questarr').pending, 0);
});

test('a server that stops halfway gets the rest later, and a key that can’t write says so', async () => {
  const s = server(); const { add, play, r } = start(s); const g = add('Hades', { platform: 'xbox' });
  for (let i = 0; i < 4; i++) play(g, T + i * 100 * MIN, 30);
  connect(r); s.down = 2; await r.send('questarr'); assert.equal(r.status('questarr').pending, 2);
  s.down = 0; await r.send('questarr'); assert.equal(s.got.length, 4);
  assert.match((await r.test('questarr')).message, /Sessions can be sent/);
  s.scope = 'read'; await assert.rejects(r.test('questarr'), /can’t add sessions/);
});

test('a new session with the id of a removed one is sent, and a lost answer does not send one twice', async () => {
  const s = server(); const { db, add, play, r } = start(s); const g = add('Hades', { platform: 'xbox' });
  const first = Number(play(g, T, 30).lastInsertRowid); connect(r); await r.send('questarr');
  db.prepare('UPDATE sessions SET created_at = 2, started_at = ?, ended_at = ? WHERE id = ?').run(T + 300 * MIN, T + 320 * MIN, first);
  await r.send('questarr'); assert.equal(s.got.length, 2);
  // (Questarr saved it, but its answer never came)
  play(g, T + 600 * MIN, 20); s.lose = 1; await assert.rejects(r.send('questarr')); assert.equal(s.got.length, 3);
  await r.send('questarr'); assert.equal(s.got.length, 3); assert.equal(r.status('questarr').pending, 0);
});

test('whatever Questarr answers, a session is there once in the end', async () => {
  await damaged(async (spoil, what) => {
    const s = server(); const { add, play, r } = start(s); const g = add('Hades', { platform: 'xbox' }); play(g, T, 30); play(g, T + 100 * MIN, 30);
    connect(r); r.fetch = spoil(s.fetch);
    await r.send('questarr').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    r.fetch = s.fetch; await r.send('questarr'); assert.equal(s.got.length, 2, what);
  });
});
