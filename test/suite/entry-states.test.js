import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFetchGuard, startApp } from './helpers/ui-e2e-harness.js';
import { consoleQuery } from '../../public/find.js';

test('A console shortcut must not absorb a game title', () => {
  for (const [text,id] of [['PS1','ps1'], ['PlayStation 2','ps2'], ['my PS3 games','ps3'],
    ['games I played on N64','n64'], ['GameCube','gamecube'], ['Game Cube games','gamecube'], ['Game Boy','gb'],
    ['What did I play on Nintendo 64?', 'n64'], ['I had a PS2','ps2'], ['my Nintendo GameCube','gamecube'],
    ['my PlayStation 2 collection','ps2'], ['I had a PS1','ps1'], ['my n64 games?','n64'],
    ['Game Boy Color','gbc'], ['Game Boy Advance','gba']]) {
    assert.equal(consoleQuery(text),id);
  }
  for (const text of ['Super Mario 64','Mario Kart 64','Wii Sports','PS2 Classics Collection','PlayStation 2 Collection','Game Boy Advance Wars','My Wii Sports Collection','Xbox 360 Arcade Hits','toString','constructor']) {
    assert.equal(consoleQuery(text),null,text);
  }
});

for (const runtime of ['ios','server']) test('Today, Library and Librarian agree as a library grows on ' + runtime, async t => {
  const guard = installFetchGuard();
  t.after(() => guard.restore());
  const app = await startApp({runtime});
  t.after(() => app.close());
  const snapshot = () => app.db.prepare('SELECT COUNT(*) n, SUM(playtime_min) minutes FROM entries').get();
  let total = 0;
  for (const size of [0,1,180,1200]) {
    const games = Array.from({length:size-total},(_,i) => ({
      title:'Example library ' + (total+i+1), platform:'steam', playtime_minutes:(total+i+1)*7,
    }));
    if (games.length) await app.ok('/import',{method:'POST',body:{games}});
    total = size;
    const before = snapshot();
    assert.equal(before.n,size);
    // Reopen the same views with cached answers, then import again.
    for (let visit=0; visit<2; visit++) {
      const [home,review,library,dupes,history] = await Promise.all([
        '/summary','/librarian/overview','/games?limit=6&sort=recent','/duplicates?summary=true','/history/summary',
      ].map(url => app.ok(url)));
      assert.equal(home.lifetime.games,size);
      assert.equal(review.checked,size);
      assert.equal(review.total,before.minutes || 0);
      assert.equal(library.items.length,Math.min(6,size));
      assert.equal(dupes.counts.double_counted,0);
      assert.ok(Array.isArray(history.rows));
      assert.deepEqual(snapshot(),before);
    }
  }
  assert.deepEqual(guard.external,[]);
});
