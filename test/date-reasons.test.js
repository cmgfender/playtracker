// The notes under a copy on the game page: how its older hours were dated, in plain words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dateReason } from '../public/playtext.js';

test('a note the engine saved is put into plain words', () => {
  for (const [note, words] of [
    ['135 min placed in the last 14 days (platform\'s recent-play counter)', '2h 15m played in the 14 days before tracking began'],
    ['Window set manually', 'You set these dates'],
    ['12 achievement/trophy unlock times', 'Dated by 12 achievements'],
    ['1 launches reported', 'Started 1 time'],
    ['7 launches reported', 'Started 7 times'],
    ['An achievement unlocked long after the platform\'s last played date: one sitting then, the rest up to that date', 'An achievement came long after the platform’s last played date, so one session is placed there'],
    ['Clamped to release date', 'Not before the release date'],
    ['Played before the account creation date - not bounded by it', 'Played before the account was made'],
  ]) assert.equal(dateReason(note), words);
  assert.equal(dateReason('You confirmed this estimate'), 'You confirmed this estimate', 'a plain note stays');
});

test('every note the engine can write reads plainly', () => {
  const src = fs.readFileSync(new URL('../src/services/inference.js', import.meta.url), 'utf8');
  const notes = src.split('\n').filter((l) => l.includes('reasons.push(')).flatMap((l) => {
    // each quoted text in the call, a value in it read as a number (or as the word it can be)
    const call = l.slice(l.indexOf('reasons.push(') + 13);
    return [...call.matchAll(/`((?:[^`$]|\$\{[^}]*\})*)`|'((?:[^'\\]|\\.)*)'/g)].map((m) => (m[1] ?? m[2])
      .replace(/\$\{bound[^}]*\}/, 'release').replace(/\$\{[^}]*\}/g, '3').replace(/\\'/g, '\''));
  }).filter((n) => /^[A-Z\d]/.test(n));
  assert.ok(notes.length >= 16, `found ${notes.length} notes`);
  for (const n of notes) assert.doesNotMatch(dateReason(n), /clamped|bounded|window|counter|undated|manually|charting|reported|\/|\bmin\b| - /i, n);
});
