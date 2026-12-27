import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { GiveBack } from '../../src/services/giveback.js';

const MB = 1048576;
const setup = (over = {}) => {
  const s = { heap: 100 * MB, idle: true, last: 0, calls: [] };
  const g = new GiveBack({ idle: () => s.idle, lastRequest: () => s.last, heap: () => s.heap, gc: (o) => { s.calls.push(o); s.heap = 40 * MB; }, ...over });
  return { s, g };
};

test('memory is given back once the server has been quiet, not while it is used', () => {
  const { s, g } = setup();
  s.last = 100_000;
  assert.equal(g.tick(104_000), false, 'asked a moment ago');
  s.idle = false;
  assert.equal(g.tick(106_000), false, 'answering, preparing or syncing');
  s.idle = true;
  assert.equal(g.tick(106_000), true);
  assert.equal(s.calls[0].flavor, 'last-resort');
});

test('it is not done again until the heap has grown, and not twice within a minute', () => {
  const { s, g } = setup();
  assert.equal(g.tick(100_000), true);
  assert.equal(g.tick(200_000), false, 'nothing to give back');
  s.heap = 50 * MB;
  assert.equal(g.tick(200_000), false, 'too little to be worth a pause');
  s.heap = 90 * MB;
  assert.equal(g.tick(130_000), false, 'too soon');
  assert.equal(g.tick(200_000), true);
  assert.equal(s.calls.length, 2);
});

test('without --expose-gc nothing runs', () => {
  const { g } = setup({ gc: null });
  g.start();
  assert.equal(g.timer, undefined);
});

test('the image and npm start pass --expose-gc', () => {
  const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
  assert.match(read('Dockerfile'), /CMD \["sh", "start\.sh"\]/);
  assert.match(read('start.sh'), /exec node "\$@" --expose-gc/);
  assert.match(JSON.parse(read('package.json')).scripts.start, /--expose-gc/);
});

test('this Node really hands the memory back', () => {
  const url = new URL('../../src/services/giveback.js', import.meta.url).href;
  const code = `import { GiveBack } from ${JSON.stringify(url)};
    const g = new GiveBack({ idle: () => true, lastRequest: () => 0 });
    let held = Array.from({ length: 1_000_000 }, (_, i) => ({ i, s: [i] }));
    const full = g.heap(); held = held.length;
    if (!g.tick()) throw new Error('did not run');
    console.log(JSON.stringify([full, g.heap()]));`;
  const r = spawnSync(process.execPath, ['--expose-gc', '--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [full, left] = JSON.parse(r.stdout);
  assert.ok(left < full / 3, `${full} -> ${left}`);
});
