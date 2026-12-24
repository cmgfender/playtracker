// The picture Share makes in a browser (public/sharecard.js), drawn on a stand-in canvas that notes what is written where.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const W = 1080;
let was; let drawn;
before(() => {
  was = globalThis.document;
  globalThis.document = {
    createElement() {
      const ctx = {
        font: '', fillStyle: '', textBaseline: '',
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect() {},
        get size() { return Number(/(\d+)px/.exec(this.font)[1]); },
        // about as wide as San Francisco's bold figures and small letters
        measureText(t) { return { width: [...t].reduce((n, c) => n + (/[a-z ,.]/.test(c) ? 0.5 : 0.62), 0) * this.size }; },
        fillText(t, x, y) { drawn.push({ t, x, y, size: this.size, right: x + this.measureText(t).width }); },
      };
      return { getContext: () => ctx, toBlob: (done) => done({}) };
    },
  };
});
after(() => { globalThis.document = was; });

async function draw(card) {
  drawn = [];
  const { drawShareCard } = await import('../public/sharecard.js');
  await drawShareCard(card);
  return drawn;
}
const YEAR = {
  kicker: 'My 2026 in games', bigLabel: 'time played', titleLabel: 'Game of the year', title: 'Hades', foot: '2026 in review',
  rows: [['Games played', '64'], ['Finished', '12'], ['Mostly on', 'Steam']],
  list: { title: 'Top games', items: [['Hades', '120h 5m'], ['Celeste', '64h 12m'], ['Tunic', '31h']] },
};

test('the hours are never cut, however many: they get smaller', async () => {
  for (const big of ['59m', '512h 30m', '1,234h 56m', '31,368h 46m']) {
    const words = await draw({ ...YEAR, big });
    const at = words.find((w) => w.t === big);
    assert.ok(at, `${big} is written whole: ${words.map((w) => w.t).join(' | ')}`);
    assert.ok(at.right <= W - 88 + 1, `${big} stays inside the picture`);
    assert.ok(at.size >= 100, `${big} is still the largest thing on it (${at.size}px)`);
  }
  assert.equal((await draw({ ...YEAR, big: '59m' })).find((w) => w.t === '59m').size, 200);
});

test('so does the line with your trophies; a very long title ends in an ellipsis, and an emoji is not halved', async () => {
  const medals = '92 platinum, 198 gold, 288 silver, 1,006 bronze';
  assert.ok((await draw({ kicker: 'My trophy case', big: '1,101', bigLabel: 'trophies', title: medals, rows: [] })).some((w) => w.t === medals));
  const long = (await draw({ ...YEAR, big: '9h', title: '🎮'.repeat(80) })).find((w) => w.t.startsWith('🎮'));
  assert.match(long.t, /^(🎮)+…$/u);
  assert.ok(long.right <= W - 88 + 1);
});

test('nothing on a full picture runs into the line below it, or the name at the foot', async () => {
  const words = await draw({ ...YEAR, big: '1,234h' });
  const lines = [...new Set(words.map((w) => w.y))].sort((a, b) => a - b).map((y) => ({ y, size: Math.max(...words.filter((w) => w.y === y).map((w) => w.size)) }));
  // (a figure's comma reaches about a fifth of its size below the line it stands on, a capital 0.72 above)
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i - 1].y + lines[i - 1].size * 0.2 < lines[i].y - lines[i].size * 0.72, `${JSON.stringify(lines[i - 1])} and ${JSON.stringify(lines[i])}`);
  assert.equal(lines.at(-1).y, 1350 - 92, 'the name is the last line');
});
