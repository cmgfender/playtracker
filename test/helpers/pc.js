// A message as the helper on a PC signs it (see identifyPc in src/auth.js), and the check of its answer.
import { createHash, createHmac } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const mac = (k, ...parts) => createHmac('sha256', k).update(['v1', ...parts].join('\n')).digest('hex');
let last = 0;
export const nextNumber = () => (last = Math.max(Date.now(), last + 1));

/** The header for one message: `n` its number, `body` its text. */
export function signature(token, body, n = nextNumber()) {
  const k = sha(token);
  return `Vestigo1 ${sha(`id:${k}`).slice(0, 16)}:${n}:${sha(body)}:${mac(k, 'POST', '/api/v1/galaxy/report', n, sha(body))}`;
}

/** Sends `body` signed. `genuine`: the answer carries Vestigo's own signature. */
export async function sendPc(base, token, body, { n = nextNumber(), auth = null, as = null } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const r = await fetch(`${base}/api/v1/galaxy/report`, { method: 'POST', headers: { Authorization: auth ?? signature(token, text, n), 'Content-Type': 'application/json' }, body: as ?? text });
  const answer = await r.text(); let json = null; try { json = JSON.parse(answer); } catch { /* a page */ }
  return { status: r.status, body: json, text: answer, genuine: r.headers.get('x-vestigo-signature') === mac(sha(token), 'answer', n, r.status, sha(answer)) };
}
