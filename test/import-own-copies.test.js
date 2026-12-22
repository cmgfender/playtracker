// A library's own export, brought back into the same library, adds nothing: every hand-logged copy is
// found again, also when several games kept apart have titles that read the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
async function library(t) {
  const inst = createApp({ dbFile: ':memory:', password: '', log: quiet, scheduler: false });
  await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
  t.after(() => inst.close());
  const origin = `http://127.0.0.1:${inst.server.address().port}/api/v1`;
  const api = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const raw = typeof body === 'string';
    const res = await fetch(origin + path, { method, headers: body === undefined ? {} : { 'content-type': raw ? 'text/csv' : 'application/json' }, body: raw ? body : body && JSON.stringify(body) });
    const text = await res.text();
    assert.ok(res.ok, `${method} ${path}: ${res.status} ${text.slice(0, 300)}`);
    return raw || path.includes('format=csv') ? text : JSON.parse(text);
  };
  const copies = () => inst.app.db.prepare(`SELECT g.id game, e.title, json_extract(e.meta, '$.played_on') played_on, e.playtime_min minutes
    FROM entries e JOIN games g ON g.id = e.game_id ORDER BY e.id`).all().map((x) => ({ ...x }));
  return { api, copies };
}
const at = (day) => new Date(2025, 2, day, 18).getTime();

/** Games whose titles read the same, each with play of its own. */
const LIBRARIES = {
  'a copy with its console in the title, added first': async ({ api }) => {
    await api('/games', { title: 'Celeste (PC)', played_on: 'PC', merge: false });
    const g = await api('/games', { title: 'Celeste', merge: false });
    await api('/sessions', { game_id: g.id, minutes: 71, started_at: at(3) });
  },
  'two games of one name': async ({ api }) => {
    for (const [i, minutes] of [40, 90].entries()) {
      const g = await api('/games', { title: 'Doom', merge: false });
      await api('/sessions', { game_id: g.id, minutes, started_at: at(3 + i) });
    }
  },
  'three of one name, one of them with a console': async ({ api }) => {
    for (const [i, x] of [{ minutes: 40 }, { minutes: 55, played_on: 'Nintendo 64' }, { minutes: 90 }].entries()) {
      const g = await api('/games', { title: 'Doom', merge: false, ...(x.played_on ? { played_on: x.played_on } : {}) });
      await api('/sessions', { game_id: g.id, minutes: x.minutes, started_at: at(3 + i) });
    }
  },
};

for (const [name, build] of Object.entries(LIBRARIES)) {
  for (const format of ['json', 'csv']) {
    test(`own ${format} export back into the same library: ${name}`, async (t) => {
      const lib = await library(t);
      await build(lib);
      const before = lib.copies();
      const file = await lib.api(`/export?format=${format}`);
      for (const time of ['once', 'twice']) {
        await lib.api('/import', file);
        assert.deepEqual(lib.copies(), before, time);
      }
    });

    test(`own ${format} export into an empty library, then again: ${name}`, async (t) => {
      const from = await library(t); await build(from);
      const to = await library(t);
      const file = await from.api(`/export?format=${format}`);
      const hours = (l) => l.copies().map((x) => `${x.title} ${x.minutes}`).sort();
      for (const time of ['once', 'twice']) {
        await to.api('/import', file);
        assert.deepEqual(hours(to), hours(from), time);
      }
    });
  }
}

/** A game renamed, or merged into another, keeps its copies' own titles. The export names them by the game. */
const EDITED = {
  'an imported game, renamed': async ({ api }) => {
    await api('/import', 'title,platform,hours\nHades,SNES,3\n');
    const [g] = (await api('/games')).items;
    await api(`/games/${g.id}`, { title: 'God of War' }, 'PATCH');
  },
  'a hand-logged game, renamed': async ({ api }) => {
    const g = await api('/games', { title: 'Celest' });
    await api('/sessions', { game_id: g.id, minutes: 71, started_at: at(3) });
    await api(`/games/${g.id}`, { title: 'Celeste' }, 'PATCH');
  },
  'a hand-logged game with a console, renamed': async ({ api }) => {
    const g = await api('/games', { title: 'Celest', played_on: 'Nintendo 64' });
    await api('/sessions', { game_id: g.id, minutes: 71, started_at: at(3) });
    await api(`/games/${g.id}`, { title: 'Celeste' }, 'PATCH');
  },
  'three imported games merged, on one console': async ({ api }) => {
    await api('/import', 'title,platform,hours\nHades,SNES,3\nJourney,SNES,5\nGod of War,SNES,9\n');
    const id = Object.fromEntries((await api('/games')).items.map((g) => [g.title, g.id]));
    await api(`/games/${id['God of War']}/merge`, { source_ids: [id.Hades, id.Journey] });
  },
  'hand-logged games merged': async ({ api }) => {
    const ids = [];
    for (const [title, minutes] of [['Celest', 71], ['Celeste', 25]]) {
      const g = await api('/games', { title }); ids.push(g.id);
      await api('/sessions', { game_id: g.id, minutes, started_at: at(3 + ids.length) });
    }
    await api(`/games/${ids[1]}/merge`, { source_ids: [ids[0]] });
  },
};
for (const [name, build] of Object.entries(EDITED)) {
  for (const format of ['json', 'csv']) {
    test(`own ${format} export after an edit adds nothing: ${name}`, async (t) => {
      const lib = await library(t);
      await build(lib);
      const before = lib.copies();
      const file = await lib.api(`/export?format=${format}`);
      for (const time of ['once', 'twice']) {
        await lib.api('/import', file);
        assert.deepEqual(lib.copies(), before, time);
      }
    });
    test(`an older ${format} export after more play adds nothing: ${name}`, async (t) => {
      const lib = await library(t);
      await build(lib);
      const file = await lib.api(`/export?format=${format}`);
      const g = (await lib.api('/games')).items.find((x) => x.minutes);
      await lib.api('/sessions', { game_id: g.id, minutes: 30, started_at: at(20) });
      const before = lib.copies();
      await lib.api('/import', file);
      assert.deepEqual(lib.copies(), before);
    });
  }
}
