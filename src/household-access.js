// A phone checks a route the owner already runs. The server never fetches a
// supplied URL. The test contains no membership grant, household name or cookie.
import { randomBytes } from 'node:crypto';
import { env } from './env.js';
import { HttpError } from './util.js';

const lifetime = 10 * 60_000;
const badAddress = 'Use the HTTPS address only, such as https://games.example.org. Leave out paths, passwords and invitation codes.';
function address(input) {
  if (typeof input !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/?$/i.test(input.trim())) throw new HttpError(400,badAddress);
  let url;
  try { url = new URL(input.trim()); } catch { throw new HttpError(400,badAddress); }
  const host = url.hostname;
  if (host.length>253 || !host.includes('.') || /(^|\.)localhost$/.test(host) || /^(127\.|0\.)/.test(host) ||
      host.split('.').some(s=>!s || s.length>63 || s.startsWith('-') || s.endsWith('-'))) throw new HttpError(400,badAddress);
  return url.origin;
}

// Only the owner device that started a check can use its result. Nothing
// survives a restart or restoration onto a different network.
export class HouseholdAccess {
  checked(device) {
    const saved=this.saved;
    return saved?.device===device && saved.until>Date.now() ? saved.origin : null;
  }

  view(device) {
    return { address:this.checked(device), secureCookie:env('SECURE_COOKIE')==='true', trustProxy:env('TRUST_PROXY')==='true' };
  }

  start(device, input) {
    const origin=address(input);
    const id=randomBytes(18).toString('base64url');
    this.pending={device,origin,id,expires:Date.now()+lifetime,attempts:0};
    return {origin,id};
  }

  answer(req, id) {
    const p=this.pending;
    if (!p || p.id!==id || p.expires<=Date.now()) throw new HttpError(410,'Check ended. Start a new check on the original device.');
    if (req.headers.origin!==p.origin || req.headers.host!==new URL(p.origin).host) {
      throw new HttpError(400,'This is a different address. Check the address and have your proxy preserve the original Host.');
    }
    p.code ??= String(100000 + randomBytes(4).readUInt32BE() % 900000);
    return { code:p.code };
  }

  finish(device, id, code) {
    const p=this.pending;
    if (!p || p.device!==device || p.id!==id || p.expires<=Date.now()) throw new HttpError(410,'Check ended. Start a new check on this device.');
    if (!p.code) throw new HttpError(400,'Open the test link on your phone first.');
    if (code!==p.code) {
      if (++p.attempts>=5) this.pending=null;
      throw new HttpError(400,this.pending?'Enter the six digits shown on your phone.':'Start a new check to try again.');
    }
    this.pending=null;
    this.saved={device,origin:p.origin,until:Date.now()+24*60*60_000};
    return { address:p.origin };
  }

  forget() {
    this.pending=this.saved=null;
    return {ok:true};
  }
}
