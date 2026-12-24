// The games of one platform to VideoGameTrackarr, against a stand-in written from its connector API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { videogametrackarr } from '../src/reporting/videogametrackarr.js';

let place = 0;
function net() {
  const s = { url: `http://shelf${++place}.local:8000`, pairs: [], tokens: new Set(), games: new Map(), syncs: 0, off: false };
  s.approve = () => { s.pairs.at(-1).approved = true; };
  s.fetch = async (url, o) => {
    const u = new URL(url); assert.equal(u.origin, s.url); const b = JSON.parse(o.body); const path = u.pathname.replace('/api/connect/vestigo-gog', '');
    if (s.off || path === u.pathname) return Response.json({ detail: 'Not Found' }, { status: 404 });
    if (path === '/pair') { const p = { code: `ABCD-EFG${s.pairs.length + 2}`, poll: `poll${s.pairs.length}` }; s.pairs.push(p); assert.equal(b.deviceName, 'Vestigo'); return Response.json({ code: p.code, pollToken: p.poll, approveUrl: 'x', expiresAt: 'x' }); }
    if (path === '/pair/poll') {
      const p = s.pairs.find((x) => x.poll === b.pollToken); if (!p || p.gone) return Response.json({ status: 'expired', token: null }); if (!p.approved) return Response.json({ status: 'pending', token: null });
      p.gone = true; const token = `T${s.tokens.size}${p.poll}`; s.tokens.add(token); return Response.json({ status: 'approved', token });
    }
    if (!s.tokens.has((o.headers.Authorization || '').replace('Bearer ', ''))) return Response.json({ detail: 'Unknown device token' }, { status: 401 });
    assert.equal(b.complete, false, 'nothing there is ever marked as gone'); assert.ok(b.games.length <= 5000); s.syncs++; let added = 0;
    for (const g of b.games) { assert.ok(g.id.length <= 100 && g.name); if (!s.games.has(g.id)) added++; s.games.set(g.id, [g.name, g.igdbId ?? null]); }
    return Response.json({ added, existing: b.games.length - added, absent: 0, unknown: [] });
  };
  return s;
}
function start(s) { const l = library(); return { ...l, config: { url: s.url, slug: 'Vestigo-GOG', platform: 'gog' }, r: new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [videogametrackarr] }) }; }
/** What Save & test does: tried first, saved only then. */
const save = async (r, config) => { await r.test('videogametrackarr', config); return r.configure('videogametrackarr', { config }); };
async function paired(s, l) { await assert.rejects(save(l.r, l.config)); s.approve(); await save(l.r, l.config); l.r.configure('videogametrackarr', { on: true }); }

test('it asks for a code, says where to approve it, and fetches the token itself', async () => {
  const s = net(); const { r, config, settings } = start(s);
  await assert.rejects(save(r, config), (e) => e.message.includes('approve the code ABCD-EFG2 at http://shelf') && e.field === 'token');
  await assert.rejects(save(r, config), /ABCD-EFG2 is not approved yet/); assert.equal(s.pairs.length, 1); s.approve();
  const st = await save(r, config); assert.deepEqual([st.configured, st.where], [true, `${new URL(s.url).host}, GOG games`]);
  assert.ok(!JSON.stringify(st).includes('T0poll0'), 'the token is not shown'); assert.equal(settings.get('reporting').videogametrackarr.config.token, 'T0poll0');
  await save(r, config); assert.equal(s.pairs.length, 1);
  // a code that ran out, and a token taken back there: a new code each time
  s.tokens.clear(); await assert.rejects(save(r, config), /approve the code ABCD-EFG3/); s.pairs.at(-1).gone = true; await assert.rejects(save(r, config), /approve the code ABCD-EFG4/); s.approve(); await save(r, config); await r.test('videogametrackarr');
});

test('the games of that platform go once, with their IGDB number', async () => {
  const s = net(); const l = start(s); const { add, r, db } = l; await paired(s, l);
  const a = add('Tunic', { platform: 'gog', igdb: 7 }); add('Steam only'); add('Unplayed', { platform: 'gog', minutes: 0, status: 'unset' }); add('Secret', { platform: 'gog', hidden: 1 }); add('Wish', { platform: 'gog', status: 'wishlist' });
  await r.send('videogametrackarr'); assert.deepEqual([...s.games.values()], [['Tunic', 7], ['Unplayed', null]]);
  db.prepare("UPDATE games SET status = 'beaten', rating = 9 WHERE id = ?").run(a); assert.equal(r.status('videogametrackarr').pending, 0);
  s.tokens.clear(); add('New', { platform: 'gog' }); await assert.rejects(r.send('videogametrackarr'), /Press Save & test to pair again/);
});

test('another platform or connector asks for its own token, never sending the old one', async () => {
  const s = net(); const l = start(s); await paired(s, l); const seen = []; const f = l.r.fetch; l.r.fetch = (url, o) => { seen.push([url, o.headers.Authorization]); return f(url, o); };
  await assert.rejects(save(l.r, { ...l.config, slug: 'other' }), /no connector with that name/); assert.ok(seen.every(([, a]) => !a));
});

test('whatever it answers, every game is there once', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const l = start(s); await paired(s, l); l.add('A', { platform: 'gog' }); l.add('B', { platform: 'gog' });
    l.r.fetch = spoil(s.fetch); await l.r.send('videogametrackarr').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    l.r.fetch = s.fetch; await l.r.send('videogametrackarr'); assert.deepEqual([s.games.size, l.r.status('videogametrackarr').pending], [2, 0], what);
  });
  // and pairing starts over when an answer is lost
  await damaged(async (spoil, what) => {
    const s = net(); const { r, config } = start(s); r.fetch = spoil(s.fetch);
    const go = async () => { for (let i = 0; i < 6; i++) { try { await save(r, config); return true; } catch (err) { assert.doesNotMatch(err.message, /Something went wrong|undefined/, what); if (s.pairs.length) s.approve(); } } return false; };
    assert.ok(await go(), what);
  });
});
