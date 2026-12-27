// Only the first game for either side needs to be retained. Check before
// inserting so "Sun and Moon" cannot be its own pair, in either order.
import { pairs } from './secret-cards.js';

const opposites = [...pairs, ['colour', '', '', 'Red', 'Blue'], ['punctuation', '', '', '?', '!']];
const partners = new Map();
for (const [key,,, left, right] of opposites) {
  const a = left.toLowerCase(), b = right.toLowerCase();
  partners.set(a, [key, b, left, right]);
  partners.set(b, [key, a, left, right]);
}

export function titlePatterns(group, title, id, earn, close) {
  const { day, initials, tokens, titles, subtitles, sequels, numbers, vowels } = group;
  const initial = title.trim().match(/^\p{L}/u)?.[0].toUpperCase();
  if (initial) {
    if (!initials.has(initial)) initials.set(initial, []);
    const same = initials.get(initial);
    same.push(id);
    if (same.length === 2) close('echo', day);
    if (same.length === 3) earn('echo', day, same.slice(), `Three games starting with ${initial} in a single day.`);
    if (same.length === 1) {
      const ids = letters => [...letters].map(x => initials.get(x)?.[0]);
      if (initials.has('A') && initials.has('Z')) earn('alphabet', day, ids('AZ'), 'You played both ends of the alphabet on one day.');
      if (ids('ABC').every(x => x != null)) earn('abc', day, ids('ABC'), 'Your games lined up in A, B, C order.');
      if (/^[AEIOU]$/.test(initial)) {
        vowels.push(id);
        if (vowels.length === 3) earn('vowels', day, vowels.slice(), 'Three games started with three different vowels.');
      }
    }
  }
  const text = title.trim().toLowerCase().normalize('NFC').replace(/\s+/gu, ' ');
  const words = text.match(/[\p{L}\p{M}\p{N}]+|[!?]/gu) || [];
  const letters = [...text.replace(/[^\p{L}\p{M}\p{N}]/gu, '')];
  if ((text.match(/\p{L}/gu) || []).length >= 3 && letters.every((c,i) => c === letters.at(-1-i))) {
    earn('palindrome', day, [id], 'This title reads the same forwards and backwards.');
  }
  if ([...'aeiou'].every(v => text.includes(v))) earn('initials', day, [id], 'All five vowels fit in this title.');
  if (words.some((w,i) => /\p{L}/u.test(w) && words[i-1] === w)) earn('repeat', day, [id], 'A word appears twice in a row in this title.');
  for (const w of words) {
    const pair = partners.get(w);
    if (!pair) continue;
    const [key, other, left, right] = pair;
    const match = tokens.get(other);
    if (match != null && match !== id) earn(key, day, [match, id], `You paired “${left}” with “${right}” in two different games.`);
    if (!tokens.has(w)) tokens.set(w, id);
  }
  const numeric = text.match(/(?:^|\s)(\d+)$/);
  if (numeric && Number.isSafeInteger(Number(numeric[1]))) {
    const n = Number(numeric[1]);
    const other = numbers.get(n - 1) ?? numbers.get(n + 1);
    if (other != null) earn('count', day, [other, id], 'Your two titles ended in consecutive numbers.');
    numbers.set(n, id);
  }
  const matchBase = (key, base, index, note) => {
    if (index.has(text)) earn(key, day, [id, index.get(text)], note);
    if (base) {
      if (titles.has(base)) earn(key, day, [titles.get(base), id], note);
      index.set(base, id);
    }
  };
  matchBase('sequel', text.match(/^(.+) (?:2|ii)$/)?.[1], sequels, 'You played a title and its numbered second chapter.');
  matchBase('subtitle', text.match(/^([^:]+?)\s*:\s*.+$/)?.[1], subtitles, 'You played a title and its subtitled companion.');
  titles.set(text, id);
}
