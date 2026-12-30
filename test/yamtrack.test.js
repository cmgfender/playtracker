// Yamtrack: its CSV in, a CSV it imports out, and the automatic send to a Yamtrack server (a fake
// one here that checks what Django and allauth check: the CSRF token, the session, the form).
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server.js';
import { openDb } from '../src/db.js';
import { yamtrackMinutes, yamtrackDuration, yamtrackGames, isYamtrackCsv, manualId, YAMTRACK_COLS, baseUrl, importYamtrack, yamtrackRows, yamtrackCsv } from '../src/services/yamtrack.js';
import { parseCsv } from '../src/services/importer.js';

const quiet = { info() {}, warn() {}, error() {} };

describe('reading Yamtrack', () => {
  test('time played reads as Yamtrack reads it (a bare number is hours)', () => {
    assert.equal(yamtrackMinutes('3h 00min'), 180);
    assert.equal(yamtrackMinutes('45min'), 45);
    assert.equal(yamtrackMinutes('5h'), 300);
    assert.equal(yamtrackMinutes('5h30min'), 330);
    assert.equal(yamtrackMinutes('5:30'), 330);
    assert.equal(yamtrackMinutes('5'), 300);
    assert.equal(yamtrackMinutes('1.5'), 90);
    assert.equal(yamtrackMinutes(''), 0);
    assert.equal(yamtrackMinutes('soon'), 0);
    assert.equal(yamtrackDuration(185), '3h 05min');
    assert.equal(yamtrackDuration(45), '45min');
    assert.equal(yamtrackDuration(0), '0min');
    for (const m of [0, 1, 59, 60, 61, 1234, 99999]) assert.equal(yamtrackMinutes(yamtrackDuration(m)), m);
  });

  test('a Yamtrack export is recognised; games add up across replays, other media are left out', () => {
    const csv = `"media_id","source","media_type","title","image","season_number","episode_number","score","progress","status","start_date","end_date","notes","created_at","progressed_at"
"19562","igdb","game","Resident Evil 7: Biohazard","https://images.igdb.com/igdb/image/upload/t_original/co545w.jpg","","","8.5","3h 00min","Completed","2024-01-02 00:00:00+00:00","2024-02-09 00:00:00+00:00","Scary","2024-02-09 20:00:00+00:00","2024-02-09 20:00:00+00:00"
"19562","igdb","game","Resident Evil 7: Biohazard","https://images.igdb.com/igdb/image/upload/t_original/co545w.jpg","","","","1h 30min","In progress","2025-01-02","","","",""
"1396","tmdb","movie","Some Film","","","","7","","Completed","","2024-01-01","","",""
"abc","manual","game","Homebrew","","","","","45min","Paused","","","","",""`;
    assert.ok(isYamtrackCsv(csv));
    assert.ok(!isYamtrackCsv('title,platform,playtime_hours\nHades,switch,4'));
    const { games, otherMedia } = yamtrackGames(csv);
    assert.equal(otherMedia, 1);
    assert.equal(games.length, 2);
    const re7 = games.find((g) => g.title.startsWith('Resident'));
    assert.equal(re7.playtime_minutes, 270, 'two playthroughs add up');
    assert.equal(re7.status, 'completed', 'the furthest along wins');
    assert.equal(re7.rating, 8, '8.5 of 10 is 4 stars');
    assert.equal(re7.igdb_id, 19562);
    assert.equal(re7.platform, 'import');
    assert.equal(re7.first_played.slice(0, 10), '2024-01-02');
    assert.equal(re7.last_played.slice(0, 10), '2024-02-09');
    const hb = games.find((g) => g.title === 'Homebrew');
    assert.equal(hb.igdb_id, null);
    assert.equal(hb.status, 'paused');
  });

  test('a day entered without a time is that day in every time zone; a real time is read as one', () => {
    const own = process.env.TZ;
    const row = (start, end) => `"media_id","source","media_type","title","image","season_number","episode_number","score","progress","status","start_date","end_date","notes"\n"1","igdb","game","Hades","","","","","3h","Completed","${start}","${end}",""`;
    const days = (start, end) => { const [g] = yamtrackGames(row(start, end)).games; return [g.started_on, g.completed_on]; };
    try {
      for (const tz of ['America/Los_Angeles', 'America/New_York', 'UTC', 'Asia/Kathmandu', 'Pacific/Kiritimati']) {
        process.env.TZ = tz;
        assert.deepEqual(days('2024-03-01 00:00:00+00:00', '2024-04-01T00:00:00Z'), ['2024-03-01', '2024-04-01'], tz);
        assert.deepEqual(days('2024-03-01', '2024-04-01'), ['2024-03-01', '2024-04-01'], tz);
      }
      process.env.TZ = 'America/New_York';
      assert.deepEqual(days('2024-03-01 05:00:00+00:00', '2024-04-02 01:30:00+00:00'), ['2024-03-01', '2024-04-01']);
    } finally { if (own === undefined) delete process.env.TZ; else process.env.TZ = own; }
  });

  test('manual ids are UUIDs, stable per game and library', () => {
    assert.match(manualId(7, 'a'), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(manualId(7, 'a'), manualId(7, 'a'));
    assert.notEqual(manualId(7, 'a'), manualId(8, 'a'));
    assert.notEqual(manualId(7, 'a'), manualId(7, 'b'));
    assert.equal(baseUrl('yamtrack.local:8000/'), 'http://yamtrack.local:8000');
    assert.equal(baseUrl('https://x.example/yamtrack/'), 'https://x.example/yamtrack');
  });

  test('its rows are whole games: your own export read back adds no hours and leaves the wishlist alone', () => {
    const db = openDb(':memory:');
    const read = (csv) => importYamtrack(db, csv, { settings: {} });
    const game = (title, status) => Number(db.prepare('INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run(title, title.toLowerCase(), status).lastInsertRowid);
    const copy = (id, platform, extId, title, minutes, account = null) => db.prepare(`INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, baseline_min)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)`).run(account, id, platform, extId, title, minutes, minutes);
    const steam = Number(db.prepare("INSERT INTO accounts(platform, name, created_at, config, state, enabled) VALUES ('steam', 'Me', 1, '{}', '{}', 0)").run().lastInsertRowid);
    const both = game('Tunic', 'playing');
    copy(both, 'steam', '553420', 'Tunic', 88, steam);
    copy(both, 'import', 'import:tunic', 'Tunic', 300);
    const consoles = game('Hollow Knight', 'playing');
    copy(consoles, 'steam', '367520', 'Hollow Knight', 60, steam);
    copy(consoles, 'switch', 'import:hollow knight', 'Hollow Knight', 500);
    const wish = game('Silksong', 'wishlist');
    copy(wish, 'wishlist', 'w1', 'Silksong', 0);
    const shape = (id) => ({ ...db.prepare('SELECT g.status, SUM(e.playtime_min) minutes, COUNT(*) copies FROM games g JOIN entries e ON e.game_id = g.id WHERE g.id = ?').get(id) });
    for (let i = 0; i < 3; i++) {
      read(yamtrackCsv(yamtrackRows(db)));
      assert.deepEqual(shape(both), { status: 'playing', minutes: 388, copies: 2 });
      assert.deepEqual(shape(consoles), { status: 'playing', minutes: 560, copies: 2 });
      assert.deepEqual(shape(wish), { status: 'wishlist', minutes: 0, copies: 1 });
    }
    // two games with one title: the hours are compared with the one the row means
    const old = game('Doom', 'paused'); const later = game('Doom', 'paused');
    for (const [id, igdb] of [[old, 673], [later, 7351]]) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, fetched_at) VALUES (?, ?, 'user', 1)").run(id, igdb);
    copy(old, 'steam', '2280', 'Doom', 45, steam);
    copy(later, 'steam', '379720', 'Doom', 88, steam);
    copy(later, 'import', 'import:doom', 'Doom', 300);
    for (let i = 0; i < 2; i++) read(yamtrackCsv(yamtrackRows(db)));
    assert.deepEqual([shape(old).minutes, shape(later).minutes, db.prepare("SELECT COUNT(*) n FROM games WHERE title = 'Doom'").get().n], [45, 388, 2]);
    // a copy you stopped counting, and a game of the same title IGDB has no match for
    const off = game('Halo: Reach', 'paused'); db.prepare("UPDATE games SET norm_title = 'halo reach' WHERE id = ?").run(off);
    copy(off, 'steam', '1064220', 'Halo: Reach', 1396, steam); copy(off, 'psn', 'import:halo reach', 'Halo: Reach', 50);
    db.prepare("UPDATE entries SET excluded = 1 WHERE game_id = ? AND platform = 'psn'").run(off);
    const loose = game('Doom', 'dropped'); copy(loose, 'steam', '208200', 'Doom', 20, steam);
    read(yamtrackCsv(yamtrackRows(db)));
    assert.equal(db.prepare('SELECT SUM(playtime_min) n FROM entries WHERE game_id = ? AND excluded = 0').get(off).n, 1396);
    assert.deepEqual([old, later, loose].map((id) => shape(id).minutes), [45, 388, 20]);
    assert.equal(db.prepare('SELECT igdb_id FROM game_meta WHERE game_id = ?').get(loose), undefined);
    // played on in Yamtrack: only the hours beyond all the copies are new
    const csv = `"media_id","source","media_type","title","image","season_number","episode_number","score","progress","status","start_date","end_date","notes","created_at","progressed_at"
"1","igdb","game","Tunic","","","","","10h 00min","Completed","","","","",""`;
    for (let i = 0; i < 2; i++) {
      read(csv);
      assert.equal(shape(both).minutes, 600);
    }
    db.close();
  });

  test('two games of one title that IGDB does not know stay two in an empty library, however often the file comes', () => {
    const add = (db, title, minutes, igdb) => {
      const id = Number(db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, 'paused', 1, 1)").run(title, title.toLowerCase()).lastInsertRowid);
      db.prepare("INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, first_seen_at, baseline_min) VALUES (?, 'pc', ?, ?, ?, 1, ?)").run(id, `x${id}`, title, minutes, minutes);
      if (igdb) db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, fetched_at) VALUES (?, ?, 'user', 1)").run(id, igdb);
    };
    const from = openDb(':memory:'); const to = openDb(':memory:');
    for (const g of [['Hades', 3688], ['Hades', 900], ['Doom', 30], ['Doom', 50, 673], ['Doom', 20]]) add(from, ...g);
    const read = (csv) => importYamtrack(to, csv, { settings: {} });
    const games = () => to.prepare(`SELECT g.title, m.igdb_id, SUM(e.playtime_min) minutes FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta m ON m.game_id = g.id
      GROUP BY g.id ORDER BY g.title, minutes`).all().map((g) => [g.title, g.igdb_id, g.minutes]);
    const want = [['Doom', null, 20], ['Doom', null, 30], ['Doom', 673, 50], ['Hades', null, 900], ['Hades', null, 3688]];
    for (let i = 0; i < 2; i++) { read(yamtrackCsv(yamtrackRows(from))); assert.deepEqual(games(), want); }
    for (let i = 0; i < 2; i++) { read(yamtrackCsv(yamtrackRows(to, { salt: 'b' }))); assert.deepEqual(games(), want); }
    from.close(); to.close();
  });
});

// ------------------------------------------------------------------ a fake Yamtrack server
function fakeYamtrack({ username = 'owner', password = 'secret', prefix = '' } = {}) {
  const sessions = new Set();
  const uploads = [];
  const logins = { ok: 0, bad: 0 };
  let n = 0;
  const cookiesOf = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=')));
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const ck = cookiesOf(req);
    const url = req.url.startsWith(prefix) ? req.url.slice(prefix.length) : null;
    const csrfOk = (token) => ck.csrftoken && token === ck.csrftoken && req.headers.origin === `http://127.0.0.1:${server.address().port}`;
    if (url === '/accounts/login/' && req.method === 'GET') {
      const t = `tok${++n}`;
      res.writeHead(200, { 'Set-Cookie': `csrftoken=${t}; Path=/; SameSite=Lax`, 'Content-Type': 'text/html' });
      return res.end(`<form method="post"><input type="hidden" name="csrfmiddlewaretoken" value="${t}"><input name="login"><input name="password"></form>`);
    }
    if (url === '/accounts/login/' && req.method === 'POST') {
      const f = new URLSearchParams(body.toString());
      if (!csrfOk(f.get('csrfmiddlewaretoken'))) { res.writeHead(403); return res.end('CSRF verification failed'); }
      if (f.get('login') !== username || f.get('password') !== password) { logins.bad++; res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<form><input name="csrfmiddlewaretoken" value="x">The username and/or password you specified are not correct.</form>'); }
      logins.ok++;
      const sid = `sid${++n}`;
      sessions.add(sid);
      // Django renews the CSRF token at sign-in
      res.writeHead(302, { Location: `${prefix}/`, 'Set-Cookie': [`sessionid=${sid}; Path=/; HttpOnly`, `csrftoken=new${n}; Path=/`] });
      return res.end();
    }
    if (url === '/import/yamtrack' && req.method === 'POST') {
      if (!sessions.has(ck.sessionid)) { res.writeHead(302, { Location: `${prefix}/accounts/login/?next=/import/yamtrack` }); return res.end(); }
      const form = await new Request('http://x', { method: 'POST', body, headers: { 'Content-Type': req.headers['content-type'] } }).formData();
      if (!csrfOk(form.get('csrfmiddlewaretoken'))) { res.writeHead(403); return res.end('CSRF verification failed'); }
      uploads.push({ mode: form.get('mode'), csv: await form.get('yamtrack_csv').text(), name: form.get('yamtrack_csv').name });
      res.writeHead(302, { Location: `${prefix}/import` });
      return res.end();
    }
    res.writeHead(404); res.end();
  });
  return {
    server, uploads, logins, sessions,
    listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}${prefix}`))),
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
  };
}

test('a copy you stopped counting gives a game no dates, as it gives it no hours', () => {
  const db = openDb(':memory:');
  const id = Number(db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES ('Hades', 'hades', 'playing', 1, 1)").run().lastInsertRowid);
  const at = (day) => Date.parse(`${day}T12:00:00Z`);
  const add = (platform, first, last, excluded) => {
    const e = Number(db.prepare('INSERT INTO entries(game_id, platform, ext_id, title, playtime_min, last_played_at, first_seen_at, excluded, hist) VALUES (?, ?, ?, ?, 60, ?, 1, ?, ?)')
      .run(id, platform, `import:hades:${platform}`, 'Hades', at(last), excluded, JSON.stringify({ first_played_at: at(first) })).lastInsertRowid);
    db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, started_at, ended_at, window_start, window_end, confidence, created_at) VALUES (?, 'manual', 'play', 60, ?, ?, ?, ?, 'exact', 1)").run(e, at(first), at(first) + 3_600_000, at(first), at(first) + 3_600_000);
  };
  add('steam', '2024-03-01', '2024-04-01', 0);
  add('switch', '2019-01-01', '2025-06-01', 1);
  const [row] = yamtrackRows(db);
  assert.deepEqual([row.progress, row.start_date.slice(0, 10), row.progressed_at.slice(0, 10)], ['1h 00min', '2024-03-01', '2024-04-01']);
});

describe('Vestigo and a Yamtrack server', () => {
  let app; let base; let yt; let ytUrl;
  const call = async (path, { method = 'GET', body, type } = {}) => {
    const res = await fetch(base + path, { method, headers: body === undefined ? {} : { 'Content-Type': type || 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* CSV */ }
    return { status: res.status, data, text, headers: res.headers };
  };
  before(async () => {
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
    yt = fakeYamtrack({ prefix: '/yamtrack' });
    ytUrl = await yt.listen();
  });
  after(async () => { app.close(); await yt.close(); });

  test('importing a Yamtrack CSV: preview first, then games with their time, status and IGDB entry', async () => {
    const csv = `"media_id","source","media_type","title","image","season_number","episode_number","score","progress","status","start_date","end_date","notes","created_at","progressed_at"
"1020","igdb","game","Grand Theft Auto V","","","","10","120h 00min","Completed","2020-01-01","2020-06-01","","",""
"119133","igdb","game","Elden Ring","","","","","","Planning","","","","",""
"1","tmdb","movie","A Film","","","","","","Completed","","","","",""`;
    const dry = await call('/import/yamtrack?dry_run=true', { method: 'POST', body: csv, type: 'text/csv' });
    assert.equal(dry.status, 200, dry.text);
    assert.equal(dry.data.dry_run, true);
    assert.equal(dry.data.yamtrack_games, 2);
    assert.equal(dry.data.other_media, 1);
    assert.equal(app.app.db.prepare('SELECT COUNT(*) n FROM games').get().n, 0, 'a preview changes nothing');
    const r = await call('/import/yamtrack', { method: 'POST', body: csv, type: 'text/csv' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.entries_created, 2);
    assert.equal(r.data.matches, 2);
    const gta = app.app.db.prepare("SELECT g.id, g.status, g.rating, SUM(e.playtime_min) m, gm.igdb_id FROM games g JOIN entries e ON e.game_id = g.id LEFT JOIN game_meta gm ON gm.game_id = g.id WHERE g.title = 'Grand Theft Auto V' GROUP BY g.id").get();
    assert.equal(gta.m, 7200);
    assert.equal(gta.status, 'completed');
    assert.equal(gta.rating, 10);
    assert.equal(gta.igdb_id, 1020);
    const er = app.app.db.prepare("SELECT status FROM games WHERE title = 'Elden Ring'").get();
    assert.equal(er.status, 'backlog');
    // the same file again changes nothing
    const again = await call('/import/yamtrack', { method: 'POST', body: csv, type: 'text/csv' });
    assert.equal(again.data.entries_created, 0);
    assert.equal(again.data.baseline_minutes, 0);
    // not a Yamtrack file
    const bad = await call('/import/yamtrack', { method: 'POST', body: 'title,hours\nHades,4', type: 'text/csv' });
    assert.equal(bad.status, 400);
  });

  test('the export is a CSV Yamtrack reads: its columns, its durations, IGDB or manual ids', async () => {
    await call('/games', { method: 'POST', body: { title: 'Celeste' } });
    const celeste = app.app.db.prepare("SELECT id FROM games WHERE title = 'Celeste'").get().id;
    await call('/sessions', { method: 'POST', body: { game_id: celeste, minutes: 95 } });
    const r = await call('/export/yamtrack');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/csv/);
    assert.equal(r.text.split('\r\n')[0], YAMTRACK_COLS.map((c) => `"${c}"`).join(','));
    const rows = parseCsv(r.text, { commaOnly: true });
    const gta = rows.find((x) => x.title === 'Grand Theft Auto V');
    assert.deepEqual([gta.media_id, gta.source, gta.media_type, gta.progress, gta.status, gta.score, gta.end_date], ['1020', 'igdb', 'game', '120h 00min', 'Completed', '10', '']);
    const c = rows.find((x) => x.title === 'Celeste');
    assert.equal(c.source, 'manual');
    assert.match(c.media_id, /^[0-9a-f-]{36}$/);
    assert.equal(c.progress, '1h 35min');
    assert.equal(c.status, 'In progress');
    assert.ok(c.progressed_at, 'the last time played dates it');
    const er = rows.find((x) => x.title === 'Elden Ring');
    assert.equal(er.status, 'Planning');
    assert.equal(er.progress, '');
    assert.equal(yamtrackGames(r.text).games.length, rows.length, 'and Vestigo reads its own export back');
  });

  test('details sent with a test are tried without saving them (release audit WEB-8: the form saves only once they work)', async () => {
    const before = (await call('/settings')).data;
    let r = await call('/yamtrack/test', { method: 'POST', body: { yamtrack_url: `${ytUrl}/`, yamtrack_username: 'owner', yamtrack_password: 'nope' } });
    assert.notEqual(r.status, 200);
    assert.match(r.data.error, /username and password/);
    r = await call('/yamtrack/test', { method: 'POST', body: { yamtrack_url: ytUrl, yamtrack_username: 'owner', yamtrack_password: 'secret' } });
    assert.equal(r.status, 200, r.text);
    const after = (await call('/settings')).data;
    assert.deepEqual([after.yamtrack_url, after.yamtrack_username, after.yamtrack_password_set], [before.yamtrack_url, before.yamtrack_username, before.yamtrack_password_set], 'nothing saved');
    assert.equal((await call('/yamtrack/status')).data.configured, before.yamtrack_password_set && !!before.yamtrack_url);
    assert.equal((await call('/yamtrack/test', { method: 'POST', body: { yamtrack_url: 'http://exa mple', yamtrack_username: 'a', yamtrack_password: 'b' } })).status, 400);
  });

  test('settings keep the password out of the browser; a wrong one is said plainly', async () => {
    let r = await call('/settings', { method: 'PUT', body: { yamtrack_url: `${ytUrl}/`, yamtrack_username: 'owner', yamtrack_password: 'nope' } });
    assert.equal(r.status, 200, r.text);
    const s = (await call('/settings')).data;
    assert.equal(s.yamtrack_password, undefined);
    assert.equal(s.yamtrack_password_set, true);
    assert.equal(s.yamtrack_url, ytUrl, 'the trailing slash is dropped');
    r = await call('/yamtrack/test', { method: 'POST' });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /username and password/);
    await call('/settings', { method: 'PUT', body: { yamtrack_password: 'secret' } });
    r = await call('/yamtrack/test', { method: 'POST' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.ok, true);
    const bad = await call('/settings', { method: 'PUT', body: { yamtrack_url: 'http://exa mple' } });
    assert.equal(bad.status, 400);
  });

  test('sending: everything the first time, then only what changed, merging ("new" mode)', async () => {
    let st = (await call('/yamtrack/status')).data;
    assert.equal(st.configured, true);
    assert.equal(st.pending, 3);
    const r = await call('/yamtrack/send', { method: 'POST' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.last.sent, 3);
    assert.equal(r.data.pending, 0);
    assert.equal(yt.uploads.length, 1);
    assert.equal(yt.uploads[0].mode, 'new');
    assert.equal(parseCsv(yt.uploads[0].csv, { commaOnly: true }).length, 3);
    // nothing changed: nothing is uploaded
    await call('/yamtrack/send', { method: 'POST' });
    assert.equal(yt.uploads.length, 1);
    // more play on one game: only it goes
    const celeste = app.app.db.prepare("SELECT id FROM games WHERE title = 'Celeste'").get().id;
    await call('/sessions', { method: 'POST', body: { game_id: celeste, minutes: 30 } });
    st = (await call('/yamtrack/status')).data;
    assert.equal(st.pending, 1);
    await call('/yamtrack/send', { method: 'POST' });
    assert.equal(yt.uploads.length, 2);
    const rows = parseCsv(yt.uploads[1].csv, { commaOnly: true });
    assert.deepEqual(rows.map((x) => [x.title, x.progress]), [['Celeste', '2h 05min']]);
    // ?all=true sends everything again
    await call('/yamtrack/send?all=true', { method: 'POST' });
    assert.equal(parseCsv(yt.uploads[2].csv, { commaOnly: true }).length, 3);
  });

  test('a title or a note that starts like a formula reaches Yamtrack as you wrote it; the file to download stays safe to open', async () => {
    const { data } = await call('/games', { method: 'POST', body: { title: '-KLAUS-' } });
    const id = data?.id ?? app.app.db.prepare("SELECT id FROM games WHERE title = '-KLAUS-'").get().id;
    await call('/sessions', { method: 'POST', body: { game_id: id, minutes: 60 } });
    await call(`/games/${id}`, { method: 'PATCH', body: { notes: '- short\n- "great"' } });
    await call('/yamtrack/send', { method: 'POST' });
    const sent = parseCsv(yt.uploads.at(-1).csv, { commaOnly: true }).find((x) => /KLAUS/.test(x.title));
    assert.deepEqual([sent.title, sent.notes], ['-KLAUS-', '- short\n- "great"']);
    assert.match(yt.uploads.at(-1).csv, /"-KLAUS-"/);
    assert.match((await call('/export/yamtrack')).text, /"'-KLAUS-"/);
    await call(`/games/${id}`, { method: 'DELETE' });
  });

  test('a lapsed Yamtrack session is renewed once, without losing the send', async () => {
    yt.sessions.clear();
    const before = yt.logins.ok;
    const celeste = app.app.db.prepare("SELECT id FROM games WHERE title = 'Celeste'").get().id;
    await call(`/games/${celeste}`, { method: 'PATCH', body: { status: 'completed' } });
    const r = await call('/yamtrack/send', { method: 'POST' });
    assert.equal(r.status, 200, r.text);
    assert.equal(yt.logins.ok, before + 1);
    const rows = parseCsv(yt.uploads.at(-1).csv, { commaOnly: true });
    assert.deepEqual(rows.map((x) => [x.title, x.status]), [['Celeste', 'Completed']]);
  });

  test('auto-send follows a sync that changed something; a failure is kept and shown', async () => {
    await call('/settings', { method: 'PUT', body: { yamtrack_auto: true, max_overage_minutes: 600 } });
    const acc = (await call('/accounts', { method: 'POST', body: { platform: 'custom', name: 'Deck', config: {} } })).data;
    await call(`/accounts/${acc.id}/report`, { method: 'POST', body: { games: [{ id: 'hk', title: 'Hollow Knight', playtime_minutes: 600 }] } });
    // the kick waits for the burst of syncs to end: run it now
    await app.app.yamtrack.tick();
    const last = yt.uploads.at(-1);
    assert.ok(parseCsv(last.csv, { commaOnly: true }).some((x) => x.title === 'Hollow Knight' && x.progress === '10h 00min'));
    // Yamtrack down: the error is kept for the settings card, and the next try waits
    await yt.close();
    await call(`/accounts/${acc.id}/report`, { method: 'POST', body: { games: [{ id: 'hk', title: 'Hollow Knight', playtime_minutes: 660 }] } });
    assert.equal(await app.app.yamtrack.tick(), null);
    const st = (await call('/yamtrack/status')).data;
    assert.equal(st.last.ok, false);
    assert.match(st.last.error, /Could not reach Yamtrack/);
    assert.equal(st.pending, 1);
    ytUrl = await yt.listen();
  });

  test('another server or user starts over: the next send carries every game', async () => {
    await call('/settings', { method: 'PUT', body: { yamtrack_username: 'someone-else', yamtrack_password: 'pw2' } }); // a new user brings its own password (SEC-1)
    const st = (await call('/yamtrack/status')).data;
    assert.equal(st.last, null);
    assert.ok(st.pending >= 4);
  });
});
