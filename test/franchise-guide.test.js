// A series that knows itself: the curated guide of the big series (how it works, where to start, the
// lines inside it), when its main games come out, and where you stand - skipped on the way, out since
// your latest - on the series page and the game page.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { FRANCHISES } from '../src/data/franchises.js';
import { paceOf } from '../src/services/franchises/timeline.js';
import { clock, local, startApp, guardNetwork, restoreNetwork, addGame, logSession } from './suite/helpers/sessions-stats-harness.js';

const NOW = local(2026, 3, 18, 15);

describe('the curated guides', () => {
  test('npm run check:franchises passes (guides, lines and play tags included)', () => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/check-franchises.js'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test('the biggest series have a guide; every line names entries in release order; play tags are known', () => {
    const by = new Map(FRANCHISES.map((f) => [f.id, f]));
    for (const id of ['call-of-duty', 'final-fantasy', 'zelda', 'super-mario', 'pokemon', 'halo', 'resident-evil', 'grand-theft-auto', 'assassins-creed', 'metal-gear', 'kingdom-hearts', 'dragon-quest']) {
      assert.ok(by.get(id)?.guide?.about, `${id} has a guide`);
    }
    assert.ok(FRANCHISES.filter((f) => f.guide).length >= 50, 'about fifty series know themselves');
    for (const f of FRANCHISES.filter((x) => x.guide)) {
      const titles = f.entries.map((e) => e[1]);
      for (const [name, note, ts] of f.guide.lines || []) {
        assert.ok(name && note && ts.length >= 2, `${f.id} ${name}`);
        const idx = ts.map((t) => titles.indexOf(t));
        assert.ok(idx.every((x) => x >= 0), `${f.id} ${name}: every title is an entry`);
        assert.deepEqual(idx, [...idx].sort((a, b) => a - b), `${f.id} ${name}: release order`);
      }
    }
    for (const f of FRANCHISES) for (const [, t, , o = {}] of f.entries) if (o.play) assert.ok(['free', 'mmo', 'online'].includes(o.play), `${f.id} ${t}`);
    const play = (id, t) => by.get(id).entries.find((e) => e[1] === t)[3]?.play;
    assert.equal(play('call-of-duty', 'Call of Duty: Warzone'), 'free');
    assert.equal(play('final-fantasy', 'Final Fantasy XIV'), 'mmo');
  });

  test('pace: every year since a year, about every few years, quiet for long', () => {
    const cod = FRANCHISES.find((f) => f.id === 'call-of-duty').entries.filter((e) => (e[2] || 'main') === 'main').map((e) => e[0]);
    assert.equal(paceOf(cod, 2026).yearly_since, 2005);
    assert.equal(paceOf([1998, 2004, 2007], 2026).dormant, true);
    const p = paceOf([2001, 2004, 2007, 2010], 2011);
    assert.deepEqual([p.yearly_since, p.every, p.dormant], [undefined, 3, undefined]);
    assert.equal(paceOf([2001, 2004], 2026), null, 'two games are no pace');
    // a gap breaks the run: yearly only from the year after it
    assert.equal(paceOf([2000, 2002, 2003, 2004, 2005, 2006], 2006).yearly_since, 2002);
    assert.equal(paceOf([2000, 2003, 2004, 2005, 2006], 2006).yearly_since, undefined, 'four in a row is not yearly');
  });
});

describe('a series guide in a library', () => {
  let h; const id = {};
  before(async () => {
    guardNetwork();
    clock.install(NOW);
    h = await startApp();
    const meta = h.db.prepare("INSERT INTO game_meta(game_id, igdb_id, matched_by, name, release_date, fetched_at) VALUES (?, ?, 'title', ?, ?, 0)");
    let n = 1;
    const add = async (title, year) => { const g = await addGame(h, title); meta.run(g, n++, title, Date.UTC(year, 5, 1)); return g; };
    id.cod4 = await add('Call of Duty 4: Modern Warfare', 2007);
    id.bo = await add('Call of Duty: Black Ops', 2010);
    id.bo3 = await add('Call of Duty: Black Ops III', 2015);
    id.wz = await add('Call of Duty: Warzone', 2020);
    id.mwr = await add('Call of Duty: Modern Warfare Remastered', 2016);
    id.botw = await add('The Legend of Zelda: Breath of the Wild', 2017);
    id.xiv = await add('Final Fantasy XIV Online', 2010);
    for (const [g, d] of [[id.cod4, 2], [id.bo, 3], [id.bo3, 4], [id.wz, 5], [id.botw, 6], [id.xiv, 7], [id.mwr, 8]]) await logSession(h, g, local(2026, 1, d, 20), 90);
  });
  after(async () => { await h?.close(); clock.uninstall(); restoreNetwork(); });

  test('Call of Duty: how it works, its pace, its lines with your progress, what you skipped and what came out since', async () => {
    const f = await h.get('/franchises/call-of-duty');
    const g = f.guide;
    assert.match(g.about, /every year since 2005/);
    assert.ok(g.start);
    assert.equal(g.pace.yearly_since, 2005);
    assert.equal(g.pace.latest.title, 'Call of Duty: Modern Warfare 4');
    const line = (n) => g.lines.find((l) => l.name === n);
    assert.deepEqual([line('Black Ops').played, line('Black Ops').total], [2, 7]);
    assert.deepEqual([line('Modern Warfare').played, line('Free to play').played], [1, 1]);
    // the line's games are the timeline's items, by key
    assert.deepEqual(line('Black Ops').keys.map((k) => f.items.find((it) => it.key === k).title).slice(0, 3), ['Call of Duty: Black Ops', 'Call of Duty: Black Ops II', 'Call of Duty: Black Ops III']);
    assert.deepEqual([g.you.first.title, g.you.first.position, g.you.latest.title], ['Call of Duty 4: Modern Warfare', 4, 'Call of Duty: Black Ops III']);
    assert.deepEqual(g.you.skipped.map((x) => x.title), ['Call of Duty: World at War', 'Call of Duty: Modern Warfare 2', 'Call of Duty: Modern Warfare 3', 'Call of Duty: Black Ops II', 'Call of Duty: Ghosts', 'Call of Duty: Advanced Warfare']);
    assert.equal(g.you.since[0].title, 'Call of Duty: Infinite Warfare');
    assert.equal(g.you.caught_up, false);
    // how its games are played
    assert.equal(f.items.find((it) => it.title === 'Call of Duty: Warzone').play, 'free');
    assert.ok(g.plays.some((p) => p.title === 'Call of Duty: Warzone' && p.play === 'free'));
  });

  test('the game page: the line a game is in and its place in it; a remaster stands in its original\'s line', async () => {
    const bo3 = (await h.get(`/games/${id.bo3}`)).franchise;
    assert.deepEqual(bo3.lines.map((l) => [l.name, l.position, l.of, l.played]), [['Black Ops', 3, 7, 2]]);
    const wz = (await h.get(`/games/${id.wz}`)).franchise;
    assert.equal(wz.play, 'free');
    assert.deepEqual(wz.lines.map((l) => [l.name, l.position]), [['Free to play', 2]]);
    const mwr = (await h.get(`/games/${id.mwr}`)).franchise;
    assert.deepEqual(mwr.lines.map((l) => [l.name, l.position]), [['Modern Warfare', 1]]);
    const xiv = (await h.get(`/games/${id.xiv}`)).franchise;
    assert.equal(xiv.play, 'mmo');
  });

  test('one game played: no skipped, the newer ones out since; a series with no guide still knows its pace', async () => {
    const z = (await h.get('/franchises/zelda')).guide;
    assert.deepEqual([z.you.played, z.you.skipped.length, z.you.caught_up], [1, 0, false]);
    assert.deepEqual(z.you.since.map((x) => x.title), ['The Legend of Zelda: Tears of the Kingdom', 'The Legend of Zelda: Echoes of Wisdom']);
    assert.ok(z.lines.find((l) => l.name === 'Open air').played === 1);
    // a curated series without a written guide, nothing of it owned: its pace, nobody's progress
    const other = FRANCHISES.find((f) => !f.guide && f.entries.filter((e) => (e[2] || 'main') === 'main').length >= 3);
    const o = (await h.get(`/franchises/${other.id}`)).guide;
    assert.equal(o.about, null);
    assert.ok(o.pace.count >= 3);
    assert.equal(o.you, null);
    assert.deepEqual(o.lines, []);
  });
});
