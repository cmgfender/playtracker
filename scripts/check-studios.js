// Checks the well-known studios (src/data/studios.js) the way the tests do: npm run check:studios
//   - names and credits belong to one studio each; colours, a place, a year and a few plain words given
//   - every line has a name, a note and its games in release order; no game twice in one studio
//   - a game a series file holds has that file's title and year, so both pages mean the same game
import { pathToFileURL } from 'node:url';
import { STUDIOS } from '../src/data/studios.js';
import { FRANCHISES } from '../src/data/franchises.js';
import { creditKey } from '../src/services/studios.js';
import { normalizeTitle } from '../src/services/titles.js';

const yearless = (t) => t.replace(/\s*\((?:19|20)\d{2}\)$/, '');
const PLAYS = ['free', 'mmo', 'online'];

/** What is wrong with the list, one line each. */
export function studioProblems(studios = STUDIOS, franchises = FRANCHISES, thisYear = new Date().getFullYear()) {
  const out = [];
  const owner = new Map(); const inSeries = new Map(); const exact = new Set();
  for (const f of franchises) for (const [year, title, , o = {}] of f.entries) {
    exact.add(`${year}|${title}`);
    for (const k of new Set([title, yearless(title), ...(o.aka || [])].map(normalizeTitle))) { if (!inSeries.has(k)) inSeries.set(k, []); inSeries.get(k).push([year, title]); }
  }
  for (const s of studios) {
    const say = (msg) => out.push(`${s.name}: ${msg}`);
    for (const k of new Set([s.name, ...(s.credits || [])].map(creditKey))) {
      if (owner.has(k)) say(`"${k}" is ${owner.get(k)} too`);
      owner.set(k, s.name);
    }
    if (!(s.look?.length === 2 && s.look.every((c) => /^#[0-9a-f]{6}$/.test(c)))) say('look: two #rrggbb colours');
    if (s.home === undefined) say('home: a city, or null for a studio with no single one');
    if (!Number.isInteger(s.since) || s.since < 1970 || s.since > thisYear) say(`since ${s.since}`);
    if (!s.about || !/[.!?]$/.test(s.about) || s.about.length > 320) say('about: a sentence or two ending in a full stop, at most 320 characters');
    const seen = new Set(); const names = new Set();
    for (const [name, note, games] of s.lines) {
      if (!name || !note || !games?.length) { say(`line ${name}: [name, note, [[year, title]]]`); continue; }
      if (names.has(name)) say(`line ${name} twice`);
      names.add(name);
      games.forEach(([year, title, play], i) => {
        if (!Number.isInteger(year) || year < 1970 || year > thisYear) say(`${title}: year ${year}`);
        if (i && year < games[i - 1][0]) say(`${title} (${year}) is listed after ${games[i - 1][1]} (${games[i - 1][0]})`);
        if (seen.has(title)) say(`${title} twice`);
        seen.add(title);
        if (play != null && !PLAYS.includes(play)) say(`${title}: play ${play}`);
        if (exact.has(`${year}|${title}`)) return;
        const near = (inSeries.get(normalizeTitle(yearless(title))) || []).filter(([y]) => Math.abs(y - year) <= 3);
        if (near.length) say(`${title} (${year}) is ${near.map(([y, t]) => `${t} (${y})`).join(' or ')} in the series files`);
      });
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = studioProblems();
  if (problems.length) { console.log(problems.map((p) => `✗ ${p}`).join('\n')); process.exit(1); }
  console.log(`${STUDIOS.length} studios, ${STUDIOS.reduce((a, s) => a + s.lines.reduce((n, l) => n + l[2].length, 0), 0)} games: no problems`);
}
