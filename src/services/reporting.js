// Reporting to other services (src/reporting/): who is set up, what each was sent, and when to send.
//
// Only what changed goes: reports_sent remembers a signature per row and target. The server sends a
// minute after a sync that changed something, and looks again every half hour for changes made by
// hand. The iPhone sends straight after a sync, while iOS still lets it run. A failure is tried
// again with growing gaps, and never holds up or fails a sync. What a service turns down holds up no
// other game: the rest goes on, and next time what was turned down goes last.
import { targets as ALL } from '../reporting/index.js';
import { ReportError, aboutOne } from '../reporting/common.js';
import { unmemoized } from './stats.js';
import { tx } from '../db.js';

const MIN = 60_000;
/** A field's name inside a sentence ("API key" keeps its capitals). */
const inside = (label) => (/^[A-Z]{2}/.test(label) ? label : label[0].toLowerCase() + label.slice(1));

// Boxes about what is written there, not about where it goes: another choice in one keeps the saved token.
// (a box not named here counts as a new place)
const DETAILS = new Set(['tags', 'tag', 'visibility', 'status', 'folder', 'room', 'habit', 'when', 'platform', 'organization']);

export class Reporting {
  constructor({ db, settings, log = null, fetch: f = undefined, runtime = 'server', targets = ALL, playing = () => [] }) {
    Object.assign(this, { db, settings, log, fetch: f, runtime, playing });
    this.targets = targets.filter((t) => runtime !== 'ios' || t.onPhone);
    this.sending = new Map(); // id -> the send under way
    this.retry = new Map();   // id -> { failures, at }
    this.late = new Map();    // id -> keys turned down last time
    this.stopped = false;
  }

  get busy() { return this.sending.size > 0; }

  target(id) {
    const t = this.targets.find((x) => x.id === id);
    if (!t) throw new ReportError('Vestigo can’t report to that', { status: 404 });
    return t;
  }

  /** { config, on } as saved, or null. */
  saved(id) { return this.settings.get('reporting')?.[id] || null; }
  #save(id, value) {
    const all = { ...(this.settings.get('reporting') || {}) };
    if (value) all[id] = value; else delete all[id];
    this.settings.set({ reporting: all });
  }
  // (what was sent and when is bookkeeping no cached answer reads, so noting it keeps them all)
  #last(id, value) {
    const all = { ...(this.settings.get('reporting_last') || {}) };
    if (value) all[id] = value; else delete all[id];
    unmemoized(this.db, this.db.prepare("INSERT INTO settings(key, value) VALUES ('reporting_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(all)));
    this.settings.cache = null;
  }

  /** What to try: the typed config, with a saved secret filled in only when it is for the same place. */
  #config(t, given) {
    const had = this.saved(t.id)?.config;
    if (!given) {
      if (!had) throw new ReportError(`Set up ${t.label} first`, { status: 400 });
      return had;
    }
    const typed = {};
    for (const f of t.fields) if (given[f.key] != null) typed[f.key] = String(given[f.key]).trim();
    const open = t.fields.filter((f) => !f.secret && !DETAILS.has(f.key));
    const next = { ...typed };
    for (const f of t.fields) {
      if (next[f.key]) continue;
      if (f.secret && had?.[f.key]) next[f.key] = had[f.key];
      else if (!f.optional) throw new ReportError(`Add ${/^The |^Your /.test(f.label) ? '' : 'the '}${inside(f.label)}`, { status: 400, field: f.key });
    }
    const whole = t.check(next);
    // SEC: a saved token goes only to the server it was saved for
    const moved = had && open.some((f) => (whole[f.key] || '') !== (had[f.key] || ''));
    const kept = t.fields.find((f) => f.secret && !typed[f.key] && had?.[f.key]);
    // (a place that gives out its own token is asked for a new one instead)
    if (moved && kept && t.pairs) return t.check({ ...next, [kept.key]: '' });
    if (moved && kept) throw new ReportError(`Type the ${inside(kept.label)} again for the new address`, { status: 400, field: kept.key });
    return whole;
  }

  #pending(t, config, { all = false, whole = false } = {}) {
    const sent = new Map(this.db.prepare('SELECT key, sig FROM reports_sent WHERE target = ?').all(t.id).map((r) => [r.key, r.sig]));
    const { rows, unmatched = 0 } = t.rows({ db: this.db, settings: this.settings, config, playing: this.playing, runtime: this.runtime, all: whole });
    // (one that left and never got an answer: what the service has now is not known, so it goes again,
    // also when it is back to what was sent before)
    const open = new Set(this.db.prepare('SELECT key FROM reports_sent WHERE target = ?').all(`${t.id}:trying`).map((r) => r.key));
    return { unmatched, rows: rows.filter((r) => (r.once ? !sent.has(r.key) : all || sent.get(r.key) !== r.sig || open.has(r.key))).map((r) => ({ ...r, was: sent.get(r.key) })) };
  }
  /** Forget what a target was sent, and what left without an answer, unless it must stay known (keep). */
  #forget(t) { if (!t.keep) this.db.prepare('DELETE FROM reports_sent WHERE target IN (?, ?)').run(t.id, `${t.id}:trying`); }
  /** A target of posts others see starts here: what is finished by now never goes, and neither does an older finish. */
  #begin(t, config) {
    this.#mark(t.id, [...this.#pending(t, config, { whole: true }).rows, { key: 'since', sig: String(Date.now()) }], Date.now());
  }
  #mark(id, rows, at) {
    const put = this.db.prepare('INSERT INTO reports_sent(target, key, sig, sent_at) VALUES (?, ?, ?, ?) ON CONFLICT(target, key) DO UPDATE SET sig = excluded.sig, sent_at = excluded.sent_at');
    tx(this.db, () => { for (const r of rows) unmemoized(this.db, put.run(id, r.key, r.sig, at)); });
  }

  status(id) {
    const t = this.target(id);
    const s = this.saved(id);
    let waiting = null;
    if (s) try { const p = this.#pending(t, s.config); waiting = { pending: p.rows.length, unmatched: p.unmatched }; } catch { /* shown as unknown */ }
    return {
      id, label: t.label, about: t.about, site: t.site, notes: t.notes || [], snapshot: !!t.snapshot, unit: t.unit || 'game', offer: t.offer || '',
      fields: t.fields.map((f) => ({ ...f, secret: !!f.secret, set: !!s?.config[f.key], value: f.secret ? '' : s?.config[f.key] || '' })),
      configured: !!s, on: !!s?.on, where: s ? t.where(s.config) : '',
      pending: waiting?.pending ?? null, unmatched: waiting?.unmatched ?? 0,
      last: this.settings.get('reporting_last')?.[id] || null, busy: this.sending.has(id),
    };
  }
  list() { return this.targets.map((t) => this.status(t.id)); }

  /**
   * Save what was typed and turn sending on or off. A place it was not sent to before starts with
   * nothing sent; start: 'now' leaves out everything so far, so only later changes go.
   */
  configure(id, { config = null, on, start } = {}) {
    const t = this.target(id);
    if (this.sending.has(id)) throw new ReportError(`Wait for the send to ${t.label} to finish`, { status: 409 });
    const had = this.saved(id);
    const next = this.#config(t, config);
    const other = !had || JSON.stringify(next) !== JSON.stringify(had.config);
    tx(this.db, () => {
      if (other) { this.#forget(t); this.#last(id, null); }
      if (t.fromNow) { if ((on ?? had?.on) && (other || !had?.on)) this.#begin(t, next); }
      else if (start === 'now') this.#mark(id, this.#pending(t, next).rows, Date.now());
      this.#save(id, { config: next, on: on == null ? !!had?.on : !!on });
    });
    this.settings.cache = null; // (a rolled back save must not stay in memory)
    this.retry.delete(id);
    return this.status(id);
  }

  /** Forget the sign-in and what was sent. What the service already has stays there. */
  remove(id, { disconnect = false } = {}) {
    const t = this.target(id);
    // Dropping a Home Assistant connection cannot wait for its webhook.
    // Keep the send in the map until it settles, so a new link cannot take
    // its place before the old reply has been discarded.
    if (this.sending.has(id) && !(disconnect && id === 'homeassistant')) throw new ReportError(`Wait for the send to ${t.label} to finish`, { status: 409 });
    tx(this.db, () => { this.#save(id, null); this.#last(id, null); this.#forget(t); });
    this.retry.delete(id);
  }

  /** The key of the box a failed try is about, so the page can say it there: undefined when it is no box's doing. */
  #box(t, err) {
    const about = err.field || (/turned down|that sign-in|\btoken\b/.test(err.message) ? 'sign-in' : /address|Could not reach|too long to answer|web page/.test(err.message) ? 'address' : null);
    const place = t.fields.find((f) => f.key === 'url') || t.fields[0];
    if (about === 'address') return place.key;
    return about === 'sign-in' ? (t.fields.find((f) => f.secret && f !== place) || place).key : about || undefined;
  }
  /** Try the saved details, or typed ones, without saving anything. */
  async test(id, config = null) {
    const t = this.target(id);
    try {
      const c = this.#config(t, config);
      return { ok: true, where: t.where(c), message: await t.test({ config: c, fetch: this.fetch }) };
    } catch (err) {
      if (err instanceof ReportError) err.field = this.#box(t, err);
      throw err;
    }
  }

  /** Send what changed (all: everything that may go twice). One at a time per target. */
  send(id, { all = false, quiet = false } = {}) {
    const under = this.sending.get(id);
    if (under) return under;
    const run = this.#run(this.target(id), all, quiet).finally(() => this.sending.delete(id));
    this.sending.set(id, run);
    return run;
  }

  /** (a ReportError is written to be shown; anything else could repeat an address, so it is not) */
  #says(t, err) { return err instanceof ReportError ? err.message : `Something went wrong while sending to ${t.label}`; }

  async #run(t, all, quiet) {
    const linked = t.id === 'homeassistant' && !!this.saved(t.id);
    const disconnected = () => this.stopped || (linked && !this.saved(t.id));
    await null; // (so the caller has the promise before anything can fail)
    if (disconnected()) return null;
    const config = this.#config(t, null);
    // (no start noted: this library is an older copy, and what was posted since is not known)
    if (t.fromNow && !this.db.prepare("SELECT 1 FROM reports_sent WHERE target = ? AND key = 'since'").get(t.id)) tx(this.db, () => this.#begin(t, config));
    // what it turns down is noted, and the rest still goes, unless two batches in a row are turned down whole
    const refused = new Map(); let bad = 0; const target = t;
    t = { ...target, send: async (part, how) => {
      if (bad === 2) return [];
      try {
        const settled = await target.send(part, how);
        for (const r of part) if (r.refused) refused.set(r.key, r.refused);
        bad = 0;
        return settled;
      } catch (err) {
        const some = part.filter((r) => r.refused);
        for (const r of some.length ? some : part) refused.set(r.key, err);
        if (!aboutOne(err) || (++bad === 2 && !sent)) throw err;
        return [];
      }
    } };
    const { rows: found } = this.#pending(t, config, { all });
    const place = new Map(found.map((r, i) => [r.key, i])); const late = this.late.get(t.id) || new Set();
    const rows = [...found.filter((r) => !late.has(r.key)), ...found.filter((r) => late.has(r.key))];
    let sent = 0; let passed = 0; const gone = []; const memo = new Map();
    try {
      for (let i = 0; i < rows.length; i += t.batch) {
        const part = rows.slice(i, i + t.batch).sort((a, b) => place.get(a.key) - place.get(b.key)); // (some targets count on that order)
        this.#mark(`${t.id}:trying`, part.filter((r) => !r.once), Date.now());
        const settled = new Map((await t.send(part, { config, fetch: this.fetch, memo, trying: (list) => this.#mark(`${t.id}:trying`, list, Date.now()) })).map((x) => (typeof x === 'string' ? [x, {}] : [x.key, x])));
        if (disconnected()) return null;
        const got = part.filter((r) => settled.has(r.key));
        this.#mark(t.id, got.map((r) => ({ ...r, sig: settled.get(r.key).sig ?? r.sig })), Date.now());
        const answered = this.db.prepare('DELETE FROM reports_sent WHERE target = ? AND key = ?');
        tx(this.db, () => { for (const r of got) if (!r.once) unmemoized(this.db, answered.run(`${t.id}:trying`, r.key)); });
        const went = got.filter((r) => !settled.get(r.key).passed);
        sent += went.length; passed += got.length - went.length; gone.push(...went.map((r) => r.title));
      }
      if (refused.size && !sent && !passed) throw [...refused.values()][0];
    } catch (err) {
      if (disconnected()) return null;
      const failures = (this.retry.get(t.id)?.failures || 0) + 1;
      this.late.set(t.id, new Set(refused.keys()));
      // (one game it won't take must not keep the next ones waiting for hours)
      const wait = Math.max((err.retryAfter || 0) * 1000, Math.min(aboutOne(err) ? 30 : 360, 5 * 2 ** (failures - 1)) * MIN);
      this.retry.set(t.id, { failures, at: Date.now() + wait });
      const error = this.#says(t, err);
      this.#last(t.id, { at: Date.now(), ok: false, sent, error });
      this.log?.warn(`Report to ${t.label} failed: ${error}`);
      throw err instanceof ReportError ? err : new ReportError(error);
    }
    this.retry.delete(t.id);
    this.late.set(t.id, new Set(refused.keys()));
    const last = { at: Date.now(), ok: true, sent, ...(passed ? { passed } : {}), ...(refused.size ? { refused: refused.size, why: this.#says(t, [...refused.values()][0]) } : {}), titles: [...new Set(gone.filter(Boolean))].slice(0, 5) };
    if (sent || !quiet) this.#last(t.id, last);
    if (memo.has('again')) this.#again(t.id, memo.get('again'));
    if (sent && !t.snapshot) this.log?.info(`Reported ${sent} ${t.unit || 'game'}${sent === 1 ? '' : 's'} to ${t.label}`);
    return last;
  }

  /** A service that takes some rows one at a time asked for another go soon. One that sends nothing isn't noted. */
  #again(id, delay) {
    clearTimeout(this.againTimer);
    this.againTimer = setTimeout(() => { if (!this.stopped && this.saved(id)?.on) this.send(id, { quiet: true }).catch(() => {}); }, delay);
    this.againTimer.unref?.();
  }

  /** After a sync that changed something. */
  kick(delay = this.runtime === 'ios' ? 0 : MIN) {
    if (this.stopped || !this.targets.some((t) => this.saved(t.id)?.on)) return;
    clearTimeout(this.kickTimer);
    this.kickTimer = setTimeout(() => this.tick(), delay);
    this.kickTimer.unref?.();
  }

  /** What is being played was looked at again: the services that show it live hear of a change now. */
  presence() {
    if (this.stopped || !this.targets.some((t) => t.live && this.saved(t.id)?.on)) return;
    clearTimeout(this.liveTimer);
    this.liveTimer = setTimeout(() => this.tick(Date.now(), { live: true }), 0);
    this.liveTimer.unref?.();
  }

  /** Each service on its own: one that is off, or slow to answer, keeps none of the others waiting. */
  async tick(now = Date.now(), { live = false } = {}) {
    await Promise.all(this.targets.filter((t) => (!live || t.live) && this.saved(t.id)?.on).map(async (t) => {
      if (t.snapshot) await this.sending.get(t.id)?.catch(() => {}); // (that one may have left before the latest change)
      if (this.stopped || !this.saved(t.id)?.on || this.sending.has(t.id) || now < (this.retry.get(t.id)?.at || 0)) return;
      if (t.snapshot && !this.status(t.id).pending) return; // (the same state again: nothing to note)
      const last = this.settings.get('reporting_last')?.[t.id];
      if (t.every && last?.ok && last.sent && now >= last.at && now - last.at < t.every) return;
      try { await this.send(t.id); } catch { /* kept in reporting_last, tried again later */ }
    }));
  }

  /** An older copy of the library was put back: it doesn't know what was posted after it was made. */
  libraryRestored() {
    this.settings.cache = null;
    for (const t of this.targets) if (t.fromNow && this.saved(t.id)?.on) tx(this.db, () => this.#begin(t, this.saved(t.id).config));
  }

  start() {
    // A private Home Assistant link cannot poll us. On a quiet server its 25-minute
    // expiry still applies. Check live destinations between normal rounds so their
    // own refresh window and retry backoff work even without a single platform poll.
    const live = this.runtime === 'server' && this.targets.some((t) => t.live);
    const interval = live ? 5 : 30;
    let elapsed = 0;
    this.timer = setInterval(() => {
      elapsed = (elapsed + interval) % 30;
      this.tick(Date.now(), { live: elapsed !== 0 });
    }, interval * MIN);
    this.timer.unref?.();
  }
  stop() { this.stopped = true; clearInterval(this.timer); clearTimeout(this.kickTimer); clearTimeout(this.liveTimer); clearTimeout(this.againTimer); }
}
