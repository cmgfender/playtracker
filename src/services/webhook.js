import { fmtMinutes } from '../util.js';
import { providers } from '../providers/index.js';
import { BRAND } from '../brand.js';
import { fluxerLink, fluxerPost, fluxerProblem, fluxerSay, isFluxer } from './fluxer.js';
import { newsCards } from './fluxercards.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Where messages go, from the settings: null (nowhere), a webhook's address, or { kind, url, token, chat }
 * for ntfy (url: the topic's address, token optional), Gotify (the server and an app token) and Telegram
 * (a bot's token and a chat id), Apprise (its /notify/ address; a login and a tag are optional) and Fluxer (a channel's webhook). Every sender here takes what this returns.
 */
export function destination(s) {
  const url = String(s?.webhook_url || '').trim();
  const token = String(s?.webhook_token || '').trim();
  const chat = String(s?.webhook_chat || '').trim();
  switch (s?.webhook_kind) {
    case 'ntfy': return url ? { kind: 'ntfy', url, token } : null;
    case 'gotify': return url && token ? { kind: 'gotify', url, token } : null;
    case 'telegram': return token && chat ? { kind: 'telegram', token, chat } : null;
    case 'apprise': return url ? { kind: 'apprise', url, token, chat } : null;
    case 'fluxer': return fluxerLink(url) ? { kind: 'fluxer', url } : null;
    default: return url || null;
  }
}

const HIDDEN = '••••••';
/**
 * The saved address as it may be shown: whoever has a Discord, Fluxer or Slack webhook can post with it, an ntfy
 * topic can be read by its name, and Apprise's address ends in its key. Gotify's is only where it is.
 */
export function shownAddress(s) {
  const url = String(s?.webhook_url || '').trim();
  if (!url || s.webhook_kind === 'gotify') return url;
  try { return `${new URL(url).origin}/${HIDDEN}`; } catch { return HIDDEN; }
}
/** What was sent, without an address that is only the hidden form of the saved one (left as it was). */
export function withoutShown(sent, saved) {
  if (!sent || typeof sent.webhook_url !== 'string' || !sent.webhook_url.includes('••')) return sent;
  const { webhook_url: shown, ...rest } = sent;
  return shown === shownAddress(saved) && (rest.webhook_kind ?? saved.webhook_kind) === saved.webhook_kind ? rest : sent;
}

/**
 * POST a sync summary. Discord and Slack webhooks get a chat message, Fluxer a card; others get JSON.
 * cover, here and below: a game's public cover by its id, for a card (coversFrom).
 */
export async function sendWebhook(url, { account, result, error }, cover) {
  // the account as the user named it; the platform's label when it has no name (never its id)
  const who = account.name || providers[account.platform]?.label || 'an account';
  let text;
  if (error) {
    text = `${BRAND.name} · sync failed for ${who}: ${error}`;
  } else {
    const lines = (result.new_sessions || []).slice(0, 15).map((s) => `• ${s.title} — ${fmtMinutes(s.minutes)}`);
    text = `${BRAND.name} · ${who} synced — ${plural(result.sessions_created, 'session')}, ${fmtMinutes(result.minutes_added)} played` +
      (lines.length ? `\n${lines.join('\n')}` : '');
  }
  await post(url, text, { event: error ? 'sync.failed' : 'sync.completed', text, account: { id: account.id, platform: account.platform, name: account.name }, result, error }, cover);
}

/** POST the weekly summary (see digest.js): chat text for Discord / Slack, a card for Fluxer, JSON with the numbers for others. */
export async function sendSummary(url, summary, text, cover) {
  await post(url, text, { event: 'summary.weekly', text, summary }, cover);
}

/** POST news of its own (alerts.js): a milestone, a game at 100%, a sign-in about to end. */
export async function sendAlerts(url, alerts, text, cover) {
  await post(url, `${BRAND.name} · ${text}`, { event: 'alert', text, alerts }, cover);
}

/** A message that only says it arrived. */
export async function sendTest(url) {
  const text = `${BRAND.name} · Test message. Notifications work.`;
  await post(url, text, { event: 'test', text });
}

const DISCORD_MAX = 1900; // Discord refuses a message over 2000 characters

/** `text` in at most `max` characters: cut at the end of a line where one is near, and marked as cut. */
export function clip(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const line = cut.lastIndexOf('\n');
  return `${line > max / 2 ? cut.slice(0, line + 1) : cut}…`;
}

/** `text` in at most `max` bytes of UTF-8. */
function clipBytes(text, max) {
  let n = max;
  let out = clip(text, n);
  while (Buffer.byteLength(out) > max) { n = Math.floor(n * 0.9); out = clip(text, n); }
  return out;
}

/** A phone's title and message: "Vestigo · your week (…)\n12h over 5 days" is titled "Your week (…)". */
function titled(text) {
  const [head, ...rest] = text.replace(`${BRAND.name} · `, '').split('\n');
  return rest.length && head.length <= 120 ? { title: head[0].toUpperCase() + head.slice(1), message: rest.join('\n') } : { title: BRAND.name, message: [head, ...rest].join('\n') };
}

const JSON_TYPE = { 'Content-Type': 'application/json' };
/** The request a phone push service wants: [address, headers, body]. */
function pushRequest(to, text) {
  if (to.kind === 'telegram') return [`https://api.telegram.org/bot${to.token}/sendMessage`, JSON_TYPE, { chat_id: to.chat, text: clip(text, 4000), link_preview_options: { is_disabled: true } }];
  const { title, message } = titled(text);
  if (to.kind === 'gotify') return [`${to.url.replace(/\/+$/, '')}/message`, { ...JSON_TYPE, 'X-Gotify-Key': to.token }, { title, message, priority: 5 }];
  // (a tag is only sent when one is typed: without it Apprise sends to all of the key's services)
  if (to.kind === 'apprise') return [to.url.replace(/\/+$/, ''), { ...JSON_TYPE, Accept: 'application/json', ...(to.token ? { Authorization: `Basic ${Buffer.from(to.token).toString('base64')}` } : {}) }, { title, body: message, type: 'info', format: 'text', ...(to.chat ? { tag: to.chat } : {}) }];
  // ntfy takes JSON at the server's root, the topic in it (a title in a header would lose its accents);
  // a message over 4,096 bytes would arrive as a file
  const u = new URL(to.url);
  return [`${u.origin}/`, { ...JSON_TYPE, ...(to.token ? { Authorization: `Bearer ${to.token}` } : {}) }, { topic: decodeURIComponent(u.pathname.replace(/^\/+|\/+$/g, '')), title, message: clipBytes(message, 4000) }];
}
const PUSH_NAME = { ntfy: 'ntfy', gotify: 'Gotify', telegram: 'Telegram', apprise: 'Apprise' };

async function push(to, text) {
  const [url, headers, body] = pushRequest(to, text);
  const name = PUSH_NAME[to.kind];
  let res;
  try { res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(10_000) }); }
  // (never the address: Telegram's has the token in it)
  catch (e) { throw new Error(e?.name === 'TimeoutError' ? `${name} did not answer in time` : `${name} could not be reached`); }
  // (Apprise answers 204 for a key that has nothing saved, in versions before 1.0)
  if (res.ok && !(to.kind === 'apprise' && res.status === 204)) return;
  if (res.status >= 300 && res.status < 400) throw new Error(`${name} redirected (${res.status}); use the final address`);
  const why = to.kind === 'telegram'
    ? { 400: 'check the chat ID, and send your bot a message first', 401: 'the bot token is wrong', 403: 'the bot was blocked or never started: send it a message first', 404: 'the bot token is wrong' }
    : to.kind === 'apprise' ? { 204: 'nothing is saved under this key', 401: 'the login is wrong or missing', 403: 'this login may not send here, or a tag is needed', 404: 'nothing is saved under this key', 424: 'one of its services could not be reached, or no service has this tag' }
    : { 401: 'the token is wrong or missing', 403: 'this token may not send here', 404: 'check the address' };
  throw new Error(`${name} answered ${res.status}${why[res.status] ? `: ${why[res.status]}` : ''}`);
}

const PICTURE = 'https://raw.githubusercontent.com/cmgfender/playtracker/main/public/icon-512.png';
/** To a Fluxer channel. (20 seconds: it fetches the pictures before it answers) */
async function toFluxer(url, text, cards) {
  const { status, answer } = await fluxerSay(async (body) => {
    let res;
    try { res = await fetch(fluxerPost(fluxerLink(url)), { method: 'POST', headers: JSON_TYPE, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(20_000) }); }
    // (never the address: whoever has it can post with it)
    catch (e) { throw new Error(e?.name === 'TimeoutError' ? 'Fluxer did not answer in time' : 'Fluxer could not be reached'); }
    return { status: res.status, answer: res.ok ? null : await res.json().catch(() => null) };
  }, { cards, text: clip(text, DISCORD_MAX), title: titled(text).title, more: { username: BRAND.name, avatar_url: PICTURE } });
  if (status >= 200 && status < 300) return;
  if (status >= 300 && status < 400) throw new Error(`Fluxer redirected (${status}); copy the webhook’s link again`);
  throw new Error(fluxerProblem(status, answer) || `Fluxer answered ${status}`);
}

async function post(url, text, json, cover) {
  if (url.kind === 'fluxer') return toFluxer(url.url, text, newsCards(json, cover));
  if (typeof url === 'object') return push(url, text);
  if (isFluxer(url)) return toFluxer(url, text, newsCards(json, cover));
  let body;
  if (/discord(app)?\.com\/api\/webhooks/.test(url)) body = { content: clip(text, DISCORD_MAX), username: BRAND.name };
  else if (/hooks\.slack\.com/.test(url)) body = { text };
  else body = json;
  // SEC-6: a redirect is not followed (it could point the POST at a host inside the network)
  let res;
  try { res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(10_000) }); }
  // (never the address: whoever has a Discord or Slack one can post with it)
  catch (e) {
    if (/^https?:\/\/[^/?#]*@/i.test(url)) throw new Error('leave the username and password out of the webhook address');
    throw new Error(e?.name === 'TimeoutError' ? 'webhook did not answer in time' : 'webhook could not be reached');
  }
  if (res.status >= 300 && res.status < 400) throw new Error(`webhook redirected (${res.status}); use the final address`);
  if (!res.ok) throw new Error(`webhook responded ${res.status}`);
}
