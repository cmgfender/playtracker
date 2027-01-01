// Robustness of the small parts around the tracker: unfinished backup files, log lines whose
// context cannot be written as JSON, ZIP uploads that are cut short or encrypted, and the
// schedule's label for "every 1".
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/server.js';
import { Backups, backupBeforeUpgrade, listBackups, sweepPartials } from '../src/services/backup.js';
import { SCHEMA_VERSION } from '../src/db.js';
import { createLogger, toJson } from '../src/logger.js';
import { readZip } from '../src/services/zip.js';
import { describeSchedule } from '../src/services/schedule.js';
import { clip, sendAlerts, sendSummary, sendTest, sendWebhook } from '../src/services/webhook.js';

const HOUR = 3600_000;
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
// Clean up this file’s fixtures even when a test assertion fails.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-robustness-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const tmpDir = (name) => fs.mkdtempSync(path.join(root, name + '-'));

/** A file in `dir` last written `ageMs` ago. */
function aged(dir, name, ageMs, body = 'x') {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  const at = new Date(Date.now() - ageMs);
  fs.utimesSync(file, at, at);
  return file;
}

describe('backups: files left by an interrupted backup', () => {
  const STALE = ['vestigo-2026-01-02-033000.db.partial', 'vestigo-before-v9-2026-01-02-033000.db.partial'];
  // not this module's temporary names: someone else's files, however old
  const FOREIGN = ['my-copy.db.partial', 'vestigo.db.partial', 'vestigo-2026-01-02.db.partial', 'vestigo-2026-01-02-033000.db.partial.bak', 'notes.txt'];

  test('sweepPartials removes only its own temporary names, and only once they stopped growing', () => {
    const dir = tmpDir('partials');
    for (const f of [...STALE, ...FOREIGN]) aged(dir, f, 3 * HOUR);
    aged(dir, 'vestigo-2026-01-03-033000.db.partial', 5 * 60_000); // may still be written
    fs.mkdirSync(path.join(dir, 'vestigo-2026-01-04-033000.db.partial')); // a folder is never removed
    const old = new Date(Date.now() - 3 * HOUR);
    fs.utimesSync(path.join(dir, 'vestigo-2026-01-04-033000.db.partial'), old, old);

    assert.deepEqual(sweepPartials(dir).sort(), [...STALE].sort());
    const left = fs.readdirSync(dir);
    for (const f of [...FOREIGN, 'vestigo-2026-01-03-033000.db.partial', 'vestigo-2026-01-04-033000.db.partial']) assert.ok(left.includes(f), f);
    assert.equal(left.length, FOREIGN.length + 2);
    assert.deepEqual(sweepPartials(dir), [], 'nothing left to remove');
  });

  test('sweepPartials without a folder (in memory, or never created) removes nothing and does not throw', () => {
    assert.deepEqual(sweepPartials(null), []);
    assert.deepEqual(sweepPartials(path.join(os.tmpdir(), 'vg-no-such-folder', 'backups')), []);
  });

  test('the next backup clears them; finished backups and other files stay', () => {
    const dir = tmpDir('backup-sweep');
    const { app: a, close } = createApp({ dbFile: path.join(dir, 'vestigo.db'), password: '', scheduler: false, log: quiet });
    try {
      const backups = path.join(dir, 'backups');
      const first = a.backups.run();
      for (const f of [...STALE, ...FOREIGN]) aged(backups, f, 3 * HOUR);
      fs.renameSync(path.join(backups, first.name), path.join(backups, 'vestigo-2026-01-01-033000.db')); // an earlier name: the next backup has its own
      const second = a.backups.run();
      assert.deepEqual(Object.keys(second).sort(), ['bytes', 'name', 'removed'], 'the result keeps its shape');
      const left = fs.readdirSync(backups);
      for (const f of STALE) assert.ok(!left.includes(f), `${f} removed`);
      for (const f of FOREIGN) assert.ok(left.includes(f), `${f} kept`);
      assert.equal(listBackups(backups).length, 2, 'both finished backups are kept');
    } finally { close(); }
  });

  test('the worker-thread backup clears them too, and says so in the log', async () => {
    const dir = tmpDir('backup-sweep-async');
    const file = path.join(dir, 'vestigo.db');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE t(x)');
    const lines = [];
    const b = new Backups({ db, dbFile: file, settings: { all: () => ({ backup_mode: 'daily', backup_time: '03:30' }), get: () => 7 }, log: { ...quiet, info: (m) => lines.push(m) } });
    try {
      fs.mkdirSync(b.dir, { recursive: true });
      aged(b.dir, STALE[0], 2 * HOUR);
      await b.runAsync();
      assert.deepEqual(fs.readdirSync(b.dir).filter((f) => f.endsWith('.partial')), []);
      assert.ok(lines.some((l) => /Removed 1 unfinished backup file /.test(l)), lines.join('\n'));
      lines.length = 0;
      fs.renameSync(path.join(b.dir, listBackups(b.dir)[0].name), path.join(b.dir, 'vestigo-2026-01-01-033000.db'));
      await b.runAsync();
      assert.ok(!lines.some((l) => /unfinished/.test(l)), 'nothing said when there was nothing to remove');
    } finally { db.close(); }
  });

  test('they are cleared before the copy is made (room a backup on a nearly full disk needs), so even when it then fails', () => {
    const dir = tmpDir('backup-fail');
    const file = path.join(dir, 'vestigo.db');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE t(x)');
    const b = new Backups({ db, dbFile: file, settings: { all: () => ({}), get: () => 7 }, log: quiet });
    try {
      fs.mkdirSync(b.dir, { recursive: true });
      aged(b.dir, STALE[0], 2 * HOUR);
      aged(b.dir, 'vestigo-2026-01-01-033000.db', 2 * HOUR); // a finished backup
      b.dbFile = path.join(dir, 'missing', 'vestigo.db'); // the copy cannot be made
      assert.throws(() => b.run());
      assert.ok(b.lastError);
      assert.deepEqual(fs.readdirSync(b.dir), ['vestigo-2026-01-01-033000.db'], 'the unfinished file is gone, the finished backup stays');
    } finally { db.close(); }
  });

  test('a backup refused because one is already running removes nothing', () => {
    const dir = tmpDir('backup-busy');
    const b = new Backups({ db: null, dbFile: path.join(dir, 'vestigo.db'), settings: { all: () => ({}), get: () => 7 }, log: quiet });
    fs.mkdirSync(b.dir, { recursive: true });
    aged(b.dir, STALE[0], 2 * HOUR);
    b.running = true;
    assert.throws(() => b.run(), /already running/);
    assert.ok(fs.existsSync(path.join(b.dir, STALE[0])));
  });

  test('the copy before a schema upgrade clears them as well', () => {
    const dir = tmpDir('backup-upgrade');
    const file = path.join(dir, 'vestigo.db');
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE t(x); PRAGMA user_version = ${SCHEMA_VERSION - 1}`);
    db.close();
    const backups = path.join(dir, 'backups');
    fs.mkdirSync(backups);
    for (const f of STALE) aged(backups, f, 2 * HOUR);
    const name = backupBeforeUpgrade(file, SCHEMA_VERSION, quiet);
    assert.match(name, /^vestigo-before-v\d+-/);
    assert.deepEqual(fs.readdirSync(backups), [name]);
  });
});

describe('logger: a context that cannot be written as JSON', () => {
  /** Run `fn` with everything written to stdout and stderr captured. */
  function captured(fn) {
    const out = [];
    const { write: o } = process.stdout; const { write: e } = process.stderr;
    process.stdout.write = (s) => { out.push(String(s)); return true; };
    process.stderr.write = (s) => { out.push(String(s)); return true; };
    try { fn(); } finally { process.stdout.write = o; process.stderr.write = e; }
    return out.join('');
  }

  test('toJson: plain values are written as JSON.stringify writes them', () => {
    for (const v of [null, 1, 'a', [1, 'b', null], { a: 1, b: { c: [true, false] }, d: undefined }, { when: new Date(0) }]) assert.equal(toJson(v), JSON.stringify(v));
    assert.equal(toJson(undefined), undefined);
  });

  test('toJson: an Error inside keeps its name, message and status', () => {
    const err = Object.assign(new TypeError('bad token'), { status: 401, code: 'E_AUTH' });
    const back = JSON.parse(toJson({ account: 3, cause: err, list: [err] }));
    assert.deepEqual([back.cause.name, back.cause.message, back.cause.status, back.cause.code], ['TypeError', 'bad token', 401, 'E_AUTH']);
    assert.equal(back.list[0].message, 'bad token');
    assert.equal(back.account, 3);
  });

  test('toJson: a BigInt is written as its digits', () => {
    assert.deepEqual(JSON.parse(toJson({ id: 76561198000000000n, n: [1n] })), { id: '76561198000000000', n: ['1'] });
  });

  test('toJson: a value that contains itself is cut at the loop; a value merely used twice is written twice', () => {
    const a = { name: 'a' }; a.self = a; a.list = [a, { up: a }];
    assert.deepEqual(JSON.parse(toJson(a)), { name: 'a', self: '[Circular]', list: ['[Circular]', { up: '[Circular]' }] });
    const shared = { n: 1 };
    const loop = { x: shared, y: shared, inner: { z: shared } }; loop.inner.top = loop;
    assert.deepEqual(JSON.parse(toJson(loop)), { x: { n: 1 }, y: { n: 1 }, inner: { z: { n: 1 }, top: '[Circular]' } });
    const big = { id: 5n }; big.me = big;
    assert.deepEqual(JSON.parse(toJson(big)), { id: '5', me: '[Circular]' });
  });

  test('toJson: a throwing toJSON or getter yields a note, not an exception', () => {
    assert.match(JSON.parse(toJson({ toJSON() { throw new Error('nope'); } })).unserializable, /nope/);
    assert.match(JSON.parse(toJson({ get x() { throw new Error('getter'); } })).unserializable, /getter/);
  });

  for (const json of [false, true]) {
    test(`a circular or BigInt context never throws out of the logger (${json ? 'JSON' : 'plain'} lines)`, () => {
      const log = createLogger({ json, file: '' });
      const ctx = { id: 9n }; ctx.self = ctx;
      const text = captured(() => {
        assert.doesNotThrow(() => log.warn('sync failed', ctx));
        assert.doesNotThrow(() => log.info('fine', { cause: new Error('inner') }));
      });
      assert.match(text, /sync failed/);
      assert.match(text, /\[Circular\]/);
      assert.match(text, /inner/, 'the nested error is readable');
      if (json) for (const line of text.trim().split('\n')) assert.doesNotThrow(() => JSON.parse(line), line);
      assert.equal(log.recent().length, 2);
    });
  }

  test('a warning with such a context is still stored, as valid JSON', () => {
    const dir = tmpDir('logger');
    const log = createLogger({ quiet: true, json: false, file: path.join(dir, 'app.log') });
    const { app: a, close } = createApp({ dbFile: ':memory:', password: '', scheduler: false, log });
    try {
      const ctx = { account: 1, id: 12n, err: new RangeError('too far') }; ctx.loop = ctx;
      log.scoped('sync').warn('odd context', ctx);
      const row = a.db.prepare("SELECT context FROM logs WHERE message = 'odd context'").get();
      assert.ok(row, 'the line reached the logs table');
      const back = JSON.parse(row.context);
      assert.deepEqual([back.account, back.id, back.loop, back.err.name, back.err.message], [1, '12', '[Circular]', 'RangeError', 'too far']);
      assert.match(fs.readFileSync(path.join(dir, 'app.log'), 'utf8'), /odd context .*\[Circular\]/);
    } finally { close(); }
  });
});

describe('ZIP uploads', () => {
  /** A ZIP of { name: Buffer | string }; `opt(name)` may give { method, flags, usize } per file. */
  function zip(files, opt = () => ({})) {
    const locals = []; const central = [];
    let offset = 0;
    for (const [name, content] of Object.entries(files)) {
      const { method = 8, flags = 0, usize } = opt(name);
      const raw = Buffer.from(content);
      const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
      const nameBuf = Buffer.from(name);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
      lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(usize ?? raw.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10);
      ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(usize ?? raw.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
      locals.push(lh, nameBuf, data);
      central.push(ch, nameBuf);
      offset += 30 + nameBuf.length + data.length;
    }
    const cd = Buffer.concat(central);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(files).length, 8); eocd.writeUInt16LE(Object.keys(files).length, 10);
    eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, eocd]);
  }
  const refused = (fn, status, message) => assert.throws(fn, (err) => { assert.equal(err.status, status, err.message); assert.match(err.message, message); return true; });

  test('stored and deflated files are read; folders and macOS metadata are skipped', () => {
    const files = readZip(zip({ 'a.csv': 'one,two\n1,2\n', 'dir/': '', 'dir/b.json': '{"x":1}', '__MACOSX/._a.csv': 'meta', 'dir/._b.json': 'meta' }, (n) => ({ method: n === 'a.csv' ? 0 : 8 })));
    assert.deepEqual([...files.keys()], ['a.csv', 'dir/b.json']);
    assert.equal(files.get('a.csv').toString(), 'one,two\n1,2\n');
    assert.equal(files.get('dir/b.json').toString(), '{"x":1}');
  });

  test('an archive whose file data is cut short is refused, stored or deflated', () => {
    for (const method of [0, 8]) {
      const body = crypto.randomBytes(400); // does not compress: half of it is more than the directory after it
      const whole = zip({ 'games.csv': body }, () => ({ method }));
      // the same archive with the end of the file's data missing: the directory still points at it
      const dataLen = method === 0 ? body.length : zlib.deflateRawSync(body).length;
      const cutAt = 30 + 'games.csv'.length + Math.floor(dataLen / 2);
      const tail = whole.subarray(30 + 'games.csv'.length + dataLen);
      const cut = Buffer.concat([whole.subarray(0, cutAt), tail]);
      // the directory's own offset moved: point the end record at it again
      cut.writeUInt32LE(cutAt, cut.length - 22 + 16);
      assert.equal(readZip(whole).get('games.csv').length, 400);
      refused(() => readZip(cut), 400, /damaged: games\.csv is cut short/);
    }
  });

  test('a password-protected file is refused with a message that says so', () => {
    for (const method of [0, 8]) refused(() => readZip(zip({ 'secret.csv': 'a,b' }, () => ({ method, flags: 1 }))), 400, /secret\.csv is password-protected/);
    // a skipped entry (macOS metadata) being encrypted does not matter
    assert.equal(readZip(zip({ 'a.csv': 'x', '__MACOSX/._a.csv': 'y' }, (n) => ({ flags: n === 'a.csv' ? 0 : 1 }))).size, 1);
  });

  test('the size limit counts what a stored file really holds, not the size its directory declares', () => {
    const big = Buffer.alloc(4096, 0x61);
    // declared as empty: once counted as 0 bytes each, so any number of them passed the limit
    const lying = zip({ 'a.bin': big, 'b.bin': big, 'c.bin': big }, () => ({ method: 0, usize: 0 }));
    refused(() => readZip(lying, { maxBytes: 10_000 }), 413, /too large/);
    assert.equal(readZip(lying, { maxBytes: 20_000 }).size, 3);
    // deflated files are still bounded by their declared size (and inflate stops there)
    refused(() => readZip(zip({ 'a.bin': big, 'b.bin': big, 'c.bin': big }), { maxBytes: 10_000 }), 413, /too large/);
    refused(() => readZip(zip({ 'a.bin': big }, () => ({ usize: 10 }))), 400, /damaged: a\.bin can’t be read/);
  });
});

describe('schedule label', () => {
  const s = (o) => describeSchedule({ schedule_time: '04:00', schedule_weekday: 1, schedule_monthday: 1, ...o });

  test('"every 1" reads as hourly / daily, not "Every 1 hours"', () => {
    assert.equal(s({ schedule_mode: 'hours', schedule_every: 1 }), 'Every hour');
    assert.equal(s({ schedule_mode: 'hours', schedule_every: '1' }), 'Every hour');
    assert.equal(s({ schedule_mode: 'days', schedule_every: 1 }), 'Daily at 04:00');
  });

  test('every other label is as before', () => {
    assert.equal(s({ schedule_mode: 'hours', schedule_every: 6 }), 'Every 6 hours');
    assert.equal(s({ schedule_mode: 'days', schedule_every: 3 }), 'Every 3 days at 04:00');
    assert.equal(s({ schedule_mode: 'hourly' }), 'Every hour');
    assert.equal(s({ schedule_mode: 'daily' }), 'Daily at 04:00');
    assert.equal(s({ schedule_mode: 'weekly', schedule_weekday: 3 }), 'Weekly on Wednesday at 04:00');
    assert.equal(s({ schedule_mode: 'monthly', schedule_monthday: 15 }), 'Monthly on day 15 at 04:00');
    assert.equal(s({ schedule_mode: 'off' }), 'Manual only');
  });
});

describe('webhook: a message too long for Discord', () => {
  test('clip: a short text is untouched; a long one is cut at a line end and marked as cut', () => {
    assert.equal(clip('short', 1900), 'short');
    assert.equal(clip('x'.repeat(1900), 1900), 'x'.repeat(1900), 'exactly the limit fits');
    const lines = Array.from({ length: 200 }, (_, i) => `• Game number ${i} — 1h 30m`).join('\n');
    const out = clip(lines, 1900);
    assert.ok(out.length <= 1900, String(out.length));
    assert.ok(out.endsWith('\n…'), 'ends after a whole line, with the mark');
    assert.ok(lines.startsWith(out.slice(0, -1)), 'nothing but the end is changed');
    // one long line: cut where the limit is
    const one = clip('y'.repeat(5000), 1900);
    assert.equal(one.length, 1900);
    assert.ok(one.endsWith('y…'));
  });

  test('Discord gets the clipped text; Slack and a plain webhook get all of it', async () => {
    const long = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n');
    const sent = [];
    const real = globalThis.fetch;
    globalThis.fetch = async (url, opts) => { sent.push([url, JSON.parse(opts.body)]); return { ok: true, status: 204 }; };
    try {
      await sendSummary('https://discord.com/api/webhooks/1/abc?thread_id=1111111111111111111', { minutes: 1 }, long);
      await sendSummary('https://hooks.slack.com/services/T/B/x', { minutes: 1 }, long);
      await sendSummary('https://example.invalid/hook', { minutes: 1 }, long);
    } finally { globalThis.fetch = real; }
    const [discord, slack, plain] = sent.map(([, body]) => body);
    assert.ok(discord.content.length <= 1900 && discord.content.endsWith('…'), 'cut and marked');
    assert.equal(sent[0][0], 'https://discord.com/api/webhooks/1/abc?wait=true&thread_id=1111111111111111111');
    assert.equal(slack.text, long);
    assert.equal(plain.text, long);
  });

  test('Discord gets cards, in a forum too, and keeps a picture you gave its webhook', async () => {
    const real = globalThis.fetch; const sent = []; let answers = []; let avatar = null;
    globalThis.fetch = async (url, opts) => {
      if (!opts.body) return Response.json({ id: '1', avatar });
      sent.push(JSON.parse(opts.body)); return answers.shift() || Response.json({ id: '1' });
    };
    const no = (code, status) => Response.json({ code }, { status });
    try {
      const at = 'https://ptb.discord.com/api/v10/webhooks/123456789012345678/SECRET-token_1';
      await sendTest(at);
      assert.deepEqual([sent[0].embeds[0].title, sent[0].username, sent[0].content], ['Notifications work', 'Vestigo', '']);
      assert.match(sent[0].avatar_url, /^https:.*icon-512/);
      avatar = 'abc'; await sendTest(at.replace('token_1', 'token_2')); assert.equal(sent.at(-1).avatar_url, undefined);
      answers = [no(220001, 400)]; await sendTest(at); assert.ok(sent.at(-1).thread_name && sent.at(-1).embeds);
      answers = [no(50035, 400)]; await sendTest(at); assert.match(sent.at(-1).content, /Test message/); assert.equal(sent.at(-1).embeds, undefined);
      for (const [answer, says] of [[no(10015, 404), /no longer knows/], [no(50027, 401), /no longer knows/], [no(0, 429), /slow down/], [new Response('<html>', { status: 502 }), /answered 502/]]) {
        answers = [answer]; await assert.rejects(sendTest(at), (e) => says.test(e.message) && !e.message.includes('SECRET'));
      }
    } finally { globalThis.fetch = real; }
  });

  test('Fluxer gets a card on any server, a titled post in a forum, and says what is wrong', async () => {
    const token = 'aB1'.repeat(22).slice(0, 64); const at = `http://chat.local:8080/api/webhooks/1234567890123456789/${token}`;
    const long = `Vestigo · your week\n${Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n')}`;
    const sent = []; let answers = [];
    const real = globalThis.fetch;
    globalThis.fetch = async (url, opts) => { sent.push([url, JSON.parse(opts.body)]); return answers.shift() || Response.json({ id: '1' }); };
    const no = (code, status) => Response.json({ code }, { status });
    try {
      await sendSummary(at, { minutes: 1 }, long);
      const [url, body] = sent[0];
      assert.equal(url, `${at}?wait=true`);
      assert.deepEqual([body.username, body.allowed_mentions, body.thread_name], ['Vestigo', { parse: [] }, undefined]);
      assert.ok(body.content.length <= 1900 && body.content.endsWith('…'));
      await sendSummary(`${at}?thread_id=1111111111111111111`, { minutes: 1 }, 'x');
      assert.equal(sent[1][0], `${at}?wait=true&thread_id=1111111111111111111`);
      answers = [no('WEBHOOK_FORUM_TARGET_REQUIRED', 400)];
      await sendSummary(at, { minutes: 1 }, long);
      assert.equal(sent.at(-1)[1].thread_name, 'Your week');
      for (const [answer, says] of [[no('UNKNOWN_WEBHOOK', 404), /no longer knows that webhook/], [no('CONTENT_BLOCKED', 403), /blocks a word/], [new Response('', { status: 302 }), /redirected/], [new Response('<html>', { status: 502 }), /answered 502/]]) {
        answers = [answer];
        await assert.rejects(sendSummary(at, { minutes: 1 }, 'x'), (e) => says.test(e.message) && !e.message.includes(token));
      }
      // what there is to tell arrives as cards, each within Fluxer's limits whatever a game is called
      const cover = (id) => (id === 7 ? 'https://pics.example/7.jpg' : null); const wild = '*_[x](y)@'.repeat(60);
      const within = () => {
        const { embeds, content } = sent.at(-1)[1]; assert.equal(content, ''); assert.ok(embeds.length <= 10);
        let all = 0;
        for (const e of embeds) {
          assert.ok(e.title && e.title.length <= 256 && e.description.length <= 4096 && (e.fields || []).length <= 25);
          for (const f of e.fields || []) assert.ok(f.value && f.value.length <= 1024, f.name);
          all += e.title.length + e.description.length + (e.fields || []).reduce((n, f) => n + f.name.length + f.value.length, 0);
        }
        assert.ok(all <= 6000, `${all} characters`);
        return embeds;
      };
      const account = { id: 1, platform: 'steam', name: 'My *Steam*' };
      await sendWebhook({ kind: 'fluxer', url: at }, { account, result: { sessions_created: 3, minutes_added: 155, new_sessions: [{ game_id: 7, title: 'A_b', minutes: 60 }, { game_id: 7, title: 'A_b', minutes: 35 }, { game_id: 8, title: 'C', minutes: 60 }] } }, cover);
      const [synced] = within();
      assert.deepEqual([synced.title, synced.description, synced.thumbnail], ['My \\*Steam\\* synced', '3 sessions, 2h 35m played\n\n**A\\_b** · 1h 35m in 2 sessions\n**C** · 1h', { url: 'https://pics.example/7.jpg' }]);
      await sendWebhook(at, { account, result: { sessions_created: 90, minutes_added: 900, new_sessions: Array.from({ length: 90 }, (_, i) => ({ game_id: i, title: `${wild}${i}`, minutes: 10 })) } }, cover);
      assert.match(within()[0].description, /\nand 75 more$/);
      await sendWebhook(at, { account, error: wild.repeat(20) }, cover); assert.match(within()[0].title, /didn’t sync$/);
      await sendAlerts(at, [{ type: 'completed', game_id: 7, title: 'Hades', text: 'Platinum in Hades' }, { type: 'sign_in', text: 'The sign-in for PSN ends on Friday.' }], 'x', cover);
      assert.deepEqual(within().map((e) => [e.title, e.description, !!e.thumbnail]), [['Platinum', 'Hades', true], ['Sign-in about to end', 'The sign\\-in for PSN ends on Friday.', false]]);
      await sendAlerts(at, Array.from({ length: 30 }, () => ({ type: 'milestone', text: `Milestone: ${wild}` })), 'x', cover); assert.equal(within().length, 1);
      const week = { week: { from: 0, to: 6 * 86_400_000 }, minutes: 700, days_played: 5, sessions: 1100, games_played: 9, change_percent: -5, streak_days: 3, top_games: [1, 7, 3].map((id) => ({ game_id: id, title: wild, minutes: 90 })), new_games: Array.from({ length: 40 }, () => ({ title: wild })),
        achievements: { unlocked: 9, points: 50, rarest: { name: wild, title: wild, rarity: 1 }, platinums: Array(40).fill(wild) }, longest_session: { minutes: 90, title: wild }, busiest_day: { weekday: 'Monday', minutes: 90 }, facts: [{ kind: 'on_this_day', text: wild.repeat(5) }, { text: wild.repeat(5) }] };
      await sendSummary(at, week, 'x', cover); assert.match(within()[0].description, /5% less than the week before/);
      await sendSummary(at, { ...week, minutes: 0 }, 'x', cover); assert.match(within()[0].description, /^No tracked play/);
      await sendTest(at); within();
      // a server that won't take a card gets the same in plain text
      answers = [no('INVALID_FORM_BODY', 400)];
      await sendAlerts(at, [{ type: 'milestone', text: 'Milestone: 100 hours' }], 'Milestone: 100 hours', cover);
      assert.deepEqual([sent.at(-1)[1].content, sent.at(-1)[1].embeds], ['Vestigo · Milestone: 100 hours', undefined]);
      // an address that only looks a little like one still gets JSON, as before
      await sendSummary('https://n8n.example/webhooks/1234567890123456789/abc', { minutes: 1 }, 'x');
      assert.equal(sent.at(-1)[1].event, 'summary.weekly');
    } finally { globalThis.fetch = real; }
  });
});

test('migration 12: a stored rarity of 0 becomes unknown; a played game is no wish; real rarities and wishes stay', async () => {
  const { openDb, SCHEMA_VERSION } = await import('../src/db.js');
  const dir = tmpDir('mig12');
  const file = path.join(dir, 'vestigo.db');
  const db = openDb(file);
  db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('X', 'x', 0, 0)").run();
  db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (NULL, 1, 'xbox', '1', 'X', 0, 0, 0)").run();
  const ins = db.prepare('INSERT INTO achievements(entry_id, ach_id, name, unlocked, rarity, first_seen_at, updated_at) VALUES (1, ?, ?, 1, ?, 0, 0)');
  ins.run('a', 'Zero', 0); ins.run('b', 'Real', 0.4); ins.run('c', 'None', null);
  // a played game marked wish-listed, and a real wish
  db.prepare("UPDATE entries SET playtime_min = 600 WHERE id = 1").run();
  db.prepare("UPDATE games SET status = 'wishlist' WHERE id = 1").run();
  db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES ('Wish', 'wish', 'wishlist', 0, 0)").run();
  db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (NULL, 2, 'pc', 'w', 'Wish', 0, 0, 0)").run();
  db.exec('PRAGMA user_version = 11'); db.close();
  const again = openDb(file);
  try {
    assert.equal(again.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.deepEqual(again.prepare('SELECT name, rarity FROM achievements ORDER BY ach_id').all().map((r) => [r.name, r.rarity]), [['Zero', null], ['Real', 0.4], ['None', null]]);
    assert.deepEqual(again.prepare('SELECT title, status FROM games ORDER BY id').all().map((r) => [r.title, r.status]), [['X', 'unset'], ['Wish', 'wishlist']], 'played: no wish');
  } finally { again.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('migration 13: a GameTrack import\'s "Wanted" on a game an account holds is taken back; other wishes stay', async () => {
  const { openDb, SCHEMA_VERSION } = await import('../src/db.js');
  const dir = tmpDir('mig13');
  const file = path.join(dir, 'vestigo.db');
  const db = openDb(file);
  const IMPORT = 1_795_620_466_221;
  db.prepare("INSERT INTO accounts(platform, name, config, created_at) VALUES ('steam', 'Steam', '{}', 0)").run();
  const game = (title, updated) => Number(db.prepare("INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, 'wishlist', 0, ?)").run(title, title.toLowerCase(), updated).lastInsertRowid);
  const entry = (gameId, account, ext, seen = 0) => db.prepare('INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_synced_at) VALUES (?, ?, ?, ?, ?, 0, ?, 0)')
    .run(account, gameId, account ? 'steam' : 'xbox', ext, 'x', seen);
  const owned = game('Owned On Steam', IMPORT); entry(owned, 1, '10');
  const mine = game('Wished By Hand', IMPORT + 5000); entry(mine, 1, '11'); // set in Vestigo, after the import
  const wish = game('A Real Wish', IMPORT); entry(wish, null, 'import:gametrack:a real wish', IMPORT);
  db.exec('PRAGMA user_version = 12'); db.close();
  const again = openDb(file);
  try {
    assert.equal(again.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.deepEqual(again.prepare('SELECT title, status FROM games ORDER BY id').all().map((r) => [r.title, r.status]),
      [['Owned On Steam', 'unset'], ['Wished By Hand', 'wishlist'], ['A Real Wish', 'wishlist']]);
  } finally { again.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
