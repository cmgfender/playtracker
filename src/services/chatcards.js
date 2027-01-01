// What Discord and Fluxer show instead of plain text: a card with the game's cover, its numbers and a colour. The facts
// are the ones the plain message has (webhook.js, digest.js, ../reporting/social.js); a hidden game is
// never among them.
//
//  - They fetch a cover themselves, and show the card without it when they can't. So only a public https
//    picture is named, never one kept by this server.
//  - The limits are the same in both: 256 characters in a title or a field's name, 1,024 in a field, 4,096 in the
//    text, 6,000 in all, ten cards in a message.
import { fmtMinutes } from '../util.js';
import { BRAND } from '../brand.js';
import { providers } from '../providers/index.js';
import { widgetCover } from './glance.js';
import { dayKey, parseDay } from './stats.js';

const VIOLET = 0x7c5cff; const GOLD = 0xe0a526; const RED = 0xd94a4a; const AMBER = 0xe08a2b;
const SESSIONS = 15; const CARDS = 4; const LINES = 15;
const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** Text that Discord and Fluxer show as it is: a title is no bold, link or mention. */
export const plainText = (s) => String(s).replace(/[\\*_~`|>#@:[\]()<-]/g, '\\$&');

/** `text` escaped and in at most `max` characters, never cut in the middle of an escape or a letter. */
export function plainClip(text, max) {
  const whole = plainText(text);
  if (whole.length <= max) return whole;
  let out = '';
  for (const c of String(text)) { const next = plainText(c); if (out.length + next.length > max - 1) break; out += next; }
  return `${out.trimEnd()}…`;
}

/** As many lines as fit in `max` characters and `most` lines, then how many were left out. */
function list(lines, max, most = LINES) {
  const out = []; let used = 0;
  for (const line of lines.slice(0, most)) {
    if (used + line.length + 1 > max - 20) break;
    out.push(line); used += line.length + 1;
  }
  if (lines.length > out.length) out.push(`and ${(lines.length - out.length).toLocaleString('en-US')} more`);
  return out.join('\n');
}

const field = (name, value, inline = true) => (value ? [{ name, value: String(value), inline }] : []);
// (no description with it: Fluxer would put an ALT mark over the cover)
const pictured = (url) => (/^https:\/\//.test(url || '') ? { thumbnail: { url } } : {});
const day = (at, more = {}) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...more });

/** A game's public cover by its id, for the cards about it: (id) => address or null. */
export const coversFrom = (db) => (id) => {
  const g = id == null ? null : db.prepare('SELECT g.cover_url, m.cover_image FROM games g LEFT JOIN game_meta m ON m.game_id = g.id WHERE g.id = ? AND g.hidden = 0').get(id);
  return g ? widgetCover(g.cover_url, g.cover_image) : null;
};
const noCover = () => null;

/** A finished game (a row of libraryGames). */
export function finishedCard(g, now = Date.now()) {
  const hours = g.hours >= 10 ? Math.round(g.hours) : g.hours;
  const when = g.finished && g.finished !== dayKey(now) ? ` on ${day(parseDay(g.finished))}` : '';
  return {
    title: plainClip(g.title, 250),
    ...(/^https:\/\//.test(g.igdb_url || '') ? { url: g.igdb_url } : {}),
    description: `I finished this game${g.status === 'completed' ? ' at 100%' : ''}${when}.`,
    color: g.status === 'completed' ? GOLD : VIOLET,
    fields: [
      ...field('Played', hours >= 1 ? plural(hours, 'hour') : ''),
      ...field('My rating', g.rating ? `${g.rating}/10` : ''),
      ...field('Platform', g.platforms?.length ? plainClip(g.platforms.slice(0, 3).join(', '), 200) : ''),
    ],
    ...pictured(g.cover),
  };
}

function syncCard({ account, result, error }, cover) {
  const who = plainClip(account?.name || providers[account?.platform]?.label || 'an account', 100);
  if (error) return { title: `${who} didn’t sync`, description: plainClip(error, 1500), color: RED };
  const games = new Map();
  for (const x of result.new_sessions || []) {
    const g = games.get(x.game_id ?? x.title) || { title: x.title, id: x.game_id, minutes: 0, sessions: 0 };
    g.minutes += x.minutes; g.sessions++; games.set(x.game_id ?? x.title, g);
  }
  const top = [...games.values()].sort((a, b) => b.minutes - a.minutes);
  const pic = top.map((g) => cover(g.id)).find(Boolean);
  return {
    title: `${who} synced`,
    description: [
      result.sessions_created || result.minutes_added ? `${plural(result.sessions_created || 0, 'session')}, ${fmtMinutes(result.minutes_added || 0)} played` : 'No new play.',
      ...(top.length ? ['', list(top.map((g) => `**${plainClip(g.title, 120)}** · ${fmtMinutes(g.minutes)}${g.sessions > 1 ? ` in ${g.sessions} sessions` : ''}`), 3000, SESSIONS)] : []),
    ].join('\n'),
    color: VIOLET,
    ...pictured(pic),
  };
}

function weekCard(s, cover) {
  const title = `Your week, ${day(s.week.from, { month: 'short' })} – ${day(s.week.to, { month: 'short' })}`;
  if (!s.minutes) return { title, description: `No tracked play this week${s.previous_minutes ? ` (${fmtMinutes(s.previous_minutes)} the week before)` : ''}.`, color: VIOLET };
  const change = s.change_percent == null ? '' : s.change_percent === 0 ? ', same as the week before' : `, ${Math.abs(s.change_percent)}% ${s.change_percent > 0 ? 'more' : 'less'} than the week before`;
  const name = (g) => plainClip(g.title, 100);
  const a = s.achievements || {}; const top = s.top_games || []; const pic = top.map((g) => cover(g.game_id)).find(Boolean);
  return {
    title,
    description: `**${fmtMinutes(s.minutes)}** over ${plural(s.days_played, 'day')}${change}.`,
    color: VIOLET,
    fields: [
      ...field('Top games', list(top.map((g, i) => `${i + 1}. ${name(g)} · ${fmtMinutes(g.minutes)}`), 1000), false),
      ...field('Games', s.games_played?.toLocaleString('en-US')),
      ...field('Sessions', s.sessions?.toLocaleString('en-US')),
      ...field('Streak', s.streak_days > 1 ? plural(s.streak_days, 'day') : ''),
      ...field('Longest session', s.longest_session ? `${fmtMinutes(s.longest_session.minutes)} of ${name(s.longest_session)}` : ''),
      ...field('Busiest day', s.busiest_day ? `${s.busiest_day.weekday}, ${fmtMinutes(s.busiest_day.minutes)}` : ''),
      // (one wide field: three in a row leave no room for the word)
      ...field('Achievements', a.unlocked ? [`${a.unlocked.toLocaleString('en-US')} unlocked${a.points ? ` (${a.points.toLocaleString('en-US')} G)` : ''}`, ...(a.rarest ? [`Rarest: ${plainClip(a.rarest.name, 120)} in ${name(a.rarest)} (${a.rarest.rarity < 10 ? a.rarest.rarity.toFixed(1) : Math.round(a.rarest.rarity)}%)`] : [])].join('\n') : '', false),
      ...field('Platinum', a.platinums?.length ? list(a.platinums.map((t) => plainClip(t, 100)), 1000, 5) : '', false),
      ...field('New to you', s.new_games?.length ? list(s.new_games.map(name), 1000, 5) : '', false),
      ...(s.facts || []).flatMap((x) => field(x.kind === 'on_this_day' ? 'On this day' : 'Did you know', plainClip(x.text, 600), false)),
    ],
    ...pictured(pic),
  };
}

const ALERT = { milestone: ['Milestone', GOLD], completed: ['100%', GOLD], sign_in: ['Sign-in about to end', AMBER] };
function alertCards(alerts, cover) {
  if (alerts.length > CARDS) return [{ title: `${alerts.length} pieces of news`, description: list(alerts.map((x) => `• ${plainClip(x.text, 300)}`), 3500), color: GOLD }];
  return alerts.map((x) => {
    const [title, color] = ALERT[x.type] || [BRAND.name, VIOLET];
    const url = x.game_id ? cover(x.game_id) : null;
    return { title: /^Platinum in /.test(x.text) ? 'Platinum' : title, description: plainClip(x.text.replace(/^(Milestone: |Platinum in |100% in )/, ''), 1000), color, ...pictured(url) };
  });
}

/**
 * The cards for what webhook.js has to tell ({ event, … }), or null for something without one.
 * @param {any} news
 * @param {(id: number) => string | null} [cover]
 */
export function newsCards(news, cover = noCover) {
  switch (news?.event) {
    case 'sync.completed': case 'sync.failed': return [syncCard(news, cover)];
    case 'summary.weekly': return news.summary?.week ? [weekCard(news.summary, cover)] : null;
    case 'alert': return news.alerts?.length ? alertCards(news.alerts, cover) : null;
    case 'test': return [{ title: 'Notifications work', description: 'This is a test message. What you play, your milestones and your week arrive as cards like this one.', color: VIOLET }];
    default: return null;
  }
}
