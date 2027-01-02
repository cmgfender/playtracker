// GOG, Epic and every other PC game through the helper on a PC: the key it uses, what it sends, and how it is doing.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { HttpError, routeId } from '../../util.js';
import { HELPED, galaxyReport, galaxySame, helperAccounts, readPcLibrary } from '../../services/galaxyhelper.js';
import { unmemoized } from '../../services/stats.js';
import { onPc, watched } from '../../services/pcgames.js';

const CLOCK_OFF = 2 * 60_000; // a PC's clock may differ this much before its times are put right

/** The SHA-256 of each helper's script, so the line pasted on a PC runs that script and no other. */
const sumOf = (file) => createHash('sha256').update(fs.readFileSync(new URL(`../../../public/helper/${file}`, import.meta.url))).digest('hex');

/** What a helper reads, for its PC's name in the list. */
const sourceOf = (body) => (Array.isArray(body.games) ? ['Heroic', 'Lutris', 'Prism Launcher'].filter((x) => !Array.isArray(body.from) || body.from.includes(x)).join(', ').replace(/, ([^,]*)$/, ' and $1') || 'Heroic' : 'GOG Galaxy');

/** Registers this file's routes on r. */
export function register(r, app, ctx) {
  const { db, auth, sync } = ctx;
  let notConnected = {}; // what the last PC that sent something has for a store not connected here
  const unseen = new Set(); // games seen running while "PC games" was not connected
  const live = new Map(); // what each PC says it is playing
  sync.pcNow = (account, now) => (live.size ? onPc(live, account, now) : null);

  const withdraw = async (id) => {
    if (live.has(id)) await watched({ db, sync }, {}, { key: id, live, withdraw: true });
  };
  // Token numbers may be reused. Never carry an old PC's last library scan
  // into the new pairing, including pairings revoked before this update.
  const forgetSnapshot = (id) => {
    for (const a of helperAccounts(db)) if (a.state?.galaxy?.seen?.[id]) {
      unmemoized(db, db.prepare("UPDATE accounts SET state = json_remove(state, '$.galaxy.seen.' || ?) WHERE id = ?").run(JSON.stringify(String(id)), a.id));
    }
  };
  sync.forgetPc = async (id) => {
    if (id == null) {
      for (const key of [...live.keys()]) await withdraw(key);
      unseen.clear(); notConnected = {};
    } else {
      forgetSnapshot(id);
      await withdraw(id);
    }
  };

  const status = () => {
    const accounts = helperAccounts(db);
    const choices = new Map(Object.values(auth.pcKeys()).map(x => [`helper:${x.k}`, x]));
    return {
      pcs: db.prepare("SELECT id, name, created_at, last_used_at, token_hash FROM api_tokens WHERE scope = 'helper' ORDER BY id").all()
        .map(({ token_hash, ...pc }) => {
          const device = choices.get(token_hash);
          return { ...pc, share: device?.share, ...(device?.paused ? { paused: true } : {}) };
        }),
      accounts: accounts.map((a) => ({ id: a.id, platform: a.platform, last_sync_at: a.last_sync_at })),
      not_connected: Object.fromEntries(Object.entries({ ...notConnected, pcgames: Math.max(unseen.size, notConnected.pcgames || 0) }).filter(([p, n]) => n > 0 && !accounts.some((a) => a.platform === p))),
    };
  };
  const STATUS = '{ pcs: [{ id, name, created_at, last_used_at, share?, paused? }], accounts: [{ id, platform, last_sync_at }], not_connected: { epic?: games, pcgames?: games } }';
  r.get('/api/v1/galaxy', status, { summary: 'GOG, Epic and other PC games through Vestigo PC Game Tool: the PCs that send, and when each account last heard from one', returns: STATUS });

  r.post('/api/v1/galaxy/keys', () => {
    if (app.runtime === 'ios') throw new HttpError(400, 'A PC can’t reach a library that is kept on the iPhone. This needs a Vestigo server.');
    if (!helperAccounts(db).length) throw new HttpError(409, 'Connect GOG, Epic or PC games first.');
    // (a line nobody pasted within a day is no PC)
    db.prepare("DELETE FROM api_tokens WHERE scope = 'helper' AND last_used_at IS NULL AND created_at < ?").run(Date.now() - 86_400_000);
    const pc = auth.createHelperToken();
    forgetSnapshot(pc.id);
    return { ...pc, sums: { windows: sumOf('windows.ps1'), linux: sumOf('launchers.py') } };
  }, { summary: 'A key for Vestigo PC Game Tool on one PC (shown once). It signs the play time that PC sends, and opens nothing else', returns: '{ id, token, scope: helper, sums: { windows, linux } (the SHA-256 of each script) }' });

  // An account can stop accepting reports. Only the person at the PC may widen its permissions.
  r.post('/api/v1/galaxy/pcs/:id/pause', async (c) => {
    const id = routeId(c.params.id);
    if (typeof c.body?.paused !== 'boolean') throw new HttpError(400, 'Choose Pause or Resume.');
    const pc = db.prepare("SELECT token_hash FROM api_tokens WHERE id = ? AND scope = 'helper' AND last_used_at IS NOT NULL").get(id);
    const keys = auth.pcKeys();
    const record = pc && Object.values(keys).find(x => pc.token_hash === `helper:${x.k}`);
    if (!record || !record.share) throw new HttpError(404, 'Set up this PC with the latest helper first.');
    record.paused = c.body.paused;
    auth.savePcKeys(keys);
    if (record.paused) await withdraw(id);
    return { ok: true, paused: record.paused };
  }, { summary: 'Pause or resume incoming reports for one PC. Local pauses stay in effect', body: '{ paused: boolean }', returns: '{ ok, paused }' });

  r.post('/api/v1/galaxy/report', async (c) => {
    const { body } = c; const key = c.auth?.scope === 'helper' ? c.auth.token_id : 0;
    const out = { ok: true, accounts: [], not_connected: {} };
    if (key && c.auth.pc && auth.pcKeys()[c.auth.pc.id]?.paused) return { ok: true, pc_paused: true };
    if (body.check === true) return { ok: true, pc_paused: false };
    const library = body.unavailable !== true && body.same !== true && (!body.watch || body.times !== undefined || body.games !== undefined)
      ? readPcLibrary(db, body) : null;
    // (what was seen goes first: the minutes a launcher's record brings then get their real start and end)
    let seen = null;
    const sharing = typeof body.share === 'string' ? body.share.split(',') : null;
    const timing = !sharing || sharing.includes('pcgames');
    const livePlay = timing && (!sharing || sharing.includes('live'));
    if (timing && body.watch && typeof body.watch === 'object') {
      const watch = livePlay ? body.watch : { ...body.watch, playing: [] };
      const off = typeof body.now === 'number' && Number.isFinite(body.now) ? Date.now() - body.now : 0;
      const { account, missing } = await watched({ db, sync }, watch, { key, skew: Math.abs(off) > CLOCK_OFF ? off : 0, live });
      if (account) { seen = account; unseen.clear(); } else for (const t of missing) if (unseen.size < 1000) unseen.add(t);
    } else if (!livePlay) await withdraw(key);
    // (a PC that only watched has no record of a launcher in its message)
    // (an account connected since has seen nothing yet: the PC is asked for the whole list again)
    if (body.unavailable !== true && body.same === true && (!sharing || sharing.includes('galaxy'))) out.send_all = galaxySame({ db, sync }, key) || undefined;
    else if (library) {
      Object.assign(out, await galaxyReport({ db, sync }, body, key, library));
      notConnected = out.not_connected;
    }
    if (seen) out.accounts.push(seen);
    const pc = typeof body.pc === 'string' ? body.pc.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) : '';
    if (key) {
      const name = pc ? (body.watch || body.share && !Array.isArray(body.games) ? pc : `${sourceOf(body)} on ${pc}`) : null;
      if (sharing && c.auth.pc) {
        const keys = auth.pcKeys(), record = keys[c.auth.pc.id];
        const share = ['galaxy','pcgames','live','stores','folders','custom','name'].filter(x => sharing.includes(x));
        if (record && String(record.share) !== String(share)) {
          record.share = share;
          auth.savePcKeys(keys);
        }
      }
      unmemoized(db, db.prepare("UPDATE api_tokens SET name = COALESCE(?, name), last_used_at = ? WHERE id = ? AND scope = 'helper'").run(name, Date.now(), key));
    }
    return out;
  }, {
    summary: `What Vestigo PC Game Tool read or saw on a PC, for the accounts ${HELPED.join(', ')}. From GOG Galaxy (times, played, names, extras; same: true when nothing changed), from Heroic and Lutris (from, games), and the games it saw running (watch). New minutes become sessions`,
    body: '{ check: true } | { share, unavailable: true } | { pc?, share?, now? (the PC’s clock, ms), times: [{ user, key: "gog_<id>" | "epic_<id>", minutes }], played: [{ user, key, at: "YYYY-MM-DD HH:MM:SS" (UTC) }], names: [{ user?, key, type: title|originalTitle, value: JSON text }], extras: [{ key }], watch?: { sessions: [{ store, game?, title, start, end, galaxy? }], playing: [{ store, game?, title, start, galaxy? }], steam_user? } } | { pc?, from?: ["Heroic", "Lutris"], games: [{ key, title, minutes, first?, last? (when it ended) }] }',
    returns: '{ ok, pc_paused? } | { ok, accounts: [{ platform, games, new_minutes?, paused? }], not_connected: { epic?: games }, send_all? }. Its message is signed (see auth.js) and so is its answer; 410 with details.code key_ended, signed, when its key was turned off, so the tool removes itself',
  });
}
