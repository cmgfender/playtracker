// Charts of a library that goes back decades: bars too thin for a pattern, twenty-six years to pick
// from, weekday averages over the tracked days only, and reigns, lanes and genres by year.
// Run: node --disable-warning=ExperimentalWarning --test test/suite/ui-e2e-long-history-charts.test.js
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, skipReason, installFetchGuard, startApp, openPage, waitView, overflow, PHONE, DESKTOP, DAY, HOUR } from './helpers/ui-e2e-harness.js';

const UI = { skip: skipReason || false };
let browser; let guard; let S;
const Y = new Date().getFullYear();
const CONSOLES = ['Nintendo 64', 'GameCube', 'Xbox 360', 'PC'];

before(async () => {
  if (skipReason) return;
  guard = installFetchGuard();
  browser = await chromium.launch();
  S = await startApp();
  const post = (path, body) => S.ok(path, { method: 'POST', body });
  for (let y = Y - 26, i = 0; y < Y; y++, i++) {
    const g = await post('/games', { title: `WIDE MEMORY HARBOR ${y}`, played_on: CONSOLES[i % 4], history: { minutes: 2400 + 60 * i, first_played_at: `${y}-03-05`, last_played_at: `${y}-06-20` } });
    for (const [kind, name] of [['genre', i % 2 ? 'Puzzle' : 'Racing'], ['engine', 'Source']]) S.app.db.prepare('INSERT INTO game_tags(game_id, kind, name) VALUES (?, ?, ?)').run(g.id, kind, name);
    S.app.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, fetched_at) VALUES (?, ?, 'title', ?)").run(g.id, 9000 + i, Date.now());
  }
  const now = await post('/games', { title: 'Played Lately', played_on: 'PC' });
  // two hours a day for the last four weeks
  for (let d = 1; d <= 28; d++) await post('/sessions', { game_id: now.id, minutes: 120, ended_at: new Date(Date.now() - d * DAY).setHours(18, 0, 0, 0) });
});
after(async () => { await browser?.close(); if (guard) assert.deepEqual(guard.external, []); guard?.restore(); S?.close(); });

async function open(path, viewport = PHONE, colorScheme = 'dark') {
  const h = await openPage(browser, S.origin, { viewport, colorScheme });
  await h.page.goto(`${S.origin}${path}`);
  await waitView(h.page);
  await h.settle();
  return h;
}
async function section(page, id) {
  const sec = page.locator(`#ins-${id}`);
  await sec.scrollIntoViewIfNeeded();
  await sec.locator('.ins-ph').waitFor({ state: 'detached', timeout: 8000 });
  return sec;
}

describe('charts of decades of play', UI, () => {
  test('all time on a phone: thin bars take one paler shade, and the legend says so', async () => {
    const h = await open('/stats?range=all');
    try {
      const chart = h.page.locator('.chart.bar').first();
      assert.equal(await chart.getAttribute('data-fine'), '');
      assert.equal(await chart.locator('svg .mk[fill^="url("]').count(), 0, 'no pattern in a bar a few pixels wide');
      const legend = h.page.locator('.chart.bar + .legend').first();
      assert.match(await legend.innerText(), /Paler: history · /);
      assert.equal(await legend.locator('.lg-kind:visible').count(), 0);
      const o = await overflow(h.page, PHONE.width);
      assert.ok(o.doc <= o.client, JSON.stringify(o.culprit));
    } finally { await h.close(); }
  });

  test('all time on a desktop: the bars keep the patterns and their legend', async () => {
    const h = await open('/stats?range=all', DESKTOP);
    try {
      const chart = h.page.locator('.chart.bar').first();
      assert.equal(await chart.getAttribute('data-fine'), null);
      assert.ok(await chart.locator('svg .mk[fill^="url("]').count() > 0);
      assert.equal(await h.page.locator('.lg-fine:visible').count(), 0);
      assert.ok(await h.page.locator('.lg-kind:visible').count() > 0);
    } finally { await h.close(); }
  });

  test('the weekday average is over the days tracked, not all of them since the first game', async () => {
    const s = await S.ok('/stats?range=all');
    const days = s.weekday_counts.reduce((a, n) => a + n, 0);
    assert.ok(days >= 28 && days <= 30, `${days} days`);
    const h = await open('/stats?range=all');
    try {
      const rows = await h.page.locator('#st-wdrows > div').evaluateAll((els) => els.map((e) => e.lastElementChild.textContent));
      assert.equal(rows.length, 7);
      for (const t of rows) assert.match(t, /^(2h|1h \d+m)$/, rows.join(', '));
    } finally { await h.close(); }
  });

  test('more than four years are a list to pick from, and picking one shows it', async () => {
    const h = await open('/stats?range=all');
    try {
      const pick = h.page.locator('select#hm-year');
      assert.ok(await pick.locator('option').count() > 20);
      await pick.selectOption(String(Y - 3));
      await h.page.locator(`#hm svg[aria-label^="${Y - 3}: "]`).waitFor();
      await h.page.locator('#st-year').selectOption(`year:${Y - 5}`);
      await h.page.locator(`#hm svg[aria-label^="${Y - 5}: "]`).waitFor();
      assert.equal(await pick.inputValue(), String(Y - 5));
    } finally { await h.close(); }
  });

  test('Insights, all time: lanes and genres by year, reigns a block a year, titles inside their column', async () => {
    const h = await open('/insights?range=all');
    try {
      const what = await section(h.page, 'what');
      const text = await what.locator('.chart.lanes .axis').innerText().catch(() => what.locator('.chart.lanes .axis').textContent());
      assert.match(text, /\d{4}/);
      assert.doesNotMatch(text, /Jan|Mar|Jun/);
      const lanes = await what.locator('.chart.lanes').evaluate((el) => {
        const track = el.querySelector(':scope > svg > rect').getBBox().x;
        return [...el.querySelectorAll('.lane-t')].map((t) => track - t.getBBox().width);
      });
      assert.ok(lanes.every((room) => room >= 0), `titles end before the lanes: ${lanes}`);
      const strip = what.locator('.chart.erastrip');
      assert.equal(await strip.getAttribute('data-fine'), '');
      const blocks = await strip.locator('.hit').evaluateAll((els) => els.map((e) => [e.getBBox().width, e.dataset.tip, e.getBBox().x]));
      const end = await strip.locator('.era-track').evaluate(e => e.getBBox().width);
      let right = 0;
      for (const [width, tip, left] of blocks) {
        assert.ok(left >= right - 0.01, `${tip} overlaps the previous block by ${right - left}`);
        right = left + width;
        assert.ok(right <= end + 0.01, `${tip} extends past the strip`);
      }
      assert.ok(blocks.length > 20 && blocks.every(([w]) => w >= 5), JSON.stringify(blocks.slice(0, 4)));
      assert.match(blocks[0][1], new RegExp(`^${Y - 26} · WIDE MEMORY HARBOR ${Y - 26} led \\d months? · `));
      assert.match(await what.locator('.era-legend').innerText(), /Each block is a year/);
      const genres = await section(h.page, 'genres');
      assert.match(await genres.innerText(), /top 5 · by year/);
    } finally { await h.close(); }
  });

  test('a December start and a January finish keep their own space on small screens', async () => {
    const h = await open('/stats');
    try {
      const widths = await h.page.evaluate(async () => {
        await import('/insights.js');
        const { chart, mountCharts } = await import('/charts.js');
        const eras = Array.from({ length: 31 }, (_, i) => ({
          title: 'Game ' + i, game_id: i + 1, kind: 'game', minutes: 600,
          from: (1995 + i) + (i ? '-01' : '-12'), to: (1995 + i) + (i === 30 ? '-01' : '-12'),
          months: i === 0 || i === 30 ? 1 : 12,
        }));
        const host = document.createElement('div');
        host.style.width = '300px';
        document.body.append(host);
        try {
          host.innerHTML = chart('erastrip', { eras, from: eras[0].from, to: eras.at(-1).to });
          mountCharts(host);
          return [...host.querySelectorAll('.erastrip .hit')].map(el => {
            const box = el.getBBox();
            return [box.x, box.width];
          });
        } finally { host.remove(); }
      });
      assert.equal(widths.length, 31);
      let end = 0;
      for (const [start, width] of widths) {
        assert.ok(start >= end - 0.01 && width >= 5);
        end = start + width;
      }
      assert.ok(end <= 300.01);
    } finally { await h.close(); }
  });

  test('rows of bars are as long as each other, and wide on a phone', async () => {
    for (const [viewport, least] of [[PHONE, 280], [DESKTOP, 60]]) {
      const h = await open('/insights?range=all', viewport);
      try {
        const lib = await section(h.page, 'library');
        const widths = await lib.locator('.mrows').evaluateAll((els) => els.map((g) => [...g.querySelectorAll('.mbar')].map((b) => Math.round(b.getBoundingClientRect().width))));
        assert.ok(widths.length >= 2);
        for (const w of widths) { assert.ok(Math.max(...w) - Math.min(...w) <= 1, w.join(',')); assert.ok(w[0] >= least, `${w[0]}`); }
      } finally { await h.close(); }
    }
  });

  test('chart helpers: one marathon day does not wash out the year; long titles are cut to their room', async () => {
    const h = await open('/stats');
    try {
      const r = await h.page.evaluate(async (hour) => {
        const { heatTop, fitTitle } = await import('/charts.js');
        const days = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`d${i}`, 90]));
        return { hour, even: heatTop(days), marathon: heatTop({ ...days, big: 1200 }), none: heatTop({}), short: fitTitle('Ico', 90), long: fitTitle('MMMMMMMMMMMMMMMM', 90) };
      }, HOUR);
      assert.ok(r.marathon < 300, `${r.marathon}`);
      assert.ok(r.even > 0 && r.none > 0);
      assert.equal(r.short, 'Ico');
      assert.match(r.long, /^M{3,7}…$/);
    } finally { await h.close(); }
  });

  test('yearReigns: the game that led the most months of a year, and a year without play', async () => {
    const h = await open('/stats');
    try {
      const got = await h.page.evaluate(async () => {
        const { yearReigns } = await import('/insights.js');
        const e = (kind, id, from, to, months, minutes) => ({ kind, game_id: id, title: `G${id}`, from, to, months, minutes, estimated_minutes: 0 });
        return yearReigns([e('game', 1, '2001-03', '2001-06', 4, 400), e('game', 2, '2001-07', '2001-12', 6, 60), e('break', null, '2002-01', '2002-12', 12, 0), e('variety', null, '2003-01', '2003-10', 10, 50), e('game', 1, '2003-11', '2004-02', 4, 400)])
          .map((x) => [x.kind, x.game_id, x.from, x.to, x.led, Math.round(x.minutes)]);
      });
      assert.deepEqual(got, [['game', 2, '2001-03', '2001-12', 6, 60], ['break', null, '2002-01', '2002-12', 12, 0], ['game', 1, '2003-01', '2004-02', 4, 400]]);
    } finally { await h.close(); }
  });

  test('a game page on a small phone: the curve says when it was played, By month shows only what it draws', async () => {
    const add = (title, history) => S.ok('/games', { method: 'POST', body: { title, played_on: 'PC', history } });
    const once = await add('One Month Only', { minutes: 25, first_played_at: `${Y - 3}-05-03`, last_played_at: `${Y - 3}-05-20` });
    const h = await open(`/game/${once.id}`, { width: 320, height: 700 });
    try {
      const texts = () => h.page.locator('#g-curve svg text').allTextContents();
      assert.ok((await texts()).some((t) => t.includes(String(Y - 3)) || t.includes(`’${String(Y - 3).slice(2)}`)), 'a year on the curve');
      const cut = await h.page.locator('#g-curve svg').evaluate((svg) => {
        const b = svg.getBoundingClientRect();
        return [...svg.querySelectorAll('text')].filter((t) => { const r = t.getBoundingClientRect(); return r.left < b.left - 0.6 || r.right > b.right + 0.6; }).map((t) => t.textContent);
      });
      assert.deepEqual(cut, []);
    } finally { await h.close(); }
    const now = S.app.db.prepare("SELECT id FROM games WHERE title = 'Played Lately'").get();
    const p = await open(`/game/${now.id}`);
    try {
      const sessions = p.page.locator('#g-curve ~ .legend span', { hasText: 'Sessions' });
      assert.ok(await sessions.isVisible());
      await p.page.click('[data-cm="month"]');
      assert.equal(await sessions.isVisible(), false, 'no strip of sessions under the bars, none in the legend');
    } finally { await p.close(); }
  });

  test('chart helpers: the years go before the length of a pause under a row of months', async () => {
    const h = await open('/stats');
    try {
      const texts = await h.page.evaluate(async () => {
        const { barChart, mountCharts } = await import('/charts.js');
        const box = document.createElement('div');
        box.style.width = '320px';
        document.body.append(box);
        const data = [];
        for (let i = 0; i < 18; i++) data.push(i % 2 ? { pause: true, label: '10 mo', value: 0, stack: [] } : { label: String(2001 + i), value: 60 });
        box.innerHTML = barChart(data, { labelEvery: 1 });
        mountCharts(box);
        const t = [...box.querySelectorAll('svg text')].map((x) => x.textContent);
        box.remove();
        return t;
      });
      assert.ok(texts.filter((t) => /^20\d\d$/.test(t)).length >= 5, texts.join(' '));
      assert.equal(texts.filter((t) => t === '10 mo').length, 0, texts.join(' '));
    } finally { await h.close(); }
  });

  test('Nintendo 64 is not the green of Xbox, on dark or light', async () => {
    for (const scheme of ['dark', 'light']) {
      const h = await open('/stats', DESKTOP, scheme);
      try {
        const [n64, xbox] = await h.page.evaluate(async () => {
          const { plat } = await import('/app.js');
          return ['n64', 'xbox'].map((p) => { const i = document.createElement('i'); i.style.color = plat(p).color; document.body.append(i); return getComputedStyle(i).color.match(/\d+/g).map(Number); });
        });
        assert.ok(n64[0] > n64[1], `n64 is a warm color: ${n64}`); assert.ok(xbox[1] > xbox[0], `xbox is green: ${xbox}`);
      } finally { await h.close(); }
    }
  });
});
