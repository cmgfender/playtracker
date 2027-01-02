// Server installations only. The directory contains identities and grants, never
// platform credentials. A library is chosen once, before dispatching a request.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HouseholdAccess } from './household-access.js';
import { hashPassword, keyGiven, verifyPassword } from './auth.js';
import { signInKeys, samePlayer, playerOf } from './services/accountmerge.js';
import { parseAccount } from './services/sync.js';
import { snapshot } from './services/backup.js';
import { tx } from './db.js';
import { HttpError, prepared } from './util.js';
import { clientAddress } from './api/routes/common.js';
import { consoleReport, consoleAction, consoleView, detachConsoles, prepareConsoles } from './household-console.js';
import { contributions } from './household-sharing.js';
import { saveDirectory, bringBackDirectory } from './household-backup.js';

const id = () => crypto.randomBytes(18).toString('base64url');
const digest = value => crypto.createHash('sha256').update(String(value || '')).digest('hex');
const ttl = 10 * 60_000;
const days = 30 * 86400;
const cookie = 'vg_household';
const screen = 'vg_screen';
const fields = 'id,name,color,role,state';
const visible = m => ({ id:m.id, name:m.name, color:m.color, role:m.role, state:m.state });
const check = (ok, message, status = 400) => { if (!ok) throw new HttpError(status, message); };
const active = m => m?.state === 'active';
const canPair = (issuer, target) => active(issuer) && active(target) && issuer.role !== 'Child' &&
  (issuer.id === target.id || (issuer.role === 'Owner' && target.role === 'Child'));
const validName = name => typeof name === 'string' && name.trim().length && name.length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(name);
const password = pw => {
  check(typeof pw === 'string' && pw.trim().length >= 8 && pw.length <= 256, 'Use a personal password of 8 to 256 characters.');
  return hashPassword(pw);
};
const schema = `
  CREATE TABLE household(name TEXT NOT NULL);
  CREATE TABLE confirmed(offer TEXT PRIMARY KEY);
  CREATE TABLE members(id TEXT PRIMARY KEY, name TEXT, color INTEGER, role TEXT, state TEXT,
    original INTEGER, password TEXT, recovery TEXT, successor TEXT);
  CREATE UNIQUE INDEX one_owner ON members(role) WHERE role='Owner';
  CREATE TABLE devices(id TEXT PRIMARY KEY, member TEXT, label TEXT, token TEXT UNIQUE,
    screen TEXT, expires INTEGER, seen INTEGER, shared INTEGER);
  CREATE TABLE invitations(id TEXT PRIMARY KEY, member TEXT, token TEXT UNIQUE, expires INTEGER, kind TEXT, issuer TEXT,
    proof TEXT, code TEXT, label TEXT, approved INTEGER DEFAULT 0);
  CREATE TABLE offers(id TEXT PRIMARY KEY, author TEXT, title TEXT, recipient TEXT, minutes INTEGER, played INTEGER);
  CREATE TABLE events(member TEXT, action TEXT, at INTEGER);
`;

// The directory's own version, apart from a library's: a later Vestigo tells by it what to add.
const VERSION = 1;
// What changes who is in the household, or how they sign in: the directory is copied at once
const KEYS = 'DELETE FROM login_sessions; DELETE FROM api_tokens';
const COPIED = new Set(['setup','accept','recover','acceptOwner','pause','archive','resume','restore']);
/** The directory of members. (The recovery command writes to it too: one waits for the other.) */
function openDirectory(file) {
  const store = new DatabaseSync(file);
  try {
    store.exec('PRAGMA busy_timeout = 5000');
    const version = store.prepare('PRAGMA user_version').get().user_version;
    if (version > VERSION) throw new Error('This household was changed by a newer Vestigo. Update Vestigo, or restore the household directory and library saved before that update.');
    if (version < VERSION) store.exec('PRAGMA user_version = ' + VERSION);
    return store;
  } catch (err) {
    store.close();
    throw err;
  }
}

// A restored folder can contain a perfectly valid database for the wrong
// person. Check the identity before opening a library or scheduling its jobs.
function bindLibrary(db, key) {
  db.exec('CREATE TABLE vestigo_household(member TEXT PRIMARY KEY)');
  db.prepare('INSERT INTO vestigo_household VALUES(?)').run(key);
}
function matchesLibrary(db, key) {
  return db.prepare('SELECT member FROM vestigo_household').get()?.member === key;
}

export class Household {
  access = new HouseholdAccess();
  constructor(app, open, schedule) {
    this.root = app;
    this.guardSources(app);
    this.open = open;
    this.schedule = schedule;
    this.libraries = new Map();
    this.failures = new Map();
    // Owner-assisted child exports are short-lived grants for one browser.
    // No export or approval is stored on disk or carried through a restore.
    this.childExports = new Map();
    this.dir = app.dbFile === ':memory:' ? null : path.resolve(app.dbFile + '.household');
    this.file = this.dir && path.join(this.dir, 'members.db');
    this.store = null;
    const marked = app.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='vestigo_household'").get();
    if (this.file && marked) {
      const name = bringBackDirectory(this.file, { dir:app.backups.dir, version:VERSION, original:app.db.prepare('SELECT member FROM vestigo_household').get()?.member });
      if (name) app.log.warn(`The household directory was missing or damaged and was brought back from ${name}. Everyone signs in again on each device.`);
    }
    app.backups.onSaved = () => this.keepCopy();
    if (this.file && fs.existsSync(this.file)) {
      this.store = openDirectory(this.file);
      try {
        const original = this.one('SELECT * FROM members WHERE original=1');
        if (!original || !marked || !matchesLibrary(app.db,original.id) || !this.one("SELECT id FROM members WHERE role='Owner' AND state='active'")) {
          throw new Error('Household unavailable. Restore the matching household directory and original library.');
        }
        this.name = this.one('SELECT name FROM household').name;
        prepareConsoles(this.store);
        app.consoleReport = body => consoleReport(this, original.id, body);
        this.originalPaused = !active(original);
        for (const m of this.all("SELECT * FROM members WHERE original=0 AND state='active'")) {
          try { this.library(m); } catch (err) { app.log.warn(err.cause ? `A household library could not be opened: ${err.cause.message}` : 'A household library is unavailable. Restore its data folder.'); }
        }
      } catch (err) {
        this.close();
        throw err;
      }
    } else if (marked) throw new Error('Household unavailable. Restore the household directory beside the original library.');
  }

  one(sql, ...args) { return this.store.prepare(sql).get(...args); }
  all(sql, ...args) { return this.store.prepare(sql).all(...args); }
  run(sql, ...args) { return this.store.prepare(sql).run(...args); }
  member(key) { return prepared(this.store,'SELECT * FROM members WHERE id=?').get(String(key)); }
  event(m, action) { this.run('INSERT INTO events VALUES(?,?,?)', m.id, action, Date.now()); }
  /** A copy of the directory beside the original library's backups: with each of those, and when members change. */
  keepCopy() {
    const { backups, log } = this.root;
    if (!this.store || !this.dir || !backups.dir) return;
    try {
      saveDirectory(this.store, { dir:backups.dir, original:this.one('SELECT id FROM members WHERE original=1').id, keep:backups.keep() });
    } catch (err) { log.warn(`The household directory could not be copied to the backups: ${err.message}`); }
  }
  close() {
    for (const library of this.libraries.values()) library.close();
    this.libraries.clear();
    this.store?.close();
  }

  // Use the platform's existing identity comparison. Don't duplicate
  // credentials in the directory or identify the other member to the caller.
  guardSources(app) {
    app.checkMemberSource = (platform, config, state) => this.checkSource(app, platform, config, state);
    app.sync.checkMemberSource = account => this.checkSource(app,account.platform,account.config,account.state);
  }

  checkSource(app, platform, config, state = {}) {
    if (!this.store) return;
    const keys = new Set(signInKeys(platform, config));
    const account = { platform,config,state };
    const player = playerOf(account);
    if (!keys.size && !player) return;
    for (const m of this.all("SELECT * FROM members WHERE state IN ('active','paused')")) {
      const other = m.original ? this.root : this.libraries.get(m.id)?.app;
      if (app === other) continue;
      const file = this.dir && path.join(this.dir, m.id, 'library.db');
      let db;
      try {
        db = other?.db || new DatabaseSync(file, {readOnly:true});
        if (!other) check(matchesLibrary(db,m.id), 'Cannot verify source ownership. Check the library folders.', 503);
        if (player) check(!samePlayer(db,account).length,'This source already has a member. Check the player before importing.',409);
        for (const row of db.prepare('SELECT config,state FROM accounts WHERE platform=?').all(platform)) {
          const a = parseAccount(row);
          const overlap = signInKeys(platform,a.config).some(key=>keys.has(key)) ||
            (platform === 'steam' && keys.has(a.state.steamid64));
          check(!overlap, 'This source already has a member. Review the assignment before importing. No history was moved.', 409);
        }
      } catch (err) {
        if (err.status) throw err;
        throw new HttpError(503, 'Cannot check source ownership. Check the other library folders first.');
      } finally { if (!other) db?.close(); }
    }
  }

  library(m, create = false) {
    if (m.original) {
      check(!this.dir || fs.statSync(this.root.dbFile,{throwIfNoEntry:false})?.size>0,'Library unavailable. Restore the original library.',503);
      return this.root;
    }
    const folder = this.dir && path.join(this.dir, m.id);
    const file = folder ? path.join(folder, 'library.db') : ':memory:';
    // (an invitation accepted once already and cut short, by a full disk or a power cut, left its folder:
    // nobody has used that library yet, so accepting again finishes it)
    if (create && folder) fs.mkdirSync(folder, { mode:0o700, recursive:true });
    if (folder && !create) {
      check(fs.statSync(file, { throwIfNoEntry:false })?.size > 0, 'Library unavailable. Restore the member’s data folder.', 503);
    }
    if (!this.libraries.has(m.id)) {
      check(create || folder, 'Library unavailable.', 503);
      let child;
      try {
        if (!create) {
          const stored = new DatabaseSync(file, { readOnly:true });
          try { check(matchesLibrary(stored,m.id), 'Library unavailable.', 503); }
          finally { stored.close(); }
        }
        child = this.open(file);
        const { db } = child.app;
        if (create) tx(db, () => {
          if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='vestigo_household'").get()) bindLibrary(db,m.id);
          check(matchesLibrary(db,m.id), 'Library unavailable.', 503);
        });
        child.app.consoleReport = body => consoleReport(this, m.id, body);
        this.guardSources(child.app);
        this.libraries.set(m.id, child);
      } catch (err) {
        child?.close();
        throw Object.assign(new HttpError(503, 'Library unavailable. Check the data folder.'), { cause:err });
      }
    }
    return this.libraries.get(m.id).app;
  }

  setup(c) {
    const { db, dbFile, auth } = this.root;
    const b = c.body;
    check(!this.store, 'This household has already been set up.', 409);
    check(this.dir, 'Choose a persistent data folder before setting up a household.');
    check(c.auth.ok && c.auth.via === 'cookie' && auth.enabled(), 'Set a server password in Settings and sign in before setting up a household.', 403);
    this.verify(c, () => 'server', () => typeof b.current === 'string' && b.current.length <= 1024 && auth.checkPassword(b.current));
    check(validName(b.household), 'Enter a household name.');
    check(validName(b.name), 'Enter your name.');
    check(b.password !== b.current, 'Choose a personal password different from the server password.');
    const hash = password(b.password);
    const key = id(), recovery = id();
    // Publish only a complete directory. The original database stays in place.
    const stage = this.dir + '.' + id();
    let registry, published=false;
    try {
      fs.mkdirSync(stage, { mode:0o700 });
      const dest = path.join(stage, 'before-household.db');
      snapshot({ db, dbFile, dest });
      const copy = new DatabaseSync(dest, { readOnly:true });
      try {
        if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Verification failed');
      } finally { copy.close(); }
      registry = openDirectory(path.join(stage, 'members.db'));
      registry.exec(schema);
      prepareConsoles(registry);
      registry.prepare('INSERT INTO household VALUES(?)').run(b.household.trim());
      registry.prepare("INSERT INTO members VALUES(?,?,0,'Owner','active',1,?,?,NULL)").run(key, b.name.trim(), hash, digest(recovery));
      registry.close();
      registry = null;
      tx(db, () => {
        bindLibrary(db,key);
        db.exec('DELETE FROM login_sessions');
        fs.renameSync(stage, this.dir);
        published=true;
      });
    } catch {
      registry?.close();
      if (published) fs.renameSync(this.dir,stage);
      fs.rmSync(stage, { recursive:true, force:true });
      throw new HttpError(409, 'Could not verify a recovery copy. Check storage and retry. Your library is unchanged.');
    }
    this.store = openDirectory(this.file);
    this.root.consoleReport = body => consoleReport(this, key, body);
    this.name = b.household.trim();
    this.root.pairings.clear();
    return { ...this.session(c, this.member(key)), recovery };
  }

  /**
   * Refuses a wrong password or code, and any while its sender has to wait: a minute after five wrong ones
   * within 15 minutes, then longer each time. `who`: the member it is for. Getting in forgives only the wrong
   * ones for that member, or anyone here could sign in between guesses at someone else's and never wait.
   */
  verify(c, who, fn) {
    const ip = clientAddress(c.req);
    const now = Date.now();
    let record = this.failures.get(ip);
    if (!record || now - record.last > 15 * 60000) record = { wrong:new Map(), until:0 };
    const minutes = Math.ceil((record.until - now) / 60000);
    check(minutes <= 0, minutes === 1 ? 'Too many attempts. Try again in a minute.' : `Too many attempts. Try again in ${minutes} minutes.`, 429);
    if (fn()) {
      record.wrong.delete(who());
      return;
    }
    const key = who();
    record.wrong.set(key, (record.wrong.get(key) || 0) + 1);
    record.last = now;
    const count = [...record.wrong.values()].reduce((a, n) => a + n, 0);
    if (count >= 5) record.until = now + Math.min(15, 2 ** (count - 5)) * 60000;
    this.failures.delete(ip); // re-added last: the oldest are let go when there are too many
    this.failures.set(ip, record);
    if (this.failures.size > 4096) this.failures.delete(this.failures.keys().next().value);
    throw new HttpError(403, 'Check the name and personal password or recovery code.');
  }

  device(cookies) {
    if (!this.store || !cookies[cookie]) return null;
    // Reuse the statement, never a session result. The final response check
    // must still see a lock or a paused member immediately.
    const d = prepared(this.store, `SELECT d.* FROM devices d JOIN members m ON m.id=d.member
      WHERE d.token=? AND d.expires>? AND m.state='active'`).get(digest(cookies[cookie]), Date.now());
    if (!d) return null;
    if (Date.now() - d.seen >= 60000) this.run('UPDATE devices SET seen=? WHERE id=?', Date.now(), d.id);
    return d;
  }

  sharedScreen(cookies) {
    return !!cookies[screen] && !!this.one('SELECT 1 FROM devices WHERE screen=? AND shared=1 AND expires>?', digest(cookies[screen]), Date.now());
  }

  session(c, m, shared = this.sharedScreen(c.cookies)) {
    this.library(m);
    const secret = id(), key = id(), now = Date.now();
    const label = validName(c.body.device) ? c.body.device.trim() : 'Web browser';
    const browser = c.cookies[screen] || id();
    if (c.cookies[cookie]) {
      // Opening a different member's invitation can replace an unlocked session.
      const previous = digest(c.cookies[cookie]);
      this.run("DELETE FROM invitations WHERE kind='pair' AND issuer IN (SELECT id FROM devices WHERE token=?)", previous);
      this.run('DELETE FROM devices WHERE token=?', previous);
    }
    this.run('DELETE FROM devices WHERE expires<=?', now);
    const deviceScreen = digest(browser);
    this.run('INSERT INTO devices VALUES(?,?,?,?,?,?,?,?)', key, m.id, label, digest(secret), deviceScreen, now + days*1000, now, +shared);
    // A locked record remembers this screen until the next unlock. Keep the
    // other members' pairing records and this member's other browsers.
    this.run('DELETE FROM devices WHERE member=? AND screen=? AND token IS NULL', m.id, deviceScreen);
    c.setCookie(cookie, secret, shared ? null : days);
    c.setCookie(screen, browser, days);
    return { me:visible(m), device:key, shared };
  }

  // Public status never enumerates a household. A picker is available only
  // on a browser explicitly enrolled as shared by an unlocked member.
  status(cookies) {
    const d = this.device(cookies);
    const shared = this.sharedScreen(cookies);
    const people = shared ? this.all("SELECT id,name,color FROM members WHERE state='active' ORDER BY rowid") : [];
    const member = d && this.member(d.member);
    let unavailable=false;
    if (member) {
      try { this.library(member); } catch { unavailable=true; }
    }
    return { authenticated:!!d, auth_enabled:true, via:d ? 'cookie' : null, runtime:'server',
      household:{ unavailable, me:member && visible(member), device:d?.id, shared:!!shared, people,
        multiple:!!d && this.one("SELECT COUNT(*) n FROM members WHERE state='active'").n > 1 } };
  }

  librariesMatch(member, app) {
    return member.original ? app===this.root : this.libraries.get(member.id)?.app===app;
  }

  // A bearer key has exactly one issuing store. Never substitute a cookie
  // (including the original owner's) for an unknown or revoked key.
  select(req, url, cookies) {
    const pathname = url.pathname.replace(/\/$/, '');
    const bearer = keyGiven(req, url.searchParams.get('api_key'));
    const link = /^\/(calendar|sheet)\/([\w-]{32})\.(ics|csv)$/.exec(pathname);
    const mcp = pathname === '/mcp';
    if (mcp && !bearer) throw new HttpError(401, 'Access unavailable.');
    if (bearer || link) {
      for (const m of this.all("SELECT * FROM members WHERE state='active' AND role!='Child'")) {
        let app;
        try { app = this.library(m); } catch { continue; }
        const who = link || mcp ? null : app.auth.identify(req, {}, url);
        const key = mcp && app.auth.mcpKey(req);
        const hash = mcp ? key && app.db.prepare('SELECT token_hash FROM api_tokens WHERE id=?').get(key.id)?.token_hash : link ? link[1]+':'+digest(link[2]) : who?.ok && who.via==='token' &&
          app.db.prepare('SELECT token_hash FROM api_tokens WHERE id=?').get(who.token_id)?.token_hash;
        // (a PC whose key was ended: that library itself tells its helper so)
        if (who?.pc && !who.ok) return { app, member:m, who, valid:() => active(this.member(m.id)) && this.librariesMatch(m,app) };
        if (!hash) continue;
        const valid = () => active(this.member(m.id)) && this.librariesMatch(m,app) &&
          !!app.db.prepare('SELECT 1 FROM api_tokens WHERE token_hash=?').get(hash);
        if (valid()) return { app, member:m, who, valid };
      }
      throw new HttpError(link ? 404 : 401, 'Access unavailable.');
    }
    const d = this.device(cookies);
    if (!d) throw new HttpError(401, 'Unlock your library.');
    // A page open before another tab switched users cannot save into the
    // incoming library. The stamp is never a credential by itself.
    const stamp = req.headers['x-vestigo-device'];
    if (stamp !== d.id && (stamp || !['GET','HEAD'].includes(req.method))) throw new HttpError(401, 'Unlock your library again.');
    const m = this.member(d.member);
    const app = this.library(m);
    const approval = req.headers['x-vestigo-export'];
    if (approval) {
      const ticket = this.childExports.get(d.id);
      check(m.role === 'Child' && req.method === 'GET' && pathname === '/api/v1/export' && !url.search &&
        stamp === d.id && ticket?.id === approval && ticket.member === m.id && ticket.approved && ticket.expires > Date.now(),
        'Ask the owner to approve a new download.', 403);
      // Consume before dispatch so two concurrent downloads cannot both run.
      this.childExports.delete(d.id);
    } else if (m.role === 'Child') {
      const read = ['GET','HEAD'].includes(req.method);
      const games = ['/api/v1/games','/api/v1/games/names'].includes(pathname) && read;
      const play = pathname === '/api/v1/sessions' && (read || req.method==='POST');
      check(games || play, 'Ask an adult to manage this setting.', 403);
    }
    return { app, member:m, who:{ ok:true, via:'cookie' }, valid:() => this.device(cookies)?.id === d.id };
  }

  invite(c, m, kind, device) {
    const token = id(), invitation = id(), serverTime = Date.now(), expires = serverTime + ttl;
    this.run('DELETE FROM invitations WHERE member=? AND kind=?', m.id, kind);
    this.run('INSERT INTO invitations(id,member,token,expires,kind,issuer) VALUES(?,?,?,?,?,?)', invitation, m.id, digest(token), expires, kind, device);
    const checkedAddress = kind==='join' ? this.access.checked(device) : null;
    return { household:this.name, member:visible(m), invitation, token, expires, serverTime, kind, checkedAddress };
  }

  livePair(row, member) {
    const device = this.one('SELECT member FROM devices WHERE id=? AND token IS NOT NULL AND expires>?', row.issuer, Date.now());
    return device && canPair(this.member(device.member), member);
  }

  invitation(token) {
    const row = this.one('SELECT * FROM invitations WHERE token=? AND expires>?', digest(token), Date.now());
    const m = row && this.member(row.member);
    check(row && (row.kind === 'join' ? m?.state === 'pending' : this.livePair(row, m)), 'This invitation is invalid or has expired. Ask for a new invitation.', 410);
    return { row, m };
  }

  /** missing: end it also when the member's data folder is gone; their keys then go when it is back. */
  endAccess(m, missing = false) {
    for (const [key,item] of this.childExports) {
      if (item.member === m.id || m.role === 'Owner') this.childExports.delete(key);
    }
    this.run("DELETE FROM invitations WHERE member=? OR (kind='pair' AND issuer IN (SELECT id FROM devices WHERE member=?))", m.id,m.id);
    this.run('DELETE FROM devices WHERE member=?', m.id);
    this.root.pairings.clear();
    let app;
    try { app = this.library(m); } catch (err) { if (missing && err.status === 503) return; throw err; }
    app.db.exec(KEYS);
  }

  logout(c) {
    const d = this.device(c.cookies);
    if (d) {
      check(c.req.headers['x-vestigo-device'] === d.id, 'Reload before signing out.', 401);
      this.run("DELETE FROM invitations WHERE issuer=? AND kind='pair'",d.id);
      this.run('DELETE FROM devices WHERE id=?',d.id);
    }
    c.setCookie(cookie,'',0);
  }

  manage(c) {
    const { action } = c.params;
    const done = this.act(c);
    // (accepting to pair a device changes no member)
    if (COPIED.has(action) && (action !== 'accept' || done.recovery)) this.keepCopy();
    return done;
  }

  act(c) {
    const { action } = c.params, b = c.body;
    check(c.req.headers['x-vestigo-household'] === '1' && !keyGiven(c.req, c.query.api_key), 'Use the household page.', 403);
    if (action === 'setup') return this.setup(c);
    check(this.store, 'No household is set up.', 404);
    const d = this.device(c.cookies);
    if (d) check(c.req.headers['x-vestigo-device'] === d.id, 'This device has changed. Reload Vestigo.', 401);
    if (action === 'answer-check') return this.access.answer(c.req,b.id);
    if (action === 'approve') {
      const pair = this.one("SELECT * FROM invitations WHERE id=? AND kind='pair' AND expires>?", String(b.invitation), Date.now());
      check(d && pair?.issuer === d.id && canPair(this.member(d.member), this.member(pair.member)) && pair.code && pair.code === b.code, 'Verify the code on the original device.', 403);
      this.run('UPDATE invitations SET approved=1 WHERE id=?',pair.id);
      return { ok:true };
    }
    if (action === 'claim') {
      const pair = this.one("SELECT * FROM invitations WHERE proof=? AND kind='pair' AND expires>?",digest(b.proof),Date.now());
      const member = pair && this.member(pair.member);
      // Approval belongs to this device and its current permissions until claimed.
      check(pair && this.livePair(pair, member), 'Pairing expired or cancelled. Start again on the original device.', 410);
      if (!pair.approved) return { pending:true };
      this.run('DELETE FROM invitations WHERE id=?',pair.id);
      c.body.device = pair.label;
      return this.session(c, member);
    }
    if (action === 'inspect' || action === 'accept') {
      const { row, m } = this.invitation(b.token);
      if (action === 'inspect') return { household:this.name, member:visible(m), kind:row.kind, expires:row.expires };
      if (row.kind === 'pair') {
        check(!row.proof && validName(b.device), 'Choose a device name.');
        const proof = id();
        const code = String(crypto.randomInt(100000,1000000));
        this.run('UPDATE invitations SET proof=?,code=?,label=?,token=NULL WHERE id=?', digest(proof),code,b.device.trim(),row.id);
        return { proof, code };
      }
      let recovery;
      if (row.kind === 'join') {
        const hash = password(b.password);
        this.library(m, true);
        recovery = id();
        this.run("UPDATE members SET password=?,recovery=?,state='active' WHERE id=?", hash, digest(recovery), m.id);
      }
      this.run('DELETE FROM invitations WHERE id=?', row.id);
      return { ...this.session(c, this.member(m.id)), recovery };
    }

    if (action === 'unlock' || action === 'recover') {
      const matches = b.id ? [this.member(b.id)].filter(active) : this.all("SELECT * FROM members WHERE name=? COLLATE NOCASE AND state='active'", String(b.name || '').trim());
      let m, recovery;
      this.verify(c, () => m?.id ?? (matches.length === 1 ? matches[0].id : ''), () => {
        const valid = matches.filter(x => action === 'recover' ? x.recovery === digest(b.code) :
          typeof b.password === 'string' && b.password.length <= 256 && verifyPassword(b.password, x.password));
        m = valid.length === 1 && valid[0];
        return !!m;
      });
      const shared = this.sharedScreen(c.cookies);
      if (m.role === 'Child') check(shared || this.one('SELECT 1 FROM devices WHERE member=? AND screen=? AND expires>?', m.id, digest(c.cookies[screen]), Date.now()), 'Ask an adult to pair this device.', 403);
      if (action === 'recover') {
        const hash = password(b.password);
        recovery = id();
        this.endAccess(m);
        this.run('UPDATE members SET password=?,recovery=? WHERE id=?', hash, digest(recovery), m.id);
        this.event(m, 'recovered');
      }
      return { ...this.session(c, m, shared), recovery };
    }

    check(d, 'Unlock your library.', 401);
    const me = this.member(d.member);
    const owner = me.role === 'Owner';
    const target = b.id && this.member(b.id);
    const confirm = () => this.verify(c, () => me.id, () => typeof b.current === 'string' && b.current.length <= 256 && verifyPassword(b.current, me.password));
    if (action.startsWith('console-')) return consoleAction(this,me,action.slice(8),b);
    if (['start-check','finish-check','forget-address'].includes(action)) {
      check(owner,'Only the owner can manage invitation addresses.',403);
      if (action==='start-check') return this.access.start(d.id,b.address);
      if (action==='finish-check') return this.access.finish(d.id,b.id,b.code);
      return this.access.forget();
    }
    if (action === 'view' || action === 'requestExport' || action === 'approveExport' || action === 'cancelExport') {
      for (const [key,item] of this.childExports) {
        if (item.expires <= Date.now() || !this.one('SELECT 1 FROM devices WHERE id=? AND member=? AND token IS NOT NULL AND expires>?', key,item.member,Date.now())) {
          this.childExports.delete(key);
        }
      }
      if (action === 'requestExport') {
        check(me.role === 'Child','Use your own library export.',403);
        if (!this.childExports.has(d.id)) {
          this.childExports.set(d.id,{ id:id(), member:me.id, label:d.label, expires:Date.now()+ttl, approved:false });
        }
        return { ok:true };
      }
      if (action === 'approveExport' || action === 'cancelExport') {
        const entry = [...this.childExports].find(([key,item]) => item.id === b.id && (owner || key === d.id));
        check(entry, 'This export request has ended.', 404);
        const [key,item] = entry;
        if (action === 'cancelExport') this.childExports.delete(key);
        else {
          check(owner,'Only the owner can approve this download.',403);
          confirm();
          item.approved=true;
        }
        return { ok:true };
      }
      return { household:this.name, serverTime:Date.now(), me:visible(me), device:d.id, shared:!!d.shared,
        ...(owner ? {access:this.access.view(d.id)} : {}),
        exports:owner ? [...this.childExports.values()] : [this.childExports.get(d.id)].filter(Boolean),
        members:this.all(`SELECT ${fields} FROM members WHERE state!='archived' OR ? ORDER BY rowid`, +owner),
        devices:this.all('SELECT id,member,label,seen FROM devices WHERE expires>? AND token IS NOT NULL AND (member=? OR ?) ORDER BY seen DESC', Date.now(), me.id, +owner),
        invitations:this.all('SELECT id,member,expires,kind,label,approved,CASE WHEN issuer=? THEN code END AS code FROM invitations WHERE issuer=? OR ?', d.id, d.id, +owner),
        transfer:this.one("SELECT name FROM members WHERE successor=? AND role='Owner'", me.id)?.name,
        consoles:consoleView(this,me),
        sharedGames:contributions(this, me, 'list', {}) };
    }
    if (action === 'password' || action === 'code') {
      const hash = action === 'password' && password(b.password);
      try { confirm(); } catch (e) { throw e.status === 403 ? new HttpError(403, 'That isn’t your current personal password.') : e; }
      this.event(me, action);
      if (action === 'code') {
        const recovery = id();
        this.run('UPDATE members SET recovery=? WHERE id=?', digest(recovery), me.id);
        return { ok:true, recovery };
      }
      // This device stays signed in. As with the server's own password, the others and full-access keys end.
      this.run("DELETE FROM invitations WHERE kind='pair' AND member=?", me.id);
      this.run('DELETE FROM devices WHERE member=? AND screen!=?', me.id, d.screen);
      this.run('UPDATE members SET password=? WHERE id=?', hash, me.id);
      const revoked = this.library(me).db.prepare("DELETE FROM api_tokens WHERE scope IN ('full','mcp-write')").run().changes;
      return { ok:true, tokens_revoked:Number(revoked) };
    }
    if (action === 'logout') { this.logout(c); c.setCookie(screen,'',0); return {ok:true}; }
    if (action === 'lock' || action === 'switch') {
      this.run("DELETE FROM invitations WHERE issuer=? AND kind='pair'",d.id);
      this.run('UPDATE devices SET token=NULL, shared=? WHERE id=?', +(action === 'switch' || !!d.shared), d.id);
      c.setCookie(cookie, '', 0);
      return { ok:true };
    }
    if (action === 'privacy') {
      check(me.role !== 'Child', 'Ask an adult to change device privacy.', 403);
      if (!b.shared) this.run('UPDATE devices SET shared=0 WHERE screen=?', d.screen);
      this.run('UPDATE devices SET shared=? WHERE id=?', +!!b.shared, d.id);
      c.setCookie(cookie,c.cookies[cookie], b.shared ? null : Math.floor((d.expires-Date.now())/1000));
      return { ok:true };
    }
    if (action === 'revoke') {
      const device = this.one('SELECT * FROM devices WHERE id=?', String(b.device));
      check(device && (owner || device.member === me.id), 'Choose one of your devices.', 403);
      this.run("DELETE FROM invitations WHERE issuer=? AND kind='pair'", device.id);
      this.run('DELETE FROM devices WHERE member=? AND screen=?', device.member, device.screen);
      return { ok:true };
    }
    if (action === 'cancel') {
      const invitation = this.one('SELECT * FROM invitations WHERE id=?', String(b.invitation));
      check(invitation && (owner || invitation.issuer === d.id), 'Invitation unavailable.', 403);
      this.run('DELETE FROM invitations WHERE id=?', invitation.id);
      if (invitation.kind === 'join') this.run("DELETE FROM members WHERE id=? AND state='pending'", invitation.member);
      return { ok:true };
    }
    if (action === 'pair') {
      const person = b.id == null ? me : target;
      check(canPair(me, person), 'Choose your own account or ask the owner to pair an active child.', 403);
      return this.invite(c, person, 'pair', d.id);
    }
    if (['share','unshare','save','decline'].includes(action)) return contributions(this, me, action, b);
    if (action === 'acceptOwner') {
      check(me.role === 'Member' && this.one("SELECT 1 FROM members WHERE role='Owner' AND successor=?", me.id), 'No transfer is pending.', 403);
      confirm();
      tx(this.store, () => {
        this.run("DELETE FROM invitations WHERE kind='pair' AND member IN (SELECT id FROM members WHERE role='Child')");
        this.run("UPDATE members SET role='Member',successor=NULL WHERE role='Owner'");
        this.run("UPDATE members SET role='Owner' WHERE id=?", me.id);
      });
      this.childExports.clear();
      return { ok:true };
    }
    check(owner, 'Only the owner can manage members.', 403);
    if (action === 'add') {
      check(validName(b.name), 'Enter a name.');
      check(['Member','Child'].includes(b.role), 'Choose Member or Child.');
      let color = Number(b.color);
      check(Number.isInteger(color) && color >= 0 && color < 6, 'Choose an avatar color.');
      const used = this.all('SELECT color FROM members WHERE name=? COLLATE NOCASE',b.name.trim()).map(m=>m.color);
      if (used.includes(color)) color = [0,1,2,3,4,5].find(n=>!used.includes(n));
      check(color !== undefined,'Choose a distinct display name.');
      const key = id();
      this.run("INSERT INTO members VALUES(?,?,?,?,'pending',0,NULL,NULL,NULL)", key, b.name.trim(), color, b.role);
      return this.invite(c, this.member(key), 'join', d.id);
    }
    check(target && target.id !== me.id, 'Choose another member.', 403);
    if (action === 'renew' && target.state === 'pending') return this.invite(c, target, 'join', d.id);
    if (action === 'transfer' && active(target) && target.role === 'Member') {
      confirm();
      this.run('UPDATE members SET successor=? WHERE id=?', target.id, me.id);
      return { ok:true };
    }
    if ((action === 'pause' && active(target)) || (action === 'archive' && ['active','paused'].includes(target.state))) {
      if (action === 'archive') confirm();
      this.endAccess(target, true);
      detachConsoles(this,target.id,action === 'archive');
      this.run('UPDATE members SET successor=NULL WHERE successor=?', target.id);
      this.run('DELETE FROM offers WHERE author=? OR recipient=?', target.id, target.id);
      this.run('UPDATE members SET state=? WHERE id=?', action === 'pause' ? 'paused' : 'archived', target.id);
      if (target.original) this.schedule(false);
      else if (this.dir) {
        this.libraries.get(target.id)?.close();
        this.libraries.delete(target.id);
      }
    } else if ((action === 'resume' && target.state === 'paused') || (action === 'restore' && target.state === 'archived')) {
      this.library(target).db.exec(KEYS);
      this.run("UPDATE members SET state='active' WHERE id=?", target.id);
      if (target.original) this.schedule(true);
    } else throw new HttpError(409, 'This action is no longer available.');
    this.event(target, action);
    return { ok:true };
  }
}
