// A note per game in Trilium, against a stand-in that answers as version 0.108 did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { library, damaged } from './reporting-library.mjs';
import { Reporting } from '../src/services/reporting.js';
import { trilium } from '../src/reporting/trilium.js';

const CONFIG = { url: 'http://notes.local:8080/etapi', token: 'TOK' };
function net() {
  const s = { notes: new Map(), attrs: new Map(), next: 1, writes: 0 };
  s.fetch = async (url, o) => {
    const u = new URL(url); const say = (d, status = 200) => (status === 204 ? new Response(null, { status }) : Response.json(d, { status })); const no = (status, code) => say({ status, code, message: `${code}.` }, status);
    assert.ok(u.pathname.startsWith('/etapi/') && !u.pathname.includes('//')); const path = u.pathname.slice(6); const b = o.body && JSON.parse(o.body);
    if (o.headers.Authorization !== 'TOK') return no(401, 'NOT_AUTHENTICATED');
    if (path === '/app-info') return say({ appVersion: '0.108.1' });
    const view = (id) => ({ noteId: id, ...s.notes.get(id), attributes: [...s.attrs.values()].filter((a) => a.noteId === id || (a.isInheritable && s.notes.get(id).parent === a.noteId)) });
    if (o.method !== 'GET') s.writes++;
    if (path === '/create-note') {
      assert.match(b.noteId, /^[a-zA-Z0-9_]{4,32}$/); assert.ok(b.parentNoteId === 'root' || s.notes.has(b.parentNoteId));
      if (s.notes.has(b.noteId)) return no(409, 'NOTE_ALREADY_EXISTS');
      s.notes.set(b.noteId, { title: b.title, content: b.content, parent: b.parentNoteId }); return say({ note: view(b.noteId), branch: {} }, 201);
    }
    if (path === '/attributes') { assert.ok(b.value); const a = { attributeId: `a${s.next++}`, isInheritable: false, ...b }; s.attrs.set(a.attributeId, a); return say(a, 201); }
    const id = path.split('/').pop();
    if (path.startsWith('/attributes/')) { if (o.method === 'DELETE') { s.attrs.delete(id); return say(null, 204); } Object.assign(s.attrs.get(id), b); return say(s.attrs.get(id)); }
    if (o.method === 'PATCH') { assert.deepEqual(Object.keys(b), ['title']); Object.assign(s.notes.get(id), b); }
    return s.notes.has(id) ? say(view(id)) : no(404, 'NOTE_NOT_FOUND');
  };
  s.note = (title) => { const [id, n] = [...s.notes].find(([, x]) => x.title === title) || []; return id && { id, ...n, labels: Object.fromEntries([...s.attrs.values()].filter((a) => a.noteId === id).map((a) => [a.name, a.value])), count: [...s.attrs.values()].filter((a) => a.noteId === id).length }; };
  return s;
}
const start = (s) => { const l = library(); const r = new Reporting({ db: l.db, settings: l.settings, fetch: s.fetch, targets: [trilium] }); r.configure('trilium', { config: CONFIG, on: true }); return { ...l, r }; };

test('a note per game under Games, whose labels follow and whose text is left alone', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Hades', { minutes: 90, rating: 9 }); add('Celeste');
  await r.send('trilium'); assert.equal(s.notes.size, 3); assert.equal(s.note('Games').labels.viewType, 'table');
  assert.deepEqual([s.note('Hades').labels.status, s.note('Hades').labels.hours, s.note('Hades').labels.rating, s.note('Hades').parent], ['playing', '1.5', '9', s.note('Games').id]);
  const { id } = s.note('Hades'); Object.assign(s.notes.get(id), { content: 'mine', title: 'My Hades' }); s.attrs.set('u', { attributeId: 'u', noteId: id, type: 'label', name: 'mood', value: 'good' });
  const view = [...s.attrs.values()].find((x) => x.name === 'viewType'); view.value = 'grid'; s.writes = 0;
  db.prepare("UPDATE games SET status = 'beaten', beaten_on = '2026-05-21', rating = NULL WHERE id = ?").run(a); await r.send('trilium');
  const n = s.note('My Hades'); assert.deepEqual([n.content, n.labels.status, n.labels.finished, n.labels.rating, n.labels.mood], ['mine', 'beaten', '2026-05-21', undefined, 'good']);
  assert.equal(view.value, 'grid'); assert.equal(s.writes, 3); assert.equal(s.notes.size, 3);
});

test('a new title follows, also for the game that gets a deleted one’s number', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('Wrong'); const b = add('Gone', { status: 'backlog', minutes: 0 }); await r.send('trilium');
  db.prepare("UPDATE games SET title = 'Right' WHERE id = ?").run(a); await r.send('trilium'); assert.ok(s.note('Right')); assert.equal(s.notes.size, 3);
  s.notes.get(s.note('Right').id).title = 'Mine'; db.prepare("UPDATE games SET title = 'Other' WHERE id = ?").run(a); await r.send('trilium'); assert.ok(s.note('Mine'));
  db.exec(`DELETE FROM entries WHERE game_id = ${b}; DELETE FROM games WHERE id = ${b}`); assert.equal(add('New', { status: 'backlog', minutes: 0 }), b); db.exec(`UPDATE games SET created_at = 2 WHERE id = ${b}`);
  await r.send('trilium'); assert.ok(s.note('New')); assert.ok(s.note('Gone'));
});

test('a title is written as text, and what is wrong is said plainly', async () => {
  const s = net(); const { db, add, r } = start(s); const a = add('A <b>'); db.prepare("UPDATE games SET cover_url = 'https://x.test/a.jpg?a=\"1\"&b=2' WHERE id = ?").run(a); await r.send('trilium');
  assert.doesNotMatch(s.note('A <b>').content, /a="1"/);
  await assert.rejects(r.test('trilium', { ...CONFIG, token: 'no' }), /turned down the ETAPI token/);
  r.fetch = async () => new Response('Not found', { status: 404 }); await assert.rejects(r.test('trilium', CONFIG), /not found at that address/);
  assert.match((await start(s).r.test('trilium', CONFIG)).message, /Trilium 0\.108\.1 answered/);
});

test('whatever it answers, every game has one note with each label once', async () => {
  await damaged(async (spoil, what) => {
    const s = net(); const { db, add, r } = start(s); const a = add('A'); add('B');
    r.fetch = spoil(s.fetch); await r.send('trilium').catch((err) => assert.doesNotMatch(err.message, /Something went wrong/, what));
    db.prepare("UPDATE games SET status = 'dropped' WHERE id = ?").run(a); r.fetch = s.fetch; await r.send('trilium').catch(() => r.send('trilium'));
    assert.equal(s.notes.size, 3, what); assert.equal(r.status('trilium').pending, 0, what); assert.equal(s.note('A').labels.status, 'dropped', what);
    for (const t of ['A', 'B', 'Games']) assert.equal(s.note(t).count, Object.keys(s.note(t).labels).length, `${t}: ${what}`);
    assert.equal(s.note('Games').count, 12, what);
  });
});
