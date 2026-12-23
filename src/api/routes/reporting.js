// Reporting to other services (services/reporting.js).
import { ReportError } from '../../reporting/common.js';
import { HttpError } from '../../util.js';

/** Registers this file's routes on r. */
export function register(r, app) {
  const { reporting } = app;
  const plain = (err) => { if (err instanceof ReportError) throw new HttpError(err.status, err.message, err.field ? { field: err.field } : undefined); throw err; };
  const run = (fn) => { try { const v = fn(); return typeof v?.then === 'function' ? v.catch(plain) : v; } catch (err) { return plain(err); } };
  const STATUS = '{ id, label, about, site, notes, snapshot (true: one state, not a list of games), unit (what a row is: game, session), offer, fields: [{ key, label, secret, set, value (never a secret one), placeholder, help }], configured, on, where, pending (rows a send would carry), unmatched (games left out for want of an IGDB match), last: { at, ok, sent, passed? (rows the service has no place for), titles?, error? }, busy }';

  r.get('/api/v1/reporting', () => run(() => reporting.list()), { summary: 'The services Vestigo can report what you play to, and how each is doing', returns: `[${STATUS}]` });
  r.put('/api/v1/reporting/:id', (c) => run(() => {
    const st = reporting.configure(c.params.id, c.body || {});
    if (st.on && st.pending) reporting.kick(0);
    return st;
  }), {
    summary: 'Set up a service and turn sending on or off. A saved secret left out is kept, unless the address changes',
    body: '{ config?: { <field key>: value }, on?: boolean, start?: all|now (now: leave out everything so far) }', returns: STATUS,
  });
  r.post('/api/v1/reporting/:id/test', (c) => run(() => reporting.test(c.params.id, c.body?.config || null)), {
    summary: 'Try the saved details, or the ones sent. Saves nothing', body: '{ config? }', returns: '{ ok, where, message }',
  });
  r.post('/api/v1/reporting/:id/send', (c) => run(async () => {
    await reporting.send(c.params.id, { all: c.query.all === 'true' || c.query.all === '1' });
    return reporting.status(c.params.id);
  }), { summary: 'Send what changed now (?all=true: also what was sent before, except what the service would add twice)', query: { all: 'true to send everything again' }, returns: STATUS });
  r.delete('/api/v1/reporting/:id', (c) => run(() => { reporting.remove(c.params.id); return reporting.status(c.params.id); }), {
    summary: 'Stop reporting to a service and forget its sign-in. What it already has stays there', returns: STATUS,
  });
}
