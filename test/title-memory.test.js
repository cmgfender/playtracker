import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTitle, matchScore, similarity, numbers, trimTitleCaches } from '../src/services/titles.js';
import { GiveBack } from '../src/services/giveback.js';

test('all UTF-16 pairs preserve ordering and multiplicity, including supplementary characters', () => {
  const alphabet = ['\0', '\u0001', 'a', '\u7fff', '\u8000', '\ufffe', '\uffff', '雪', '🎮', 'é'];
  const pairs = s => Array.from({length:s.length - 1}, (_,i) => s.slice(i,i+2));
  for (const a of alphabet) for (const b of alphabet) for (const c of alphabet) {
    const x = a+b+a+b+c, y = b+c+a+a+b;
    const left = pairs(x), right = pairs(y);
    let count = 0;
    for (const pair of left) {
      const at = right.indexOf(pair);
      if (at >= 0) { count++; right.splice(at, 1); }
    }
    assert.equal(similarity(x,y), 2 * count / (x.length + y.length - 2));
  }
});

test('idle collection drops large title tables without changing duplicate or sequel decisions', () => {
  const check = () => ['Risk of Rain', 'Risk of Rain 2', '雪のゲーム', 'A'.repeat(512) + ' II'].map(title => {
    const key = normalizeTitle(title);
    return [key, numbers(key), matchScore(key, 'risk of rain')];
  });
  const expected = check();
  assert.equal(trimTitleCaches(), 0, 'keep small tables');
  const populate = () => {
    for (let i = 0; i < 22000; i++) matchScore(normalizeTitle('Years of Adventure ' + i), 'years of adventure');
  };
  populate();
  const idle = new GiveBack({ idle: () => true, lastRequest: () => 0, heap: () => 50 * 1048576, gc() {} });
  assert.equal(idle.tick(100), false);
  assert.ok(trimTitleCaches() > 0, 'large tables remained while busy');
  populate();
  assert.equal(idle.tick(10000), true);
  assert.equal(trimTitleCaches(), 0, 'idle collection already released the large tables');
  assert.deepEqual(check(), expected);
  assert.equal(expected[0][2], 1);
  assert.ok(expected[1][2] <= 0.5);
});
