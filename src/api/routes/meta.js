// Health, platforms and signing in to Vestigo itself.
import { env } from '../../env.js';
import { BRAND } from '../../brand.js';
import { providers, providerInfo } from '../../providers/index.js';
import { HttpError } from '../../util.js';
import { zoneName } from '../../timezone.js';

/** Registers this file's routes on r, in the order they have always had. */
export function register(r, app, ctx) {
  const { auth, version, revision, runtime, offered, signIns } = ctx;

  // ---------- meta ----------
  r.get('/api/v1/health', () => ({ ok: true, app: BRAND.id, runtime, version, revision, time: Date.now(), tz: zoneName() }), { summary: 'Health check', public: true });
  r.get('/api/v1/platforms', () => providerInfo(offered, { onDevice: runtime === 'ios' }), { summary: 'Supported platforms and their credential fields' });
  r.get('/api/v1/platforms/:id/sign-in', (c) => {
    const p = providers[c.params.id];
    if (!p?.signInUrl) throw new HttpError(404, 'This platform has no sign-in link');
    return p.signInUrl(Date.now(), signIns, c.query.for);
  }, { summary: 'A sign-in link for a platform account (Nintendo): open it, sign in, and paste the link it ends on into the account\'s sign-in field', query: { for: 'parental: the second Nintendo sign-in, for older days (Parental Controls app)' }, returns: '{ url, expires_at }' });

  // ---------- auth ----------
  // password_env (the variable that sets the password) is configuration detail: signed-in callers only
  r.get('/api/v1/auth/status', (c) => ({
    auth_enabled: auth.enabled(), authenticated: c.auth.ok, via: c.auth.via, password_source: auth.passwordSource(), runtime,
    ...(c.auth.ok ? { password_env: auth.passwordEnv() } : {}),
    // Distinguish a rejected browser session from a first visit. Never
    // report a credential or whether it once existed in the database.
    ...(!c.auth.ok && !c.auth.via && c.cookies?.[BRAND.cookie] ? { session_ended: true } : {}),
  }), { summary: 'Auth status', public: true });
  // failed logins per client address: after 5 within 15 minutes, wait (grows up to 15 minutes)
  const failures = new Map();
  // behind a reverse proxy (VESTIGO_TRUST_PROXY=true) every request comes from the proxy: wrong
  // passwords are counted per address the proxy saw, the last one it added to X-Forwarded-For (the
  // ones before it are whatever the client claimed). Off by default: without a proxy in front, the
  // header is the client's own word, and trusting it would let anyone dodge the count.
  const behindProxy = env('TRUST_PROXY') === 'true';
  const clientAddress = (req) => {
    const fwd = behindProxy ? String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean).at(-1) : null;
    return fwd || req.socket?.remoteAddress || '?';
  };
  /** Refuses a wrong password, and any password while its sender has to wait. */
  const checkPassword = (c, pw, wrong) => {
    const ip = clientAddress(c.req);
    const now = Date.now();
    const f = failures.get(ip);
    if (f && f.blockedUntil > now) throw new HttpError(429, `Too many attempts - try again in ${Math.ceil((f.blockedUntil - now) / 1000)}s`);
    if (pw.length > 1024 || !auth.checkPassword(pw)) {
      const rec = f && now - f.first < 15 * 60_000 ? f : { first: now, count: 0, blockedUntil: 0 };
      rec.count++;
      if (rec.count >= 5) rec.blockedUntil = now + Math.min(15 * 60_000, 30_000 * 2 ** (rec.count - 5));
      failures.delete(ip); // re-added last: the oldest are the ones let go when there are too many
      failures.set(ip, rec);
      for (const k of failures.keys()) { if (failures.size <= 10_000) break; failures.delete(k); }
      throw new HttpError(401, wrong);
    }
    failures.delete(ip);
  };
  r.post('/api/v1/auth/login', (c) => {
    if (!auth.enabled()) return { ok: true };
    checkPassword(c, typeof c.body.password === 'string' ? c.body.password : '', 'Wrong password');
    const s = auth.createLoginSession();
    c.setCookie(BRAND.cookie, s.token, s.maxAge);
    return { ok: true };
  }, { summary: 'Log in (sets a cookie)', body: '{ password }', public: true });
  r.post('/api/v1/auth/logout', (c) => {
    auth.destroyLoginSession(c.cookies[BRAND.cookie]);
    c.setCookie(BRAND.cookie, '', 0);
    return { ok: true };
  }, { summary: 'Log out', public: true });
  r.put('/api/v1/auth/password', (c) => {
    for (const k of ['current', 'password']) if (c.body[k] != null && typeof c.body[k] !== 'string') throw new HttpError(400, `${k} must be a string`);
    if (auth.enabled()) checkPassword(c, c.body.current || '', 'Current password is wrong');
    const revoked = auth.setPassword(c.body.password ? String(c.body.password) : '');
    if (c.body.password) {
      const s = auth.createLoginSession();
      c.setCookie(BRAND.cookie, s.token, s.maxAge);
    }
    return { ok: true, auth_enabled: auth.enabled(), tokens_revoked: revoked };
  }, { summary: 'Set, change or remove (empty) the UI password. Signs out every other session and revokes the tokens that can make changes (read-only ones, such as a paired TV, keep working)', body: '{ current?, password }', returns: '{ ok, auth_enabled, tokens_revoked }' });
}
