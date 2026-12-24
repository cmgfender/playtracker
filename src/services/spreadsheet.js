// A spreadsheet a person keeps, put into the words and dates importer.js reads. Every app Vestigo knows
// writes its own columns one way (launchers.js, yamtrack.js, gametrack.js); people write days as their
// country does, scores out of 100 or as stars, and "Finished" for beaten. What can't be read is named
// in the preview, never dropped in silence.
import { toTime } from '../util.js';
import { numberOf } from './importer.js';

const PLAY_DATES = ['last_played', 'last_played_at', 'first_played', 'first_played_at', 'date_added', 'added', 'date_acquired', 'acquired', 'purchased'];
const STATUS_DATES = ['started', 'started_on', 'beaten', 'beaten_on', 'completed', 'completed_on', 'dropped', 'dropped_on'];
const NUMERIC = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)(.*)$/;

const STATUS = new Map(Object.entries({
  unset: ['none', 'n/a', '-'],
  backlog: ['to play', 'want to play', 'plan to play', 'planned', 'planning', 'not started', 'unplayed', 'not played', 'never played', 'play later', 'up next', 'queue', 'queued'],
  playing: ['in progress', 'currently playing', 'now playing', 'current', 'started', 'ongoing'],
  paused: ['on hold', 'hold', 'on pause', 'on a break', 'shelved', 'stalled'],
  beaten: ['finished', 'beat', 'done', 'beat it', 'finished it', 'main story', 'story complete', 'story completed', 'credits rolled'],
  completed: ['complete', '100%', '100% completed', '100% complete', 'platinum', 'platinumed', 'mastered', 'perfected'],
  dropped: ['abandoned', 'gave up', 'quit', 'dnf', 'did not finish', 'retired', 'stopped'],
  wishlist: ['wish list', 'wishlisted', 'wanted', 'to buy'],
}).flatMap(([status, said]) => [status, ...said].map((x) => [x, status])));

const pad = (n) => String(n).padStart(2, '0');
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** A score out of 10: "8/10", "4.5/5", "85%", "★★★★½", or a plain number (out of 100 when the column is). */
function ratingOf(value, high, hundred) {
  const s = text(value);
  const of = /^([\d.,]+)\s*\/\s*(\d+)$/.exec(s);
  if (of) return Number(of[2]) > 0 && numberOf(of[1]) <= Number(of[2]) ? (numberOf(of[1]) / Number(of[2])) * 10 : null;
  if (/^[\d.,]+\s*%$/.test(s)) return numberOf(s.replace(/\s*%$/, '')) / 10;
  const stars = /^([★⭐]\uFE0F?)+(½?)☆*$/u.exec(s);
  if (stars) return (s.match(/[★⭐]/gu).length + (stars[2] ? 0.5 : 0)) * 2;
  const n = numberOf(s);
  return n <= 100 && (hundred || (high && n > 10)) ? n / 10 : null;
}

/** The rows of a spreadsheet as importer.js reads them, and what the preview should say about them. */
export function personalSheet(rows) {
  const warnings = [];
  const dates = [...PLAY_DATES, ...STATUS_DATES];
  // one day over 12 anywhere in the file says which side the day is on
  let dayFirst = false; let monthFirst = false;
  const scores = [];
  for (const row of rows) {
    for (const k of dates) {
      const m = NUMERIC.exec(text(row[k]));
      if (!m) continue;
      if (m[2] === '.' || Number(m[1]) > 12) dayFirst = true;
      else if (Number(m[3]) > 12) monthFirst = true;
    }
    const n = numberOf(row.rating);
    if (n > 0) scores.push(n);
  }
  const order = dayFirst === monthFirst ? null : dayFirst ? 'day' : 'month';
  // Scores over 10 are out of 100 once one is over 20 (a 15 alone is a slip, or out of 20). Those of
  // 10 and less are too only when nearly all the others are: a slip never turns a 7 into 0.7.
  const over = scores.filter((n) => n > 10 && n <= 100);
  const high = over.some((n) => n > 20) ? over : [];
  const hundred = high.length >= 3 && high.length * 4 >= scores.length * 3;
  let unsure = null; const unknown = new Set();
  const year2 = new Date().getFullYear() % 100;

  const dateOf = (value, dayOnly) => {
    const s = text(value);
    const m = NUMERIC.exec(s);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[3])];
      const either = m[2] !== '.' && a <= 12 && b <= 12 && a !== b;
      const first = m[2] === '.' || a > 12 || (either && order === 'day');
      if (either && !order) unsure ||= m[0].trim();
      const [d, mo] = first ? [a, b] : [b, a];
      const y = m[4].length === 4 ? m[4] : String(Number(m[4]) + (Number(m[4]) <= year2 ? 2000 : 1900));
      // (with a time of day it stays in the one numeric order Date.parse reads)
      return dayOnly || !m[5].trim() ? `${y}-${pad(mo)}-${pad(d)}` : `${pad(mo)}/${pad(d)}/${y}${m[5]}`;
    }
    const iso = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(s);
    if (iso) return `${iso[1]}-${pad(iso[2])}-${pad(iso[3])}`;
    // "Dec 5, 2023" as the day a game was beaten
    if (dayOnly && /[a-z]{3}/i.test(s) && /\b\d{1,2}\b.*\b\d{4}\b/.test(s) && !/^\d{4}-/.test(s)) { const t = toTime(s); if (t) { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; } }
    return value;
  };

  const out = rows.map((row) => {
    const next = { ...row };
    for (const k of PLAY_DATES) if (text(row[k])) next[k] = dateOf(row[k], false);
    for (const k of STATUS_DATES) if (text(row[k])) next[k] = dateOf(row[k], true);
    const rating = ratingOf(row.rating, high.length > 0, hundred);
    if (rating != null) next.rating = Math.round(rating * 10) / 10;
    const said = text(row.status).toLowerCase().replace(/[\s_-]+/g, ' ');
    if (said) {
      const status = STATUS.get(said) || STATUS.get(text(row.status).toLowerCase());
      if (status) next.status = status; else unknown.add(text(row.status).slice(0, 40));
    }
    return next;
  });
  if (unsure) warnings.push(`Dates like ${unsure} were read with the month first. If your file puts the day first, write them like 2023-12-31.`);
  if (high.length) warnings.push(`Ratings over 10 were read as out of 100, so ${high[0]} becomes ${Math.round(high[0]) / 10}.`);
  if (unknown.size) warnings.push(`No status set for ${[...unknown].slice(0, 3).map((x) => `“${x}”`).join(', ')}${unknown.size > 3 ? ' and others' : ''}. Use backlog, playing, paused, beaten, completed, dropped or wishlist.`);
  return { rows: out, warnings };
}
