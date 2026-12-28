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

const COLOURS = new Set(['red','orange','yellow','green','blue','purple','pink','black','white']);
const ARTICLES = new Set(['the','a','an']);
const ROMAN = /^(?=[ivx])x{0,3}(?:ix|iv|v?i{0,3})$/;

// What one title says on its own. Nothing here depends on the day, so it is
// enough to look the first time a game is played.
export function titleFacts(title, id, day, earn) {
  const text = title.trim().toLowerCase().normalize('NFC');
  const words = text.split(/\s+/u).filter(w => /[\p{L}\p{N}]/u.test(w));
  const letters = text.replace(/[^\p{L}\p{N}]/gu, '');
  if (words.length >= 8) earn('breath', day, [id], `This title is ${words.length} words long.`);
  if (letters && [...letters].length <= 3) earn('brief', day, [id], 'Three letters or fewer were enough for this title.');
  const last = words.at(-1)?.replace(/[^\p{L}\p{N}]/gu, '') || '';
  if (words.length > 1 && last !== 'i' && ROMAN.test(last)) earn('roman', day, [id], `This title ends in the Roman numeral ${last.toUpperCase()}.`);
  const year = text.match(/[\p{L}\p{N}]+/gu)?.find(w => /^(?:19|20)\d\d$/.test(w));
  if (year) earn('vintage', day, [id], `The year ${year} is part of this title.`);
  const starts = words.map(w => w.match(/[\p{L}\p{N}]/u)[0]).filter(c => /\p{L}/u.test(c));
  if (starts.length > 1 && starts.every(c => c === starts[0])) earn('twister', day, [id], `Every word in this title starts with ${starts[0].toUpperCase()}.`);
  // Accents do not hide a vowel, and another script is not a title without any.
  const plain = letters.normalize('NFD').replace(/[\p{M}\p{N}]/gu, '');
  if (/^[b-df-hj-np-tv-z]{2,}$/.test(plain)) earn('missing', day, [id], 'This title does without A, E, I, O and U.');
}

const pairKeys = new Set(pairs.map(([key]) => key));

export function titlePatterns(group, title, id, earn, close) {
  const { day, initials, tokens, titles, subtitles, sequels, numbers, vowels, colours, openers, closers } = group;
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
    if (match != null && match !== id && pairKeys.has(key) && !group.matches.has(key)) {
      group.matches.set(key, [match, id]);
      if (group.matches.size === 2) close('matchmaker', day);
      if (group.matches.size === 3) earn('matchmaker', day, [...new Set([...group.matches.values()].flat())], 'You completed three title pairs in a single day.');
    }
    if (!tokens.has(w)) tokens.set(w, id);
  }
  if (words.some(w => COLOURS.has(w))) {
    colours.push(id);
    if (colours.length === 2) close('palette', day);
    if (colours.length === 3) earn('palette', day, colours.slice(), 'Three games with a colour in the title in a single day.');
  }
  const spoken = words.filter(w => /[\p{L}\p{N}]/u.test(w));
  if (spoken.length > 1) {
    const first = spoken[0], final = spoken.at(-1);
    const link = (from, to, word) => earn('dominoes', day, [from, to], `“${word[0].toUpperCase() + word.slice(1)}” ends one title and starts the other.`);
    if (closers.has(first)) link(closers.get(first), id, first);
    if (openers.has(final)) link(id, openers.get(final), final);
    if (/\p{L}/u.test(first) && !ARTICLES.has(first) && !openers.has(first)) openers.set(first, id);
    if (/\p{L}/u.test(final) && !ARTICLES.has(final) && !closers.has(final)) closers.set(final, id);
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
