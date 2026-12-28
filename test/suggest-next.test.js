// "What should I play?" with an eye on what else is going on: the next in a series about to come out, several
// stories in progress, who is playing, and words looked for in all of IGDB.
import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { clock, local, startApp, guardNetwork, restoreNetwork, DAY } from './suite/helpers/sessions-stats-harness.js';
import { suggest } from '../src/services/suggest.js';
import { suggestOutside } from '../src/services/suggest-outside.js';
import { stemOf, beforeSequel } from '../src/services/suggest-order.js';
import { Igdb } from '../src/services/igdb.js';
import { setGameTaste } from '../src/services/gametaste.js';
import { STEAM_TAGS } from '../src/services/vibes.js';

const NOW = local(2026, 3, 18, 15);

test('a series is told by its name', () => {
  for (const [a, b] of [['Hades II', 'Hades'], ['Hollow Knight: Silksong', 'Hollow Knight'], ['Death Stranding 2: On the Beach', 'DEATH STRANDING™'], ['The Witcher 3: Wild Hunt', 'The Witcher 4'], ['Ōkami 2', 'Okami']]) assert.equal(stemOf(a), stemOf(b), a);
  for (const [a, b] of [['Super Mario Odyssey', 'Mario Kart 8'], ['Portal', 'Portal Knights'], ['Control', 'Control Freak']]) assert.notEqual(stemOf(a), stemOf(b), a);
  assert.equal(stemOf('X 2'), null);
});

describe('with a library', () => {
  let h; let made = [];
  const add = (title, { status = 'unset', minutes = 0, recent = 0, ttb = null, year = 2020, tags = {}, steam = null, wish = null } = {}) => {
    const id = Number(h.db.prepare('INSERT INTO games(title, norm_title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(title, title.toLowerCase(), status, local(2024, 1, 1), local(2024, 1, 1)).lastInsertRowid);
    made.push(id);
    const app = 8000 + id;
    const e = Number(h.db.prepare("INSERT INTO entries(account_id, game_id, platform, ext_id, title, playtime_min, first_seen_at, last_played_at) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)").run(id, wish ? 'manual' : 'steam', String(app), title, minutes, local(2024, 1, 1), minutes ? NOW - 20 * DAY : null).lastInsertRowid);
    h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, ttb_main, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, ?, 1)").run(id, 70_000 + id, title, ttb, wish ? null : Date.UTC(year, 5, 1));
    for (const [kind, names] of Object.entries(tags)) for (const name of names) h.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(id, kind, name);
    if (steam) h.db.prepare('INSERT INTO steam_tags(appid, tags, next_at) VALUES (?, ?, ?)').run(app, JSON.stringify(steam.map((t, i) => [STEAM_TAGS[t], 100 - i])), NOW + 90 * DAY);
    if (recent) { const end = NOW - 20 * DAY; h.db.prepare("INSERT INTO sessions(entry_id, source, kind, minutes, window_start, window_end, started_at, ended_at, created_at) VALUES (?, 'manual', 'play', ?, ?, ?, ?, ?, ?)").run(e, recent, end - recent * 60_000, end, end - recent * 60_000, end, end); }
    if (wish) { const kept = JSON.parse(h.db.prepare("SELECT value FROM settings WHERE key = 'wish_dates'").get()?.value || '{"at":1,"dates":{}}'); kept.dates[70_000 + id] = wish; h.db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES('wish_dates', ?)").run(JSON.stringify(kept)); }
    return id;
  };
  const look = (opts = {}) => suggest(h.db, { count: 10, seed: 7, now: NOW, ...opts });
  const of = (r, id) => r.picks.find((p) => p.game_id === id);
  const why = (r, id, reason) => of(r, id)?.reasons.find((x) => x.id === reason)?.text;
  before(async () => { guardNetwork(); clock.install(NOW); h = await startApp(); });
  afterEach(async () => {
    for (const id of made) { h.db.prepare('DELETE FROM sessions WHERE entry_id IN (SELECT id FROM entries WHERE game_id = ?)').run(id); h.db.prepare('DELETE FROM entries WHERE game_id = ?').run(id); h.db.prepare('DELETE FROM games WHERE id = ?').run(id); }
    made = []; h.db.prepare("DELETE FROM settings WHERE key IN ('wish_dates', 'suggest_taste')").run();
  });
  after(async () => { await h.close(); restoreNetwork(); clock.uninstall(); });
  const roll = async () => { const { flushRollups } = await import('../src/services/rollup.js'); flushRollups(h.db); };

  test('finish it before the next one, on the wish list, comes out', () => {
    const one = add('Lantern', { minutes: 300, ttb: 900, year: 2018 }); const two = add('Lantern 2', { minutes: 200, ttb: 900, year: 2022 });
    const other = add('Cobalt', { minutes: 300, ttb: 900 }); const plain = look();
    add('Lantern 3: Dusk', { status: 'wishlist', wish: '2026-05-05' });
    const r = look();
    assert.equal(why(r, two, 'before_sequel'), 'Finish it before Lantern 3: Dusk comes out on May 5');
    assert.equal(r.picks[0].game_id, two);
    assert.ok(!why(r, one, 'before_sequel') && !why(r, other, 'before_sequel'), 'only the last one before it');
    assert.ok(of(r, two).score - of(plain, two).score <= 9 && of(r, other).score === of(plain, other).score);
    assert.ok(!look({ mode: 'keep' }).picks.some((p) => p.reasons.some((x) => x.id === 'before_sequel')));
    for (const status of ['beaten', 'dropped']) { h.db.prepare('UPDATE games SET status = ? WHERE id = ?').run(status, two); assert.equal(beforeSequel(h.db, NOW).size, 0, status); }
  });

  test('a month is said as a month; one far off, out already or without a date says nothing', () => {
    const g = add('Ember'); const next = add('Ember II', { status: 'wishlist', wish: '2026-06' });
    assert.equal(why(look(), g, 'before_sequel'), 'Play it before Ember II comes out in June 2026');
    const set = (on) => { h.db.prepare("UPDATE settings SET value = ? WHERE key = 'wish_dates'").run(JSON.stringify({ at: 1, dates: { [70_000 + next]: on } })); return beforeSequel(h.db, NOW).size; };
    assert.deepEqual(['2026-12-01', '2027', '2026-03-10', null, '2026-03-18', '2026-Q2'].map(set), [0, 0, 0, 0, 0, 1]);
  });

  test('with several stories in progress a short game is worth more and a long one less, unless you said how long', async () => {
    const short = add('Tiny', { ttb: 240 }); const long = add('Vast', { ttb: 4000 }); const some = add('Middling', { ttb: 720 });
    const going = (n) => add(`Going ${n}`, { status: 'playing', minutes: 300, recent: 120, ttb: 1500 });
    going('a'); going('b'); add('Endless', { status: 'playing', minutes: 30_000, recent: 200 }); await roll();
    const two = look({ mode: 'new' });
    assert.ok(![short, long].some((id) => why(two, id, 'busy') || why(two, id, 'busy_long')), 'two stories, and one with no ending');
    going('c'); await roll();
    const r = look({ mode: 'new' });
    assert.equal(why(r, short, 'busy'), 'Short, about 4h to finish, and you have 3 games in progress');
    assert.match(why(r, long, 'busy_long'), /^Long, about 67h to finish/);
    const by = (id) => of(r, id).score - of(two, id).score;
    assert.ok(by(short) > 0 && by(short) <= 6 && by(long) < 0 && by(long) >= -6 && by(some) === 0, `${by(short)} ${by(long)} ${by(some)}`);
    setGameTaste(h.db, { set: (x) => h.db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES('suggest_taste', ?)").run(JSON.stringify(x.suggest_taste)) }, { kind: 'dial', name: 'length', lean: 'more' });
    assert.ok(!why(look({ mode: 'new' }), long, 'busy_long'));
  });

  test('who is playing: by IGDB’s modes or Steam’s players, and an unknown game is not a yes', () => {
    const alone = add('Alone', { tags: { mode: ['Single player'] } }); const sofa = add('Sofa', { tags: { mode: ['Single player', 'Split screen'] } });
    const told = add('Told', { steam: ['Local Co-Op', 'Singleplayer'] }); const net = add('Net', { tags: { mode: ['Co-operative'] } }); const none = add('Unknown');
    const ids = (who) => look({ who }).picks.map((p) => p.game_id).sort((a, b) => a - b);
    assert.deepEqual([ids('solo'), ids('couch'), ids('online')], [[alone, sofa, told], [sofa, told], [net]]);
    assert.ok(ids().includes(none));
    assert.equal(look({ who: 'couch' }).excluded_counts.not_who, 3);
    assert.throws(() => look({ who: 'cat' }), { status: 400 });
  });

  test('words are looked for in all of IGDB, by what they mean; without an answer the well-known games do', async () => {
    add('Owned Thing', { year: 1995, tags: { genre: ['Puzzle'] } });
    const rec = (id, name, more = {}) => ({ id, name, total_rating: 80, total_rating_count: 400, first_release_date: Date.UTC(1995, 1, 1) / 1000, game_type: 0, platforms: [{ id: 6, name: 'PC' }], genres: [{ name: 'Puzzle' }], ...more });
    const igdb = new Igdb({ db: h.db, settings: h.app?.settings || { get: () => null }, log: { warn() {}, info() {}, debug() {} } });
    const sent = []; let down = false;
    igdb.configured = () => true;
    igdb.query = async (what, body) => {
      if (what !== 'games') return [];
      if (!/count >= 5 /.test(body)) return [rec(1, 'Famous')];
      sent.push(body); if (down) throw new Error('no');
      return [rec(1, 'Famous'), rec(2, 'Little Lighthouse', { total_rating_count: 9 }), rec(3, 'Owned Thing')];
    };
    const ask = async (q, more = {}) => suggestOutside(h.db, igdb, { now: NOW, count: 10, q, ...more });
    assert.deepEqual((await ask('90s puzzle')).picks.map((p) => p.title), ['Famous', 'Little Lighthouse']);
    assert.match(sent[0], /genres\.name = \("Puzzle"\)/);
    assert.ok(sent[0].includes(`first_release_date >= ${Date.UTC(1990, 0, 1) / 1000}`) && sent[0].includes(`first_release_date < ${Date.UTC(2000, 0, 1) / 1000}`));
    assert.deepEqual((await ask('lighthouse')).picks.map((p) => p.title), ['Little Lighthouse']);
    assert.match(sent[1], /name ~ \*"lighthouse"\*/);
    await ask('90s puzzle'); assert.equal(sent.length, 2, 'an answer is kept');
    await ask(''); await ask('short'); assert.equal(sent.length, 2, 'nothing IGDB could narrow by');
    down = true;
    assert.deepEqual((await ask('strategy or puzzle')).picks.map((p) => p.title), ['Famous']);
    await ask('say "hi" \\ there; limit 1'); assert.ok(!/~ \*"[^"]*[;\\][^"]*"\*/.test(sent.at(-1)), 'only letters and numbers go into the question');
  });
});
