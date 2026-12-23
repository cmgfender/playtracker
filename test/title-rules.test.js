// normalizeTitle's output is part of what a library stores (games.norm_title, imported copies'
// ext_id). When it changes, TITLE_RULES must change too, so libraries are keyed again on open
// (db.js titleRules). This test notices a change of output that came without one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeTitle, TITLE_RULES } from '../src/services/titles.js';
import { openDb, titleRules } from '../src/db.js';

const FIXTURE = new URL('./fixtures/title-rules.json', import.meta.url);
// titles that exercise each rule (editions, platform tags, numerals, marks, scripts, punctuation)
const PROBES = [
  'The Witcher 3: Wild Hunt – Game of the Year Edition', 'DOOM Eternal (PC)', 'Halo: The Master Chief Collection', 'Final Fantasy VII Remake Intergrade',
  'Mega Man X', 'Rocky IV', 'Grand Theft Auto V (PS5)', 'Assassin’s Creed® Valhalla', 'Pokémon Gold', 'Ultimate Chicken Horse',
  'Mass Effect Legendary Edition', 'Age of Empires II: Definitive Edition', 'Diablo IV - Deluxe Edition', 'Forza Horizon 5 Premium Edition',
  'NieR:Automata™', 'ゼルダの伝説', 'Сталкер 2', 'Hades II', 'Final Fantasy XIV Online', 'Red Dead Redemption 2 for Windows 10',
  'Spider-Man: Miles Morales PS4 & PS5', 'Crash Bandicoot N. Sane Trilogy', "Baldur's Gate 3", 'S.T.A.L.K.E.R. 2: Heart of Chornobyl', '  spaced   out  ',
];

async function corpus() {
  const dir = new URL('../src/data/franchises/', import.meta.url);
  const out = new Set(PROBES);
  // (the titles in them: not the guide's sentences, the map's words, the colours, nor how a game is played)
  const walk = (v) => { if (typeof v === 'string') out.add(v); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['guide', 'play', 'map', 'look'].includes(k)) walk(x); };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) walk((await import(new URL(f, dir).href)).default);
  return [...out].sort();
}

test('normalizeTitle gives the same keys as when TITLE_RULES was last set (else bump it, and update the fixture)', async () => {
  const titles = await corpus();
  const hash = crypto.createHash('sha256').update(titles.map((t) => `${t}\u0000${normalizeTitle(t)}`).join('\n')).digest('hex');
  if (process.env.UPDATE_TITLE_RULES) fs.writeFileSync(FIXTURE, `${JSON.stringify({ rules: TITLE_RULES, titles: titles.length, hash }, null, 2)}\n`);
  const want = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  if (want.rules === TITLE_RULES) {
    assert.equal(hash, want.hash, 'normalizeTitle now keys some titles differently: bump TITLE_RULES in src/services/titles.js, then run this test with UPDATE_TITLE_RULES=1');
  } else {
    assert.ok(TITLE_RULES > want.rules, 'TITLE_RULES only goes up');
    assert.fail('TITLE_RULES changed: run this test with UPDATE_TITLE_RULES=1 to record the new keys');
  }
});

test('a library keyed under other rules is keyed again on open, once', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-tr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'v.db');
  let db = openDb(file);
  db.prepare("INSERT INTO games(title, norm_title, created_at, updated_at) VALUES ('Halo 3', 'stale key', 0, 0)").run();
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'title_rules'").run();
  db.close();
  db = openDb(file);
  assert.equal(db.prepare("SELECT norm_title FROM games WHERE title = 'Halo 3'").get().norm_title, normalizeTitle('Halo 3'));
  assert.equal(Number(db.prepare("SELECT value FROM settings WHERE key = 'title_rules'").get().value), TITLE_RULES);
  assert.equal(titleRules(db), false, 'nothing to do the second time');
  db.close();
});

test('close names: a slip, a missing space or initials find the game; other games do not', async () => {
  const { closeTitles } = await import('../src/services/titles.js');
  const lib = ['Elden Ring', 'God of War', 'Hades', 'Hades II', 'Stardew Valley', 'The Witcher 3: Wild Hunt', 'Portal 2', 'Ring Fit Adventure', 'Halo 3', 'Pokémon Red'].map((title, i) => ({ id: i + 1, title }));
  const names = (q) => closeTitles(q, lib).map((id) => lib[id - 1].title);
  assert.equal(names('elden rign')[0], 'Elden Ring');
  assert.equal(names('eldenring')[0], 'Elden Ring');
  assert.equal(names('gow')[0], 'God of War');
  assert.equal(names('stardew vally')[0], 'Stardew Valley');
  assert.equal(names('witcher wild hunnt')[0], 'The Witcher 3: Wild Hunt');
  assert.equal(names('hadse')[0], 'Hades');
  assert.deepEqual(names('ha'), [], 'too short to guess from');
  assert.deepEqual(names('celeste'), []);
  assert.ok(!names('halo 4').includes('Halo 3'), 'another number is another game');
});
