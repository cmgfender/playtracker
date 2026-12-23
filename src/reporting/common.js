// What every place Vestigo reports to shares: one careful POST, and errors in plain words.
import { addressProblem, baseUrl } from '../providers/address.js';

export class ReportError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, retryAfter?: number, unsure?: boolean }} [info] status: what our own API answers with;
   *   unsure: it may have arrived all the same (no answer, or one from something in between)
   */
  constructor(message, { status = 502, retryAfter, unsure = false } = {}) { super(message); this.name = 'ReportError'; this.status = status; this.retryAfter = retryAfter; this.unsure = unsure; }
}

/** The host of an address, for messages: a webhook's path is its password, so it is never repeated. */
export const hostOf = (url) => { try { return new URL(url).host; } catch { return 'the address'; } };

/** A typed address made whole, or a ReportError (400) that says what is wrong with it. */
export function address(raw) {
  const problem = String(raw || '').trim() ? addressProblem(raw) : 'Add the address first';
  if (problem) throw new ReportError(problem, { status: 400 });
  return baseUrl(raw);
}

/**
 * One JSON request. Redirects are not followed (they could carry the token elsewhere), and a web
 * page in place of an answer (a sign-in page in front of the service) counts as a failure.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: unknown, name: string, fetch?: typeof fetch, timeout?: number, fine?: number[] }} opts  fine: error answers the caller reads itself (null)
 */
export async function request(url, { method = 'POST', headers = {}, body, name, fetch: f = globalThis.fetch, timeout = 20_000, fine = [] }) {
  let res;
  try {
    res = await f(url, {
      method, redirect: 'manual', signal: AbortSignal.timeout(timeout),
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (err) {
    const unsure = !/ECONNREFUSED|ENOTFOUND/.test(err?.cause?.code || '');
    throw new ReportError(err?.name === 'TimeoutError' ? `${name} at ${hostOf(url)} took too long to answer` : `Could not reach ${name} at ${hostOf(url)}`, { unsure });
  }
  const text = await res.text().catch(() => '');
  if (fine.includes(res.status)) return null;
  if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') throw new ReportError(`${hostOf(url)} sent ${name}'s address somewhere else. Use the address it ends up at`);
  if (res.status === 401) throw new ReportError(`${name} turned down the sign-in`);
  if (res.status === 403) throw new ReportError(`${name} doesn’t allow that sign-in to do this`);
  if (res.status === 404) throw new ReportError(`${name} was not found at that address`);
  if (res.status === 429) throw new ReportError(`${name} asked to slow down`, { retryAfter: Number(res.headers.get('retry-after')) || undefined });
  if (!res.ok) throw new ReportError(`${name} answered with an error (${res.status})`, { unsure: res.status >= 500 && res.status !== 503 });
  if (/text\/html/i.test(res.headers.get('content-type') || '')) throw new ReportError(`${hostOf(url)} answered with a web page, not ${name}. A sign-in page may be in front of it`);
  try { return text ? JSON.parse(text) : null; } catch { return text; }
}
