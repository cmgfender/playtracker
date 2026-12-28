// @ts-check
/** @typedef {{ status?: number, auth?: boolean, rateLimited?: boolean, retryAfter?: number, resetAt?: number, field?: string }} ProviderErrorInfo */

export class ProviderError extends Error {
  /** @param {string} message @param {ProviderErrorInfo} [info] */
  constructor(message, { status, auth = false, rateLimited = false, retryAfter, resetAt, field } = {}) {
    super(message);
    /** no more retries: the caller gives up now */
    this.final = false;
    /** a network's temporary block (403 page), not a credentials problem */
    this.blocked = false;
    /** cut short because the caller's own time ran out: says nothing about the platform */
    this.outOfTime = false;
    /** Steam refused the Web API key itself (wrong, revoked or missing) */
    this.badKey = false;
    this.name = 'ProviderError';
    this.status = status;
    this.auth = auth;
    this.rateLimited = rateLimited;
    this.retryAfter = retryAfter;
    /** the account field the platform turned down, when it is clear which one */
    this.field = field;
    this.resetAt = resetAt;
  }
}

/** Did the platform itself fail to answer (turned away, down, no connection, an empty reply)? That says nothing about the game asked for. */
export const noAnswer = (err) => err instanceof ProviderError && !!(err.blocked || err.rateLimited || !err.status || err.status >= 500);

const SECRET_PARAM = /^(y|key|.*(api_?key|token|secret|password))$/i;
const SECRET_HEADER = /^(authorization|x-authorization|cookie|.*(key|token|secret))$/i;

/**
 * Takes the request's own keys out of a text. Some platforms take the key in the address, and an error
 * page can repeat the address it was asked for: that text goes into the sync log and notifications.
 * @param {string} url @param {RequestInit['headers']} [headers] @returns {(text: string) => string}
 */
export function keyHider(url, headers) {
  const found = [];
  for (const part of new URL(url).search.slice(1).split('&')) {
    const at = part.indexOf('=');
    if (at < 0 || !SECRET_PARAM.test(part.slice(0, at))) continue;
    const raw = part.slice(at + 1);
    found.push(raw, new URLSearchParams(part).values().next().value);
  }
  for (const [name, value] of headers ? new Headers(headers) : []) {
    if (SECRET_HEADER.test(name)) found.push(value, value.replace(/^\w+ /, ''));
  }
  // (a very short value would blank out ordinary words)
  const keys = [...new Set(found)].filter((k) => k && k.length >= 6).sort((a, b) => b.length - a.length);
  return (text) => keys.reduce((t, k) => t.replaceAll(k, '…'), String(text ?? ''));
}

// (a field's name is short: without a limit, one long piece of text naming these over and over held the server for seconds)
const SECRET_FIELD = /"([^"]{0,60}(token|secret|password|npsso|session|cookie|key)[^"]{0,60})"\s*:\s*"[^"]*"?/gi;

/**
 * A reply cut off mid-way is quoted in the error, which goes to the sync log and notifications: a
 * sign-in reply's own token ("access_token": "…") must not go with it.
 * @param {string} text
 */
export const hideReplySecrets = (text) => String(text ?? '').replace(SECRET_FIELD, '"$1":"…"');

/**
 * fetch + JSON with timeout, retries on 429/5xx (honouring Retry-After), readable errors,
 * and an optional `onResult` hook used for per-account API usage accounting.
 */
/**
 * @param {string} url
 * @param {RequestInit & { raw?: boolean }} [opts]
 * `leftMs` says how long the caller can still wait (the iPhone app in the background): the request
 * ends by then, is not retried past it, and its error carries `outOfTime`.
 * @param {{ retries?: number, timeoutMs?: number, onResult?: (r: object) => void, maxRetryWaitS?: number, bodyStatus?: (data: unknown) => number, leftMs?: () => number }} [how]
 */
export async function httpJson(url, opts = {}, { retries = 2, timeoutMs = 30_000, onResult, maxRetryWaitS = 30, bodyStatus, leftMs = () => Infinity } = {}) {
  let lastErr;
  const host = new URL(url).host;
  const hide = keyHider(url, opts.headers);
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const waitMs = Math.max(0, Math.min(timeoutMs, leftMs()));
    const timer = setTimeout(() => ctrl.abort(), waitMs);
    const t0 = Date.now();
    try {
      const res = await fetch(url, { ...opts, signal: ctrl.signal, redirect: opts.redirect || 'follow' });
      let rateLimited = res.status === 429;
      const rate = rateHeaders(res.headers);
      if (opts.raw) {
        onResult?.({ url, host, status: res.status, ms: Date.now() - t0, ok: res.status < 400, rateLimited, rate });
        return res;
      }
      const text = await readText(res, host);
      // Some providers return a successful HTTP response with a failed operation
      // inside it. Count it once and use the normal retry, quota and sign-in paths.
      let status = res.status;
      let data;
      if (res.ok) {
        try { data = text ? JSON.parse(text) : null; } catch { /* reported after accounting below */ }
        if (bodyStatus && data !== undefined) {
          const code = bodyStatus(data);
          if (code >= 400 && code <= 599) status = code;
          rateLimited = status === 429;
        }
      }
      // some APIs (OpenXBL) put the quota reset in the 429 body instead of a header
      const header = retryAfterSeconds(res.headers.get('retry-after'));
      if (rateLimited && !rate.resetAt) rate.resetAt = bodyResetAt(text) || (header ? Date.now() + header * 1000 : null);
      onResult?.({ url, host, status, ms: Date.now() - t0, ok: res.ok && status < 400, rateLimited, rate });
      if (rateLimited || status >= 500) {
        const retryAfter = header || (rateLimited && rate.resetAt ? Math.ceil((rate.resetAt - Date.now()) / 1000) : 0) || 2 ** attempt * 2;
        // what a failing server says for itself ("Maintenance", a gateway's page title) is the first thing worth knowing
        const said = rateLimited ? '' : readableBody(hide(text), res.headers.get('content-type'), 100);
        lastErr = new ProviderError(`${host} responded ${status}${rateLimited ? ' (rate limited)' : ''}${said ? `: ${said}` : ''}`, { status, rateLimited, retryAfter, resetAt: rate.resetAt });
        // a 429 without a short Retry-After means a quota is used up: retrying now only burns more of it
        if (rateLimited && !header) { lastErr.final = true; throw lastErr; }
        if (attempt < retries && retryAfter <= maxRetryWaitS && retryAfter * 1000 < leftMs()) { await sleep(retryAfter * 1000); continue; }
        lastErr.final = true; // waited enough, or told to wait longer than we will: stop here
        throw lastErr;
      }
      if (!res.ok || status >= 400) throw httpError(host, status, hide(text), res.headers.get('content-type'));
      if (data === undefined) {
        throw new ProviderError(`${host} returned invalid JSON: ${readableBody(hideReplySecrets(hide(text)), res.headers.get('content-type'), 120)}`, { status });
      }
      return data;
    } catch (err) {
      if (err instanceof ProviderError && (err.final || !(err.rateLimited || err.status >= 500))) throw err;
      if (err.name === 'AbortError') {
        onResult?.({ url, host, status: 0, ms: Date.now() - t0, ok: false, rateLimited: false });
        lastErr = new ProviderError(`Request to ${host} timed out after ${Math.round(waitMs / 100) / 10}s`);
        if (waitMs < timeoutMs) { lastErr.outOfTime = true; throw lastErr; }
      } else if (!(err instanceof ProviderError)) {
        onResult?.({ url, host, status: 0, ms: Date.now() - t0, ok: false, rateLimited: false });
        lastErr = new ProviderError(`Network error talking to ${host}: ${err.cause?.code || hide(err.message)}`);
      } else lastErr = err;
      if (attempt < retries && !lastErr.rateLimited && 2 ** attempt * 1000 < leftMs()) { await sleep(2 ** attempt * 1000); continue; }
      if (attempt < retries && lastErr.rateLimited && (lastErr.retryAfter || 0) <= maxRetryWaitS && (lastErr.retryAfter || 2) * 1000 < leftMs()) { await sleep((lastErr.retryAfter || 2) * 1000); continue; }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

// no platform answer comes near this: a response past it is a fault (or a proxy's endless page),
// and reading it whole could take the server's memory with it
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

/** The body as text, refused past MAX_RESPONSE_BYTES (streamed where the fetch can stream). */
export async function readText(res, host, max = MAX_RESPONSE_BYTES) {
  const tooBig = () => new ProviderError(`${host} sent more than ${Math.round(max / 1048576)} MB: not read`, { status: res.status });
  if (Number(res.headers?.get?.('content-length')) > max) { try { await res.body?.cancel?.(); } catch { /* already gone */ } throw tooBig(); }
  const reader = res.body?.getReader?.();
  if (!reader) return res.text(); // (a fetch without streams, as on iPhone: its own limits apply)
  const dec = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch { /* already gone */ } throw tooBig(); }
    text += dec.decode(value, { stream: true });
  }
  return text + dec.decode();
}

/** @type {[RegExp, string][]} */
const PLATFORM_HOSTS = [[/playstation|sony|psn/i, 'PlayStation Network'], [/xbl\.io|xboxlive|xbox/i, 'Xbox'], [/steam/i, 'Steam']];
const platformOf = (host) => PLATFORM_HOSTS.find(([re]) => re.test(host))?.[1] || null;
const HTML = /^\s*<(!doctype|html|head|body|title|h1)\b/i;

/**
 * A response body as one short readable line: an error page's title or heading, a JSON error's
 * message, or the text with tags stripped. Never raw markup.
 */
export function readableBody(text, type = '', max = 200) {
  const t = String(text || '');
  if (!t.trim()) return '';
  let out;
  if (/html/i.test(type || '') || HTML.test(t)) {
    const pick = (re) => t.match(re)?.[1]?.replace(/<[^>]*>/g, ' ');
    const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i) || pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    out = title || t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');
    out = out.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  } else {
    try {
      const b = JSON.parse(t);
      const e = b?.error;
      out = (typeof e === 'object' && e ? e.message || e.description || e.code : e) || b?.message || b?.error_description || b?.detail || b?.title || t;
      if (typeof out !== 'string') out = JSON.stringify(out);
    } catch { out = t; }
  }
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/**
 * The error for a failed (non-429, non-5xx) response. A 401, or a 403 from the API itself, is a
 * credentials / privacy problem. A 403 that is a web page (Akamai's "Access Denied", a Cloudflare
 * challenge) comes from the platform's edge network: a temporary block, not the account's fault.
 */
export function httpError(host, status, text, type = '') {
  const body = readableBody(text, type);
  const page = /html/i.test(type || '') || HTML.test(String(text || ''));
  const name = platformOf(host);
  // Steam answers a wrong, revoked or missing Web API key with a bare 401 or 403 page ("Access is
  // denied. Retrying will not help. Please verify your key= parameter."): the key, not a block
  if ((status === 401 || status === 403) && name === 'Steam' && /verify your\s*(<[^>]*>\s*)*key/i.test(String(text || ''))) {
    const err = new ProviderError(`Steam did not accept this Web API key (${status}). Check the key at https://steamcommunity.com/dev/apikey and paste it again`, { status, auth: true, field: 'api_key' });
    err.badKey = true;
    return err;
  }
  if (status === 403 && page) {
    const err = new ProviderError(`${name || host} refused the request (403${body ? ` ${body}` : ''}) - a temporary block by its network, not a credentials problem; it is retried on the next check`, { status });
    err.blocked = true;
    return err;
  }
  if (status === 401 && /(^|\.)xbl\.io$/i.test(host)) {
    return new ProviderError(`OpenXBL did not accept this key (${status}). Copy the key again from your profile page at https://xbl.io and paste it here`, { status, auth: true, field: 'api_key' });
  }
  const auth = status === 401 || status === 403;
  return new ProviderError(`${host} responded ${status}${auth ? ' (check credentials / privacy settings)' : ''}${body ? `: ${body}` : ''}`, { status, auth });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Retry-After as seconds: a number, or an HTTP date. 0 when absent or unreadable. */
export function retryAfterSeconds(v, now = Date.now()) {
  if (v == null || v === '') return 0;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(0, n);
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.max(1, Math.ceil((d - now) / 1000)) : 0;
}

/** Reset time from a JSON rate-limit body: { resetAt: ISO | epoch } or { retryAfter: seconds }. */
export function bodyResetAt(text, now = Date.now()) {
  try {
    const body = JSON.parse(text);
    const b = Number(body?.code) === 429 && body?.content && typeof body.content === 'object' ? { ...body, ...body.content } : body;
    const r = b?.resetAt ?? b?.reset_at ?? b?.error?.resetAt;
    if (r != null) {
      const t = typeof r === 'number' ? (r > 1e12 ? r : r * 1000) : Date.parse(r);
      if (Number.isFinite(t) && t > now) return t;
    }
    const after = Number(b?.retryAfter ?? b?.retry_after);
    if (Number.isFinite(after) && after > 0) return now + after * 1000;
  } catch { /* not JSON */ }
  return null;
}

/**
 * Quota headers (X-RateLimit-* / RateLimit-*), as OpenXBL and many APIs send them. The reset
 * may be epoch seconds, epoch ms or seconds from now. Fields are null when absent.
 */
export function rateHeaders(headers, now = Date.now()) {
  const get = (k) => headers.get(`x-ratelimit-${k}`) ?? headers.get(`ratelimit-${k}`);
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const limit = num(get('limit'));
  const remaining = num(get('remaining'));
  const reset = num(get('reset'));
  const resetAt = reset == null ? null : reset > 1e12 ? reset : reset > 1e9 ? reset * 1000 : now + reset * 1000;
  return { limit, remaining, resetAt };
}

/** Simple spacing limiter: at most one call every `ms` per key. */
export function spacer(ms) {
  let next = 0;
  let waiting = 0;
  return async () => {
    const now = Date.now();
    // ENGINE-5: a clock stepped back (NTP, a resumed VM) left `next` an hour ahead, and every call
    // slept that hour. No more than the queue ahead can ever be owed: anything beyond is the clock
    // A timer can fire one tick early. Dropping the entire debt then
    // allowed the next two calls to run back to back.
    const wait = Math.min(ms * (waiting + 1), Math.max(0, next - now));
    next = now + wait + ms;
    if (wait) { waiting++; try { await sleep(wait); } finally { waiting--; } }
  };
}
