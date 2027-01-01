// GOG and Epic through the launcher on a PC: the key the helper there uses, what it sends, and how it is doing.
import { HttpError } from '../../util.js';
import { galaxyReport, helperAccounts } from '../../services/galaxyhelper.js';

/** What a PC's helper reads, for its name in the list of PCs. */
const sourceOf = (body) => (Array.isArray(body.games) ? ['Heroic', 'Lutris'].filter((x) => !Array.isArray(body.from) || body.from.includes(x)).join(' and ') || 'Heroic' : 'GOG Galaxy');

/** Registers this file's routes on r. */
export function register(r, app, ctx) {
  const { db, auth, sync } = ctx;
  let notConnected = {}; // what the last PC that sent something has for a store not connected here

  const status = () => {
    const accounts = helperAccounts(db);
    return {
      pcs: db.prepare("SELECT id, name, created_at, last_used_at FROM api_tokens WHERE scope = 'helper' ORDER BY id").all(),
      accounts: accounts.map((a) => ({ id: a.id, platform: a.platform, last_sync_at: a.last_sync_at })),
      not_connected: Object.fromEntries(Object.entries(notConnected).filter(([p, n]) => n > 0 && !accounts.some((a) => a.platform === p))),
    };
  };
  const STATUS = '{ pcs: [{ id, name, created_at, last_used_at }], accounts: [{ id, platform, last_sync_at }], not_connected: { epic?: games } }';
  r.get('/api/v1/galaxy', status, { summary: 'GOG and Epic through the launchers on your PCs: the PCs that send, and when each account last heard from one', returns: STATUS });

  r.post('/api/v1/galaxy/keys', () => {
    if (app.runtime === 'ios') throw new HttpError(400, 'A PC can’t reach a library that is kept on the iPhone. This needs a Vestigo server.');
    if (!helperAccounts(db).length) throw new HttpError(409, 'Connect GOG or Epic first.');
    // (a line nobody pasted within a day is no PC)
    db.prepare("DELETE FROM api_tokens WHERE scope = 'helper' AND last_used_at IS NULL AND created_at < ?").run(Date.now() - 86_400_000);
    return auth.createHelperToken();
  }, { summary: 'A key for the GOG and Epic helper on one PC (shown once). It can send play time of GOG and Epic games and nothing else', returns: '{ id, token, scope: helper }' });

  r.post('/api/v1/galaxy/report', async (c) => {
    const key = c.auth?.scope === 'helper' ? c.auth.token_id : 0;
    const res = await galaxyReport({ db, sync }, c.body, key);
    notConnected = res.not_connected;
    const pc = typeof c.body.pc === 'string' ? c.body.pc.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) : '';
    if (key && pc) db.prepare('UPDATE api_tokens SET name = ?1 WHERE id = ?2 AND name IS NOT ?1').run(`${sourceOf(c.body)} on ${pc}`, key);
    return res;
  }, {
    summary: 'What the helper read on a PC: play of GOG and Epic games, and nothing of other stores. From GOG Galaxy (times, played, names, extras), or from Heroic and Lutris (from, games). New minutes become sessions of the GOG and the Epic account',
    body: '{ pc?, times: [{ user, key: "gog_<id>" | "epic_<id>", minutes }], played: [{ user, key, at: "YYYY-MM-DD HH:MM:SS" (UTC) }], names: [{ user?, key, type: title|originalTitle, value: JSON text }], extras: [{ key }] } | { pc?, from?: ["Heroic", "Lutris"], games: [{ key, title, minutes, first?, last? (when it ended) }] }',
    returns: '{ ok, accounts: [{ platform, games, new_minutes?, paused? }], not_connected: { epic?: games } }; 401 with details.code key_ended when the key was turned off, so the helper removes itself',
  });
}
