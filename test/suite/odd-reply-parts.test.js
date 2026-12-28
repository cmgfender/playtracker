// Replies that are mostly right with one part wrong: a sync reads what it can, and a sign-in
// PlayStation drops early is renewed, rather than every sync failing until the old one runs out.
import './helpers/psn-custom-tz.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { local, clock, installFetch, restoreFetch, usePsn, FakePSN, psnTitle, NPSSO, HOUR, DAY, startApp } from './helpers/psn-custom-harness.js';
import { parsePlayHistory } from '../../src/providers/nintendo.js';

const T0 = local(2026, 3, 2, 20, 0);
before(() => { clock.install(); installFetch(); });
after(() => { restoreFetch(); clock.restore(); });

async function linked(tc, psn) {
  clock.set(T0);
  const t = await startApp(); tc.after(() => t.close());
  usePsn(psn);
  const r = await t.api('POST', '/accounts', { platform: 'psn', name: 'PS5', config: { npsso: NPSSO }, sync: false });
  assert.equal(r.status, 200, r.text);
  return { t, id: r.body.id };
}
const minutes = (t, id) => t.db.prepare('SELECT playtime_min FROM entries WHERE ext_id = ?').get(id)?.playtime_min;

test('a kept PlayStation sign-in refused before its time is renewed once, and the sync goes on', async (tc) => {
  const psn = new FakePSN(); psn.add(psnTitle({ id: 'PPSA01411_00', name: 'Spider-Man 2', minutes: 300, first: T0 - 40 * DAY, last: T0 - 5 * DAY }));
  const { t, id } = await linked(tc, psn);
  assert.equal((await t.syncNow(id)).status, 200);
  // Sony drops the access token (a new sign-in elsewhere); the refresh token still works
  psn.access.clear(); psn.play('PPSA01411_00', { minutes: 30, end: T0 + 10 * 60_000 });
  clock.set(T0 + 20 * 60_000); psn.reset(); // (well before the hour it was given)
  const r = await t.syncNow(id);
  assert.equal(r.status, 200, r.text);
  assert.equal(minutes(t, 'PPSA01411_00'), 330);
  assert.equal(psn.count('token'), 1, 'renewed once, with the refresh token');
  assert.equal(psn.of('token')[0].form.grant_type, 'refresh_token');
  // and a token refused again is no loop: the sync fails as before
  psn.access.clear(); psn.revokeAll(); psn.validNpsso.clear(); psn.reset();
  clock.set(T0 + 30 * 60_000);
  assert.notEqual((await t.syncNow(id)).status, 200);
  assert.ok(psn.count('gamelist') <= 2);
});

test('a sign-in said to last for ages is still renewed within a day', async (tc) => {
  const psn = new FakePSN({ accessTtlS: 1e12 });
  psn.add(psnTitle({ id: 'PPSA01411_00', name: 'Spider-Man 2', minutes: 300, first: T0 - 40 * DAY, last: T0 - 5 * DAY }));
  const { t, id } = await linked(tc, psn);
  assert.equal((await t.syncNow(id)).status, 200);
  const kept = JSON.parse(t.db.prepare('SELECT state FROM accounts WHERE id = ?').get(id).state);
  assert.ok(kept.access_expires_at <= T0 + DAY, new Date(kept.access_expires_at).toISOString());
});

test('a picture or a name that is not text leaves that part out, not every game', async (tc) => {
  const psn = new FakePSN();
  psn.add(psnTitle({ id: 'PPSA01411_00', name: 'Spider-Man 2', minutes: 300, first: T0 - 40 * DAY, last: T0 - 5 * DAY }), psnTitle({ id: 'CUSA07408_00', name: 'God of War', minutes: 120, first: T0 - 90 * DAY, last: T0 - 60 * DAY }));
  psn.titles[0].imageUrl = { url: 'x' }; psn.titles[1].concept.media = { images: 'none' }; psn.titles[1].name = true;
  const { t, id } = await linked(tc, psn);
  const r = await t.syncNow(id);
  assert.equal(r.status, 200, r.text);
  assert.equal(minutes(t, 'PPSA01411_00'), 300);
  assert.equal(minutes(t, 'CUSA07408_00'), 120);
  const rows = t.db.prepare('SELECT title, icon_url, cover_url FROM entries ORDER BY ext_id').all();
  assert.ok(rows.every((e) => typeof e.title === 'string' && e.title && !/object|true/.test(e.title)), JSON.stringify(rows));
  assert.ok(rows.every((e) => e.icon_url == null || typeof e.icon_url === 'string'));
});

test('Nintendo: a part of the play history that is not a list is passed over', () => {
  const game = { titleId: '01007EF00011E000', titleName: 'Breath of the Wild', totalPlayedMinutes: 300, lastPlayedAt: '2026-02-20T10:00:00Z', firstPlayedAt: '2025-12-01T10:00:00Z' };
  for (const odd of [5, true, {}, 'x']) {
    const items = parsePlayHistory({ playHistories: [game], hiddenTitleList: odd, recentPlayHistories: [{ playedDate: '2026-02-20', dailyPlayHistories: odd }, odd] });
    assert.deepEqual(items.map((i) => [i.extId, i.playtimeMin]), [['01007EF00011E000', 300]]);
    assert.deepEqual(parsePlayHistory({ playHistories: [game], recentPlayHistories: odd }).map((i) => i.playtimeMin), [300]);
  }
});

test('PlayStation busy or blocked at sign-in is not taken for a rejected token, and the next sync signs in', async (tc) => {
  const psn = new FakePSN(); psn.add(psnTitle({ id: 'PPSA01411_00', name: 'Spider-Man 2', minutes: 300, first: T0 - 40 * DAY, last: T0 - 5 * DAY }));
  const { t, id } = await linked(tc, psn);
  const page = { status: 403, raw: '<html><title>Access Denied</title></html>', headers: { 'content-type': 'text/html' } };
  for (const odd of [{ status: 429 }, { status: 503 }, page, { status: 200, raw: '<html>Down for maintenance</html>', headers: { 'content-type': 'text/html' } }]) {
    psn.failNext('authorize', odd);
    const r = await t.syncNow(id);
    const a = t.db.prepare('SELECT last_error FROM accounts WHERE id = ?').get(id);
    assert.doesNotMatch(`${r.text} ${a.last_error}`, /NPSSO|npsso|copy a fresh/, JSON.stringify(odd));
    assert.equal(minutes(t, 'PPSA01411_00') ?? null, null);
  }
  assert.equal((await t.syncNow(id)).status, 200);
  assert.equal(minutes(t, 'PPSA01411_00'), 300);
});

test('a sign-in code whose exchange went unanswered is not sent twice: a new one is asked for', async (tc) => {
  const psn = new FakePSN(); psn.add(psnTitle({ id: 'PPSA01411_00', name: 'Spider-Man 2', minutes: 300, first: T0 - 40 * DAY, last: T0 - 5 * DAY }));
  const { t, id } = await linked(tc, psn);
  // Sony takes the code, then the answer is lost on the way back
  let lost = 1;
  const real = psn.handle.bind(psn);
  psn.handle = async (u, o) => { const r = await real(u, o); return psn.calls.at(-1).ep === 'token' && lost-- > 0 ? new Response('Bad Gateway', { status: 502 }) : r; };
  const r = await t.syncNow(id);
  assert.equal(r.status, 200, r.text);
  assert.equal(minutes(t, 'PPSA01411_00'), 300);
  const codes = psn.of('token').map((c) => c.form.code);
  assert.equal(new Set(codes).size, codes.length, `every code sent once: ${codes}`);
});

test('Nintendo: one console\'s row for a game sent twice is the same play, not twice the hours', () => {
  const row = { titleId: '01007EF00011E000', titleName: 'Breath of the Wild', platform: 'HAC', totalPlayedMinutes: 300, totalPlayedDays: 9, lastPlayedAt: '2026-02-20T10:00:00Z', firstPlayedAt: '2025-12-01T10:00:00Z' };
  const read = (...rows) => parsePlayHistory({ playHistories: rows })[0];
  assert.equal(read(row, row).playtimeMin, 300);
  assert.equal(read(row, { ...row, totalPlayedMinutes: 600 }).playtimeMin, 600, 'the larger of the two');
  assert.equal(read({ ...row, totalPlayedMinutes: 600 }, row).playtimeMin, 600);
  assert.equal(read(...Array(50).fill(row)).playtimeMin, 300);
  assert.equal(read(row, row).meta.played_days, 9);
  // (a row for each Switch is still added up)
  assert.equal(read(row, { ...row, platform: 'BEE', totalPlayedMinutes: 100 }).playtimeMin, 400);
});
