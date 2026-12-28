// What every place Vestigo reports to shares: one careful POST, and errors in plain words.
import { addressProblem, baseUrl } from '../providers/address.js';

export class ReportError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, retryAfter?: number, unsure?: boolean, field?: string, page?: boolean }} [info] status: what our own API answers with;
   *   field: the box it is about, by its key, or 'address' or 'sign-in' for the one the service has for that;
   *   unsure: it may have arrived all the same (no answer, or one from something in between);
   *   page: a web page came back where an answer should be
   *   whole: the service itself is the trouble (away, or the sign-in), so nothing else would go either
   */
  constructor(message, { status = 502, retryAfter, unsure = false, field, page = false, whole = false } = {}) { super(message); this.name = 'ReportError'; this.status = status; this.retryAfter = retryAfter; this.unsure = unsure; this.field = field; this.page = page; this.whole = whole; }
}
/** Can this be about the one thing that was sent, so that others may still go? */
export const aboutOne = (err) => !(err?.whole || err?.unsure || err?.page || err?.field || err?.retryAfter);

/** The host of an address, for messages: a webhook's path is its password, so it is never repeated. */
export const hostOf = (url) => { try { return new URL(url).host; } catch { return 'the address'; } };

/** A typed address made whole, or a ReportError (400) that says what is wrong with it. example: what one looks like, for a public site. */
export function address(raw, example) {
  const problem = String(raw || '').trim() ? addressProblem(raw) : 'Add the address first';
  if (problem) throw new ReportError(example ? problem.replace(/http:\/\/192\S+$/, example) : problem, { status: 400, field: 'address' });
  return baseUrl(raw);
}

/**
 * One JSON request. Redirects are not followed (they could carry the token elsewhere), and a web
 * page in place of an answer (a sign-in page in front of the service) counts as a failure.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: unknown, name: string, fetch?: typeof fetch, timeout?: number, fine?: number[], raw?: boolean, also?: number[] }} opts
 *   fine: error answers the caller reads itself (null)
 *   raw: the body and the answer are plain text, not JSON
 *   also: other answers (404, 302, ...) that are no failure here; the result is then { status, data, etag }
 */
export async function request(url, { method = 'POST', headers = {}, body, name, fetch: f = globalThis.fetch, timeout = 20_000, fine = [], raw = false, also }) {
  let res; let text;
  try {
    res = await f(url, {
      method, redirect: 'manual', signal: AbortSignal.timeout(timeout),
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: raw ? String(body) : JSON.stringify(body) }),
    });
    // (an answer cut off halfway is no answer: read as empty, it would be taken for an empty note)
    text = await res.text();
  } catch (err) {
    const unsure = !/ECONNREFUSED|ENOTFOUND/.test(err?.cause?.code || '');
    throw new ReportError(err?.name === 'TimeoutError' ? `${name} at ${hostOf(url)} took too long to answer` : `Could not reach ${name} at ${hostOf(url)}`, { unsure, whole: true });
  }
  if (fine.includes(res.status)) return null;
  const data = () => { if (raw) return text; try { return text ? JSON.parse(text) : null; } catch { return text; } };
  if (also?.includes(res.status)) return { status: res.status, data: data(), etag: res.headers.get('etag') };
  if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') throw new ReportError(`${hostOf(url)} sent ${name}'s address somewhere else. Use the address it ends up at`, { whole: true });
  if (res.status === 401) throw new ReportError(`${name} turned down the sign-in`, { whole: true });
  if (res.status === 403) throw new ReportError(`${name} doesn’t allow that sign-in to do this`, { whole: true });
  if (res.status === 404) throw new ReportError(`${name} was not found at that address`);
  if (res.status === 429) throw new ReportError(`${name} asked to slow down`, { whole: true, retryAfter: Number(res.headers.get('retry-after')) || undefined });
  if (!res.ok) throw new ReportError(`${name} answered with an error (${res.status})`, { unsure: res.status >= 500 && res.status !== 503, whole: res.status === 503 });
  if (/text\/html/i.test(res.headers.get('content-type') || '')) throw new ReportError(`${hostOf(url)} answered with a web page, not ${name}. A sign-in page may be in front of it`, { page: true });
  return also ? { status: res.status, data: data(), etag: res.headers.get('etag') } : data();
}

/**
 * One row at a time: the keys `one` finished (it answers false to leave a row for later). One the service
 * won't take is noted on the row (refused) and the others still go, unless three in a row are turned down
 * or the service itself is the trouble. It throws only when nothing went.
 */
export async function each(rows, one) {
  const done = []; let failed = null; let inRow = 0;
  for (const r of rows) {
    try { if (await one(r) !== false) done.push(r.key); inRow = 0; } catch (err) {
      r.refused = err;
      if (!failed || !aboutOne(err)) failed = err;
      if (!aboutOne(err) || ++inRow === 3) break;
    }
  }
  if (failed && !done.length) throw failed;
  return done;
}

/**
 * When a session (`s`) started and ended, for a service that keeps no play without a time. Play you logged
 * for a day and no time of it goes where it stands in that day, around noon (also from a file of yours); synced play without its times stays out.
 */
export const START = "COALESCE(s.started_at, CASE WHEN s.source <> 'sync' AND s.basis = 'steam-day' THEN s.window_start END)";
export const END = "COALESCE(s.ended_at, CASE WHEN s.source <> 'sync' AND s.basis = 'steam-day' THEN s.window_end END)";
