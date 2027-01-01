// Mastodon, Bluesky, Discord, Fluxer, Slack and Matrix: a short post when you finish a game. (micropub.js posts to a blog the same way.)
//
//  - Posts are public, so nothing from before it was turned on ever goes (fromNow), whatever is imported,
//    shown again or dated later. A finish older than a week doesn't either, and three posts a day is
//    the most: marking a whole library must not fill your followers' feeds.
//  - One post per game, also when its answer never came: Mastodon gets the same Idempotency-Key again
//    while it still knows it (an hour), and after that the post is taken to be there. A Bluesky post has
//    a fixed name that is looked up first.
import { createHash } from 'node:crypto';
import { ReportError, address, each, request } from './common.js';
import { libraryGames } from './library.js';
import { normalizeTitle } from '../services/titles.js';
import { dayKey } from '../services/stats.js';
import { postAddress, sayInChannel } from '../services/chatpost.js';
import { discordLink, discordProblem } from '../services/discord.js';
import { fluxerLink, fluxerProblem } from '../services/fluxer.js';
import { finishedCard, plainText } from '../services/chatcards.js';

const DAYS = 7;
const PER_DAY = 3;
const KNOWS_KEY = 50 * 60_000; // (Mastodon keeps an Idempotency-Key for an hour)

/** "#gaming, vestigo" as ["gaming", "vestigo"]; null when one can't be a tag. */
function tagsOf(text) {
  const tags = String(text || '').split(/[\s,]+/).map((t) => t.replace(/^#/, '')).filter(Boolean);
  return tags.length <= 5 && tags.join('').length <= 90 && tags.every((t) => /^[\p{L}\p{N}_]{1,50}$/u.test(t) && !/^\d+$/.test(t)) ? tags : null;
}
const tagList = (config) => (config.tags ? config.tags.split(' ') : []);
function checkTags(text) {
  const tags = tagsOf(text);
  if (!tags) throw new ReportError('Use up to five short, plain hashtags, such as #gaming', { status: 400, field: 'tags' });
  return tags.join(' ');
}

/** What the post says. */
export function words(g, tags = [], as = (s) => s) {
  const hours = g.hours >= 10 ? Math.round(g.hours) : g.hours;
  const title = g.title.length > 120 ? `${g.title.slice(0, 119).trimEnd()}…` : g.title;
  return [`I finished ${as(title)}${hours >= 1 ? ` after ${hours} ${hours === 1 ? 'hour' : 'hours'}` : ''}.`, g.rating ? ` My rating: ${g.rating}/10.` : '', tags.length ? `\n\n${tags.map((t) => `#${t}`).join(' ')}` : ''].join('');
}

/**
 * The games to post about. What was posted is remembered with the game's number and when it was added,
 * its title and its copies, so a rename, a merge into another copy or a number used again changes nothing.
 * all: every finished game, to mark what is there when posting is turned on.
 */
export const finished = (target) => ({ db, all = false }) => {
  const from = new Date(); from.setDate(from.getDate() - DAYS);
  const today = dayKey(Date.now());
  const since = Number(db.prepare("SELECT sig FROM reports_sent WHERE target = ? AND key = 'since'").get(target)?.sig) || null;
  if (!since && !all) return { rows: [] };
  const first = [dayKey(from.getTime()), since && !all ? dayKey(since) : ''].sort().pop();

  const seen = new Set(); const perFinish = new Map(); const left = new Map(); let postedToday = 0;
  for (const r of db.prepare("SELECT target, key, sig, sent_at FROM reports_sent WHERE target IN (?, ?) AND key <> 'since'").all(target, `${target}:trying`)) {
    let was; try { was = JSON.parse(r.sig); } catch { continue; }
    const trying = r.target !== target;
    if (trying && was.no) continue; // (turned down: it can go again)
    if (trying) left.set(r.key, { at: r.sent_at, day: was.day });
    else for (const x of [r.key, was.title, ...was.copies]) seen.add(x);
    if (was.before) continue;
    if (trying && seen.has(r.key)) continue; // (counted with its post)
    perFinish.set(was.day, (perFinish.get(was.day) || 0) + 1);
    if (dayKey(r.sent_at) === today) postedToday++;
  }
  const copies = new Map();
  for (const e of db.prepare('SELECT game_id, platform, ext_id, first_seen_at FROM entries').all()) {
    if (!copies.has(e.game_id)) copies.set(e.game_id, []);
    copies.get(e.game_id).push(`${e.platform}:${e.ext_id}:${e.first_seen_at}`);
  }
  const added = db.prepare('SELECT created_at c FROM games WHERE id = ?');
  const rows = [];
  for (const g of libraryGames(db, { wishlist: false })) {
    if (!g.finished || g.finished < first || g.finished > today) continue;
    const key = `${g.id}-${added.get(g.id).c}`; const title = `title:${normalizeTitle(g.title) || g.title}`; const mine = copies.get(g.id) || [];
    if ([key, title, ...mine].some((x) => seen.has(x))) continue;
    const again = left.has(key); // (it holds its place already)
    if (!all && !again) {
      if (postedToday >= PER_DAY || (perFinish.get(g.finished) || 0) >= PER_DAY) continue;
      postedToday++; perFinish.set(g.finished, (perFinish.get(g.finished) || 0) + 1);
    }
    for (const x of [key, title, ...mine]) seen.add(x);
    rows.push({ key, sig: JSON.stringify({ day: g.finished, title, copies: mine, ...(all ? { before: 1 } : {}) }), once: true, title: g.title, left: left.get(key) ?? null, game: g });
  }
  return { rows };
};

const TAGS = { key: 'tags', label: 'Hashtags', optional: true, placeholder: '#gaming', help: 'Added to the end of each post. Up to five.' };
export const NOTES = [
  'Only games you finish after you turn this on. Nothing from before is posted, and neither is a game you finished over a week ago.',
  'A post says “I finished Hades after 23 hours. My rating: 9/10.” The rating is only there if you gave one before it went.',
  'One post per game, and at most three posts a day. More games finished that day are not posted later.',
  'If the connection drops just as a post goes, Vestigo would rather miss it than post it twice.',
  'Hidden games are never posted. To take a post back, delete it there.',
  'If you use Vestigo on your phone and on a server, turn this on in only one of them.',
];

const CHAT_NOTES = [...NOTES.slice(0, -1), 'Messages about syncs and milestones are something else: those are under Notifications.', NOTES.at(-1)];

export const mastodon = {
  id: 'mastodon',
  label: 'Mastodon',
  about: 'A short post on your Mastodon account when you finish a game.',
  site: 'https://joinmastodon.org',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'url', label: 'Your Mastodon server', placeholder: 'https://mastodon.social', help: 'The site you sign in to.' },
    { key: 'token', label: 'Access token', secret: true, placeholder: '', help: 'On that site, open Preferences › Development › New application, tick only write:statuses, and copy “Your access token”.' },
    { key: 'visibility', label: 'Who sees it', optional: true, options: [['public', 'Everyone'], ['unlisted', 'Everyone, but not in public timelines'], ['private', 'Followers only']], help: 'Who can see each post.' },
    TAGS,
  ],
  notes: NOTES,

  check(config) {
    const visibility = String(config.visibility || 'public').toLowerCase();
    if (!['public', 'unlisted', 'private'].includes(visibility)) throw new ReportError('Who sees it is public, unlisted or private', { status: 400 });
    return { url: address(config.url, 'https://mastodon.social'), token: String(config.token || '').replace(/^Bearer\s+/i, ''), visibility, tags: checkTags(config.tags) };
  },
  where: (config) => `${new URL(config.url).host}, ${config.visibility}`,
  rows: finished('mastodon'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    // (asked first: a server that is off leaves no post in doubt)
    await request(`${config.url}/api/v1/apps/verify_credentials`, { name: 'Mastodon', method: 'GET', fetch, headers: { Authorization: `Bearer ${config.token}` } });
    return each(rows, async (r) => {
      if (r.left && Date.now() - r.left.at > KNOWS_KEY) return; // (it may be there, and asking again could post it twice)
      const key = createHash('sha256').update(`vestigo ${config.url} ${r.key}`).digest('hex').slice(0, 32);
      if (!r.left) trying?.([{ key: r.key, sig: r.sig }]);
      try {
        await request(`${config.url}/api/v1/statuses`, { name: 'Mastodon', fetch, body: { status: words(r.game, tagList(config)), visibility: config.visibility }, headers: { Authorization: `Bearer ${config.token}`, 'Idempotency-Key': key } });
      } catch (err) {
        if (!err.unsure && !r.left) trying?.([{ key: r.key, sig: '{"no":1}' }]);
        throw err;
      }
    });
  },
  async test({ config, fetch }) {
    const app = await request(`${config.url}/api/v1/apps/verify_credentials`, { name: 'Mastodon', method: 'GET', fetch, headers: { Authorization: `Bearer ${config.token}` } });
    if (typeof app?.name !== 'string') throw new ReportError('That address answered, but not as Mastodon does');
    if (Array.isArray(app.scopes) && !app.scopes.some((s) => s === 'write' || s === 'write:statuses')) throw new ReportError('That token can’t post. Tick write:statuses for the application, and copy its token again', { field: 'token' });
    return 'Mastodon answered. The next game you finish is posted.';
  },
};

const B32 = '234567abcdefghijklmnopqrstuvwxyz';
/** A post's name on Bluesky (a TID: 13 letters that hold a time), the same each time a game is tried. */
function postName(r) {
  const h = createHash('sha256').update(`vestigo ${r.key}`).digest('hex');
  let n = (BigInt(Date.parse(`${r.left?.day ?? r.game.finished}T00:00:00Z`)) * 1000n + BigInt(parseInt(h.slice(0, 8), 16))) * 1024n + BigInt(parseInt(h.slice(8, 12), 16) % 1024);
  let s = '';
  for (let i = 0; i < 13; i++) { s = B32[Number(n % 32n)] + s; n /= 32n; }
  return s;
}
const POST = 'app.bsky.feed.post';

async function signIn(config, fetch) {
  const { status, data } = await request(`${config.url}/xrpc/com.atproto.server.createSession`, { name: 'Bluesky', fetch, body: { identifier: config.handle, password: config.password }, also: [400] });
  if (status === 400) throw new ReportError('Bluesky turned down the sign-in');
  if (typeof data?.accessJwt !== 'string' || !/^did:[a-z]+:/.test(data.did || '')) throw new ReportError('That address answered, but not as Bluesky does');
  return { did: data.did, headers: { Authorization: `Bearer ${data.accessJwt}` } };
}

export const bluesky = {
  id: 'bluesky',
  label: 'Bluesky',
  about: 'A short post on your Bluesky account when you finish a game.',
  site: 'https://bsky.app',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'handle', label: 'Your handle', placeholder: 'you.bsky.social', help: 'The name after the @ on your profile.' },
    { key: 'password', label: 'App password', secret: true, placeholder: 'xxxx-xxxx-xxxx-xxxx', help: 'Not your own password. In Bluesky, open Settings › Privacy and security › App passwords and add one.' },
    { key: 'url', label: 'Server', optional: true, placeholder: 'https://bsky.social', help: 'Only if your account lives on a server other than Bluesky’s own.' },
    TAGS,
  ],
  notes: NOTES,

  check(config) {
    const handle = String(config.handle || '').trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(handle)) throw new ReportError('A handle looks like you.bsky.social', { status: 400, field: 'handle' });
    // SEC: an app password can be taken back and can't change the account; your own could do both
    if (!/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i.test(config.password || '')) throw new ReportError('Use an app password (xxxx-xxxx-xxxx-xxxx), not the one you sign in with', { status: 400, field: 'password' });
    return { handle, password: config.password, url: address(config.url || 'https://bsky.social'), tags: checkTags(config.tags) };
  },
  where: (config) => `@${config.handle}`,
  rows: finished('bluesky'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    const me = await signIn(config, fetch);
    const call = (method, path, opts) => request(`${config.url}/xrpc/com.atproto.repo.${path}`, { name: 'Bluesky', method, fetch, headers: me.headers, ...opts });
    return each(rows, async (r) => {
      const rkey = postName(r);
      const there = await call('GET', `getRecord?${new URLSearchParams({ repo: me.did, collection: POST, rkey })}`, { also: [400, 404] });
      if (there.status === 200) {
        if (typeof there.data?.uri !== 'string') throw new ReportError('Bluesky gave an answer Vestigo does not know');
        return;
      }
      if (!r.left) trying?.([{ key: r.key, sig: r.sig }]);
      const tags = tagList(config); const text = words(r.game, tags);
      // (a hashtag only works as a link when its place in the text is given, in bytes)
      const facets = []; let from = text.lastIndexOf('\n\n');
      for (const tag of tags) {
        const i = text.indexOf(`#${tag}`, from); from = i + tag.length + 1;
        facets.push({ index: { byteStart: Buffer.byteLength(text.slice(0, i)), byteEnd: Buffer.byteLength(text.slice(0, from)) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag }] });
      }
      await call('POST', 'createRecord', { body: { repo: me.did, collection: POST, rkey, record: { $type: POST, text, createdAt: new Date().toISOString(), ...(facets.length ? { facets } : {}) } } });
    });
  },
  async test({ config, fetch }) { await signIn(config, fetch); return 'Bluesky answered. The next game you finish is posted.'; },
};

/** One post per row to a place that can't be asked what it already has: one left in doubt is never sent again. */
export const onceEach = (rows, trying, post) => each(rows, async (r) => {
  if (r.left) return;
  trying?.([{ key: r.key, sig: r.sig }]);
  try { await post(r); } catch (err) {
    if (!err.unsure && !err.page) trying?.([{ key: r.key, sig: '{"no":1}' }]);
    throw err;
  }
});

const capital = (s) => s[0].toUpperCase() + s.slice(1);
/** What a Discord or Fluxer card shows, and where it can go, for its notes. */
const CARD_NOTES = (name) => [CHAT_NOTES[0], `A card has the game’s name and cover, your hours, what you played it on, and your rating if you gave one before it went. ${name} gets the cover from the web, so a picture you added yourself is left out.`, ...CHAT_NOTES.slice(2, -1),
  'In a forum, each game gets a post of its own. To post in one thread instead, add ?thread_id= and the thread’s ID to the end of the link.', CHAT_NOTES.at(-1)];
/** The message for one game, for sayInChannel. */
const cardFor = (r, more = {}) => ({ cards: [finishedCard(r.game)], text: words(r.game, [], plainText), title: r.game.title, more });

export const discord = {
  id: 'discord',
  label: 'Discord',
  about: 'A card in a Discord channel when you finish a game: its cover, your hours and your rating.',
  site: 'https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'link', label: 'Webhook link', secret: true, placeholder: 'https://discord.com/api/webhooks/...', help: 'In a server you manage, open the channel’s settings, choose Integrations › Webhooks, make one and copy its link. Anyone with the link can post there.' },
  ],
  notes: CARD_NOTES('Discord'),

  check(config) {
    const at = discordLink(config.link);
    if (!at || !/\/\d{5,}\/[\w-]{20,}$/.test(at.link)) throw new ReportError('That is not a Discord webhook link. It starts with https://discord.com/api/webhooks/', { status: 400, field: 'address' });
    return { link: at.thread ? `${at.link}?thread_id=${at.thread}` : at.link };
  },
  where: (config) => `webhook ${/\/webhooks\/(\d+)/.exec(config.link)[1]}`,
  rows: finished('discord'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    await hook(config, fetch); // (asked first: a server that is off leaves no post in doubt)
    return onceEach(rows, trying, async (r) => {
      const { status, answer } = await sayInChannel(async (body) => {
        const x = await request(postAddress(discordLink(config.link)), { name: 'Discord', fetch, body, also: [400, 403, 404] });
        return { status: x.status, answer: x.data };
      }, cardFor(r), discordProblem);
      if (status < 400) return answer;
      const problem = discordProblem(status, answer);
      throw new ReportError(problem ? capital(problem) : `Discord answered with an error (${status})`, problem && ![200000, 200001, 240000].includes(answer?.code) ? { field: 'address' } : {});
    });
  },
  async test({ config, fetch }) {
    const { name } = await hook(config, fetch);
    return `Discord answered. Messages come from “${String(name || 'the webhook').slice(0, 80)}”.`;
  },
};
async function hook(config, fetch) {
  const { status, data } = await request(discordLink(config.link).link, { name: 'Discord', method: 'GET', fetch, also: [401, 404] });
  if (status !== 200) throw new ReportError('Discord no longer knows that webhook. Make a new one and paste its link', { field: 'address' });
  if (!data?.id || !data.channel_id) throw new ReportError('That address answered, but not as Discord does');
  return data;
}

const KNOWS_NONCE = 4 * 60_000; // (Fluxer knows a message's nonce for five minutes)

/** One question to Fluxer, or one message: { status, answer }, with a refusal it can explain left to the caller. */
async function fluxerAsk(config, fetch, opts) {
  const at = fluxerLink(config.link);
  const { status, data } = await request(opts.body ? postAddress(at) : at.link, { name: 'Fluxer', fetch, also: [400, 403, 404], ...opts });
  return { status, answer: data };
}
/** What it answered, or its refusal in plain words. */
function fluxerSaid({ status, answer }) {
  if (status < 400) return answer;
  const problem = fluxerProblem(status, answer);
  if (answer?.code === 'CONTENT_BLOCKED') throw new ReportError(capital(problem)); // (about this one game)
  throw new ReportError(problem ? capital(problem) : `Fluxer answered with an error (${status})`, problem ? { field: 'address' } : {});
}
async function fluxerHook(config, fetch) {
  const data = fluxerSaid(await fluxerAsk(config, fetch, { method: 'GET' }));
  if (!data?.id || !data.channel_id) throw new ReportError('That address answered, but not as Fluxer does', { page: true });
  return data;
}

export const fluxer = {
  id: 'fluxer',
  label: 'Fluxer',
  about: 'A card in a Fluxer channel when you finish a game: its cover, your hours and your rating.',
  site: 'https://fluxer.com',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'link', label: 'Webhook link', secret: true, placeholder: 'https://.../webhooks/...', help: 'In a community you manage, open the channel’s settings, choose Webhooks, make one and copy its URL. A Fluxer server of your own works too. Anyone with the link can post there.' },
  ],
  notes: CARD_NOTES('Fluxer'),

  check(config) {
    const at = fluxerLink(config.link);
    if (!at) throw new ReportError(/discord(app)?\.com\//i.test(config.link || '') ? 'That is a Discord link. Set up Discord instead' : 'That is not a Fluxer webhook link. It has /webhooks/ in it, then a number and a long code', { status: 400, field: 'address' });
    address(at.link);
    return { link: at.thread ? `${at.link}?thread_id=${at.thread}` : at.link };
  },
  where: (config) => `${new URL(config.link).host}, webhook ${/\/webhooks\/(\d+)/.exec(config.link)[1]}`,
  rows: finished('fluxer'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    await fluxerHook(config, fetch); // (asked first: a server that is off leaves no post in doubt)
    return each(rows, async (r) => {
      if (r.left && Date.now() - r.left.at > KNOWS_NONCE) return; // (it may be there, and asking again could post it twice)
      if (!r.left) trying?.([{ key: r.key, sig: r.sig }]);
      const nonce = createHash('sha256').update(`vestigo ${config.link} ${r.key}`).digest('hex').slice(0, 32);
      try {
        const said = fluxerSaid(await sayInChannel((body) => fluxerAsk(config, fetch, { body }), cardFor(r, { nonce }), fluxerProblem));
        if (!said) throw new ReportError('Fluxer gave an answer Vestigo does not know', { unsure: true });
      } catch (err) {
        if (!err.unsure && !err.page && !r.left) trying?.([{ key: r.key, sig: '{"no":1}' }]);
        throw err;
      }
    });
  },
  async test({ config, fetch }) {
    const { name } = await fluxerHook(config, fetch);
    return `Fluxer answered. Messages come from “${String(name || 'the webhook').slice(0, 80)}”.`;
  },
};

/** Slack answers in plain words ("ok", "no_text"), also when it says no. */
async function slackHook(config, fetch, body) {
  const { status, data } = await request(config.link, { name: 'Slack', fetch, body, also: [200, 400, 403, 404, 410] });
  if (status === 200 && data === 'ok') return true;
  if (status === 400 && /^(no_text|invalid_payload|missing_text_or_fallback_or_attachments)$/.test(data)) return false;
  if (status === 200) throw new ReportError('That address answered, but not as Slack does', { page: true });
  throw new ReportError(/^(channel_is_archived|channel_not_found)$/.test(data) ? 'The Slack channel is gone or archived. Make a webhook for another one'
    : data === 'action_prohibited' || data === 'posting_to_general_channel_denied' ? 'Slack does not let this webhook post in that channel' : 'Slack no longer knows that webhook. Make a new one and paste its link', { field: 'address' });
}

export const slack = {
  id: 'slack',
  label: 'Slack',
  about: 'A short message in a Slack channel when you finish a game.',
  site: 'https://api.slack.com/messaging/webhooks',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'link', label: 'Webhook link', secret: true, placeholder: 'https://hooks.slack.com/services/...', help: 'At api.slack.com/apps, make an app for your workspace, turn on Incoming Webhooks, add one to a channel and copy its link. Anyone with the link can post there.' },
  ],
  notes: CHAT_NOTES,

  check(config) {
    const m = /^https:\/\/hooks\.slack\.com\/services\/(T[A-Z0-9]{5,20})\/(B[A-Z0-9]{5,20})\/([A-Za-z0-9]{16,64})\/?$/.exec(String(config.link || '').trim());
    if (!m) throw new ReportError('That is not a Slack webhook link. It starts with https://hooks.slack.com/services/', { status: 400, field: 'address' });
    return { link: `https://hooks.slack.com/services/${m[1]}/${m[2]}/${m[3]}` };
  },
  where: (config) => `webhook ${config.link.split('/').at(-2)}`,
  rows: finished('slack'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    await slackHook(config, fetch, {}); // (an empty message posts nothing, and says if the link still works)
    // (only these three mean anything to Slack once its own formatting is off)
    const plain = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return onceEach(rows, trying, async (r) => {
      if (!await slackHook(config, fetch, { text: words(r.game, [], plain), mrkdwn: false, unfurl_links: false })) throw new ReportError('Slack did not accept the message');
    });
  },
  async test({ config, fetch }) { await slackHook(config, fetch, {}); return 'Slack answered. The next game you finish is posted.'; },
};

/** Asks a Matrix server something; its own refusals in plain words. */
async function matrixAsk(config, fetch, method, path, body, also = []) {
  const { status, data } = await request(`${config.url}/_matrix/client/v3${path}`, { name: 'Matrix', method, fetch, body, also: [401, 403, 404, ...also], headers: { Authorization: `Bearer ${config.token}` } });
  if (status === 401) throw new ReportError('Matrix turned down the access token. Signing out of that session ends it: copy a new one');
  if (status === 403 && !also.includes(403)) throw new ReportError('That Matrix account can’t post in this room. Join it with the account first', { field: 'room' });
  return { status, data };
}
/** The room's own id, once it is known that a message there would be seen. */
async function matrixRoom(config, fetch) {
  const me = await matrixAsk(config, fetch, 'GET', '/account/whoami');
  if (typeof me.data?.user_id !== 'string') throw new ReportError('That address answered, but not as Matrix does. It may be under another name, such as matrix.example.com');
  let room = config.room;
  if (room.startsWith('#')) {
    const { status, data } = await matrixAsk(config, fetch, 'GET', `/directory/room/${encodeURIComponent(room)}`);
    if (status === 404 || typeof data?.room_id !== 'string') throw new ReportError(`Matrix knows no room called ${room}`, { field: 'room' });
    room = data.room_id;
  }
  const { data } = await matrixAsk(config, fetch, 'GET', '/joined_rooms');
  if (!Array.isArray(data?.joined_rooms)) throw new ReportError('Matrix gave an answer Vestigo does not know');
  if (!data.joined_rooms.includes(room)) throw new ReportError(`${me.data.user_id} is not in that room. Join it with the account first`, { field: 'room' });
  // SEC: a plain message in an encrypted room would be readable by the server, and look out of place
  const lock = await matrixAsk(config, fetch, 'GET', `/rooms/${encodeURIComponent(room)}/state/m.room.encryption`);
  if (lock.status !== 404) throw new ReportError('That room is encrypted, and Vestigo can’t write encrypted messages. Use a room without encryption', { field: 'room' });
  return room;
}

export const matrix = {
  id: 'matrix',
  label: 'Matrix',
  about: 'A short message in a Matrix room when you finish a game.',
  site: 'https://matrix.org',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'url', label: 'Your Matrix server', placeholder: 'https://matrix.org', help: 'In Element: Settings › Help & About, under Homeserver.' },
    { key: 'room', label: 'Room', placeholder: '#games:matrix.org', help: 'Its address or its internal ID (starts with !), from the room’s settings. It can’t be an encrypted room.' },
    { key: 'token', label: 'Access token', secret: true, placeholder: '', help: 'In Element: Settings › Help & About › Access Token. It opens the whole account, so an account made for this is best.' },
  ],
  notes: CHAT_NOTES,

  check(config) {
    const room = String(config.room || '').trim().replace(/^https:\/\/matrix\.to\/#\//, '').replace(/\?.*$/, '');
    let name = room; try { name = decodeURIComponent(room); } catch { /* as typed */ }
    if (!/^[#!][^\s/?]{1,250}$/.test(name)) throw new ReportError('A room looks like #games:matrix.org, or its ID, which starts with !', { status: 400, field: 'room' });
    return { url: address(config.url), room: name, token: String(config.token || '').replace(/^Bearer\s+/i, '') };
  },
  where: (config) => `${config.room} on ${new URL(config.url).host}`,
  rows: finished('matrix'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    const room = await matrixRoom(config, fetch);
    return each(rows, async (r) => {
      if (r.left && Date.now() - r.left.at > KNOWS_KEY) return; // (it may be there, and asking again could post it twice)
      if (!r.left) trying?.([{ key: r.key, sig: r.sig }]);
      // (a message sent again under the same name is the same message)
      const name = createHash('sha256').update(`vestigo ${room} ${r.key}`).digest('hex').slice(0, 32);
      try {
        const { status, data } = await matrixAsk(config, fetch, 'PUT', `/rooms/${encodeURIComponent(room)}/send/m.room.message/${name}`, { msgtype: 'm.text', body: words(r.game) });
        if (status === 404) throw new ReportError('Matrix no longer knows that room');
        if (typeof data?.event_id !== 'string') throw new ReportError('Matrix gave an answer Vestigo does not know', { unsure: true });
      } catch (err) {
        if (!err.unsure && !err.page && !r.left) trying?.([{ key: r.key, sig: '{"no":1}' }]);
        throw err;
      }
    });
  },
  async test({ config, fetch }) { await matrixRoom(config, fetch); return 'Matrix answered. The next game you finish is posted.'; },
};
