// Mastodon and Bluesky: a short post when you finish a game.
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
const finished = (target) => ({ db, all = false }) => {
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
const NOTES = [
  'Only games you finish after you turn this on. Nothing from before is posted, and neither is a game you finished over a week ago.',
  'A post says “I finished Hades after 23 hours. My rating: 9/10.” The rating is only there if you gave one before it went.',
  'One post per game, and at most three posts a day. More games finished that day are not posted later.',
  'If the connection drops just as a post goes, Vestigo would rather miss it than post it twice.',
  'Hidden games are never posted. To take a post back, delete it there.',
  'If you use Vestigo on your phone and on a server, turn this on in only one of them.',
];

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

/** Text that Discord shows as it is: a title is no bold, link or mention. */
const plainText = (s) => s.replace(/[\\*_~`|>#@:[\]()<-]/g, '\\$&');

export const discord = {
  id: 'discord',
  label: 'Discord',
  about: 'A short message in a Discord channel when you finish a game.',
  site: 'https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'link', label: 'Webhook link', secret: true, placeholder: 'https://discord.com/api/webhooks/...', help: 'In a server you manage, open the channel’s settings, choose Integrations › Webhooks, make one and copy its link. Anyone with the link can post there.' },
  ],
  notes: [...NOTES.slice(0, -1), 'Messages about syncs and milestones are something else: those are under Notifications.', NOTES.at(-1)],

  check(config) {
    const m = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d{5,25})\/([\w-]{20,200})\/?(?:\?.*)?$/.exec(String(config.link || '').trim());
    if (!m) throw new ReportError('That is not a Discord webhook link. It starts with https://discord.com/api/webhooks/', { status: 400 });
    return { link: `https://discord.com/api/webhooks/${m[1]}/${m[2]}` };
  },
  where: (config) => `webhook ${config.link.split('/').at(-2)}`,
  rows: finished('discord'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    await hook(config, fetch); // (asked first: a server that is off leaves no post in doubt)
    return each(rows, async (r) => {
      if (r.left) return; // (it may be there: Discord can't be asked)
      trying?.([{ key: r.key, sig: r.sig }]);
      try {
        await request(`${config.link}?wait=true`, { name: 'Discord', fetch, body: { content: words(r.game, [], plainText), allowed_mentions: { parse: [] } } });
      } catch (err) {
        if (!err.unsure && !err.page) trying?.([{ key: r.key, sig: '{"no":1}' }]);
        throw err;
      }
    });
  },
  async test({ config, fetch }) {
    const { name } = await hook(config, fetch);
    return `Discord answered. Messages come from “${String(name || 'the webhook').slice(0, 80)}”.`;
  },
};
async function hook(config, fetch) {
  const { status, data } = await request(config.link, { name: 'Discord', method: 'GET', fetch, also: [401, 404] });
  if (status !== 200) throw new ReportError('Discord no longer knows that webhook. Make a new one and paste its link');
  if (!data?.id || !data.channel_id) throw new ReportError('That address answered, but not as Discord does');
  return data;
}
