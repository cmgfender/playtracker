import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Settings } from '../src/services/settings.js';
import { importRows, exportChunks } from '../src/services/importer.js';
import { secretTrophies } from '../src/services/secret-trophies.js';

function library(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  return {
    db,
    load: (rows, ownExport = true) => importRows(db, rows, { settings: new Settings(db).all(), ownExport }),
    file: () => JSON.parse([...exportChunks(db)].join('')).games,
    has: id => secretTrophies(db).found.some(x => x.id === id),
  };
}

const start = new Date(2024, 8, 13, 13, 13).getTime(); // Friday the 13th at 1:13 pm
const iso = n => new Date(start + n * 60000).toISOString();
const session = { started_at: iso(0), ended_at: iso(20), minutes: 20, note: 'The last level' };
const row = play => ({ title: 'Clouds', platform: 'xbox', playtime_minutes: 20, sessions: [play] });

for (const confidence of ['exact', 'pinned', 'window']) {
  test('JSON preserves ' + confidence + ' play and its clock eligibility through two transfers', t => {
    const a = library(t);
    a.load([row(session)]);
    a.db.prepare("UPDATE sessions SET confidence = ? WHERE kind = 'play'").run(confidence);
    assert.equal(a.has('thirteen'), confidence === 'exact');
    let rows = a.file();
    for (let i = 0; i < 2; i++) {
      const b = library(t);
      b.load(rows);
      b.load(rows);
      assert.equal(b.has('thirteen'), confidence === 'exact');
      assert.deepEqual(b.db.prepare("SELECT confidence, started_at, ended_at, minutes, note FROM sessions WHERE kind = 'play'").all().map(r => ({...r})),
        [{ confidence, started_at: start, ended_at: start + 1200000, minutes: 20, note: session.note }]);
      rows = b.file();
    }
  });
}

for (const [name, play, own] of [
  ['legacy export', session, true],
  ['other file', { ...session, confidence: 'exact' }, false],
  ['missing end', { ...session, confidence: 'exact', ended_at: null }, true],
  ['reversed end', { ...session, confidence: 'exact', ended_at: iso(-2) }, true],
  ['day only', { ...session, confidence: 'exact', day_only: true }, true],
  ['unknown precision', { ...session, confidence: 'estimated' }, true],
  ['gap', { ...session, confidence: 'exact', basis: 'gap' }, true],
]) {
  test(name + ' cannot manufacture a timed trophy', t => {
    const h = library(t);
    h.load([row(play)], own);
    assert.equal(h.has('thirteen'), false);
    assert.equal(h.db.prepare("SELECT COUNT(*) n FROM sessions WHERE confidence='exact'").get().n, 0);
  });
}

test('a session kept outside charts retains precision without adding tracked time', t => {
  const a = library(t), b = library(t);
  const source = { ...row(session), sessions: [], uncharted_sessions: [{ ...session, confidence: 'exact' }] };
  a.load([source]);
  assert.equal(a.file()[0].uncharted_sessions[0].confidence,'exact');
  b.load(a.file());
  b.load(a.file());
  assert.equal(b.db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'baseline' AND confidence = 'exact'").get().n,1);
  assert.equal(b.db.prepare("SELECT COUNT(*) n FROM sessions WHERE kind = 'play'").get().n,0);
  assert.equal(b.has('thirteen'),false);
});

test('a replay leaves a local correction to the timing alone', t => {
  const a = library(t);
  const source = row({ ...session, confidence: 'exact' });
  a.load([source]);
  assert.ok(a.has('thirteen'));
  a.db.exec("UPDATE sessions SET confidence = 'pinned' WHERE kind = 'play'");
  a.load([source]);
  assert.equal(a.has('thirteen'),false);
  assert.equal(a.file()[0].sessions[0].confidence,'pinned');
});
