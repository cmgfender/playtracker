// A name with nothing to see in it (a stray zero-width space, a lone ™, a control character) is no
// name: it made a game with an empty line in the library, one its own export could not bring back.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const BLANK = ['\u200b', '\ufeff\u200d', '\u2800', '™', ' ® ', '\u0000', '\u3164'];

describe('names with nothing to see', () => {
  let app; let base; let db;
  before(async () => {
    app = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
    db = app.app.db;
  });
  after(() => app.close());
  const send = async (method, path, body, type = 'application/json') => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': type }, body: type === 'text/csv' ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const titles = () => db.prepare('SELECT title FROM games ORDER BY id').all().map((g) => g.title);

  test('adding, renaming and logging play refuse one', async () => {
    const { body: g } = await send('POST', '/games', { title: 'Hades' });
    for (const title of BLANK) {
      const what = JSON.stringify(title);
      assert.equal((await send('POST', '/games', { title })).status, 400, `add ${what}`);
      assert.equal((await send('PATCH', `/games/${g.id}`, { title })).status, 400, `rename to ${what}`);
      assert.equal((await send('POST', '/add-play', { title, plays: [{ minutes: 60, year: 2020 }] })).status, 400, `play of ${what}`);
    }
    assert.deepEqual(titles(), ['Hades']);
  });

  test('an import leaves such a row out and counts it', async () => {
    const { status, body } = await send('POST', '/import', `title,playtime_minutes\n${BLANK.map((t) => `"${t}",30`).join('\n')}\nCeleste,60\n`, 'text/csv');
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.skipped, BLANK.length);
    assert.deepEqual(titles(), ['Hades', 'Celeste']);
  });

  test('real names keep their marks: emoji, joined scripts, one symbol', async () => {
    const real = ['👩‍🚀', 'می‌خواهم', '!', '+', '∞', '影'];
    for (const title of real) assert.equal((await send('POST', '/games', { title })).status, 200, title);
    assert.deepEqual(titles().slice(2), real);
  });
});
