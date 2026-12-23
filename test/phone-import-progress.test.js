import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function page(file, name) {
  const js = readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
  const at = js.indexOf('function ' + name + '(');
  const end = js.indexOf('\n}', at);
  assert.ok(at >= 0 && end > at);
  return js.slice(at, end + 2);
}

const local = '1 title left in this iPhone import. Keep Vestigo open to continue or come back later.';
const quota = '25 titles deferred to stay within the OpenXBL hourly limit - fetched by hourly back-fill syncs';
const xbox = { id: 1, enabled: true, name: 'Xbox', last_status: 'warning', last_sync_at: Date.now() };
const steam = { id: 2, enabled: true, name: 'Steam', last_status: 'warning', last_error: 'Sign in again', last_sync_at: Date.now() };

function view(runtime = 'ios') {
  const notices = [];
  const code = `
    const state = { runtime: '${runtime}' };
    let phoneBatch = null;
    let syncSince = Date.now();
    let phoneChecks = new Map(accounts.map(a => [a.id, 0]));
    const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
    const scheduleEvery = () => null;
    const esc = String, platDot = () => '', icon = () => '', platList = (names) => names.join(', ');
    const ago = () => 'just now';
    const refreshDupeBadge = () => {};
    const sessionGuard = () => () => true;
    const safeToRefreshStatus = () => false;
    const api = async () => accounts.map(a => ({ account_id: a.id, status: a.last_status, error: a.last_error, finished_at: Date.now() }));
    ${page('app.js','importing')}
    ${page('app.js','syncMessage')}
    ${page('pages/dashboard.js','trackingHealth')}
    async ${page('app.js','syncDone')}
    ${page('pages/dashboard.js','checklist')}
    ${page('pages/accounts.js','pendingSignIn')}
    ${page('pages/accounts.js','accountBadge')}
    return { trackingHealth, syncDone, checklist, syncMessage, accountBadge, pendingSignIn };
  `;
  return accounts => ({ ...new Function('accounts', 'toast', code)(accounts, (text) => notices.push(text)), notices });
}

for (const [note, count] of [[quota, '25 titles'], [local, '1 title']]) {
  test('Dashboard keeps the pending import count visible for ' + count, () => {
    const accounts = [{ ...xbox, last_error: note }];
    const v = view()(accounts);
    const health = v.trackingHealth(accounts);
    assert.match(health.text, new RegExp(count + ' left'));
    assert.doesNotMatch(health.text, /Last sync|needs attention/);
    assert.match(v.trackingHealth([...accounts, steam]).text, /Steam needs attention/);
  });
  test('Import progress cannot hide another account warning for ' + count, async () => {
    const accounts = [{ ...xbox, last_error: note }, steam];
    const v = view()(accounts);
    await v.syncDone(accounts, false);
    assert.match(v.notices[0], /Steam needs attention/);
  });
}
test('The app distinguishes its own import limit from Xbox quota', async () => {
  for (const [note, pattern] of [[quota, /hourly limit/], [local, /Keep Vestigo open/]]) {
    const accounts = [{ ...xbox, last_error: note }];
    const v = view()(accounts);
    await v.syncDone(accounts, false);
    assert.match(v.notices[0], pattern);
    assert.doesNotMatch(v.notices[0], /needs attention/);
  }
});

for (const [note, count] of [[quota, '25 titles'], [local, '1 title']]) {
  test('Manual Xbox import gives an explicit next step for ' + count, async () => {
    const accounts = [{ ...xbox, last_error: note, schedule_label: 'Manual only' }];
    const v = view()(accounts);
    await v.syncDone(accounts, false);
    for (const text of [v.notices[0], v.syncMessage(note, accounts[0])]) {
      assert.match(text, /Sync now/);
      assert.doesNotMatch(text, /Keep Vestigo open|come in over|automatically/);
      if (note === quota) assert.match(text, /after.*limit/);
    }
  });
}
test('First import stays open when Xbox has work left even with a synced Steam library', () => {
  const accounts = [{ ...xbox, last_error: local }, { ...steam, last_status: 'ok', last_error: null }];
  const v = view()(accounts);
  const draw = () => v.checklist({ accounts, hasData: true, syncs: [], dupes: null, hist: null });
  assert.match(draw(), /First import<\/b><span class="vh">, next/);
  accounts[0].last_status = 'ok';
  accounts[0].last_error = null;
  assert.match(draw(), /First import<\/b><span class="vh">, done/);
});

test('Accounts distinguishes progress from a failed read, a pause and a combined warning', () => {
  const v = view()([]);
  const pending = { ...xbox, last_error: local };
  assert.match(v.accountBadge(pending), /Import pending/);
  assert.match(v.accountBadge({ ...pending, enabled: false }), /Paused/);
  assert.match(v.accountBadge({ ...pending, syncing: true }), /Syncing/);
  assert.match(v.accountBadge({ ...pending, last_status: 'error' }), /Error/);
  assert.match(v.accountBadge({ ...pending, last_error: local + '; Sign in again' }), /Warning/);
  assert.match(v.accountBadge(steam), /Warning/);
  assert.equal(v.syncMessage(local), '1 title left.');
});

test('A saved replacement is neither rejected nor verified until it is checked', () => {
  const v = view()([]);
  const pending = { ...steam, last_status: 'pending', last_error: null };
  assert.match(v.accountBadge(pending), /Not checked yet/);
  assert.match(v.trackingHealth([pending]).text, /hasn’t been checked/);
  assert.match(v.pendingSignIn(pending), /next sync/);
  assert.match(v.pendingSignIn({ ...pending, enabled: false }), /Resume/);
  assert.match(v.pendingSignIn({ ...pending, schedule_label: 'Manual only' }), /Sync now/);
  assert.match(v.accountBadge({ ...pending, syncing: true }), /Syncing/);
});

test('Waiting for Keychain is distinct from a rejected login, a pause or a successful check', () => {
  const v = view()([]);
  const waiting = { ...steam, last_status: 'waiting', last_error: null, sign_in: { waiting: true } };
  assert.match(v.accountBadge(waiting), /Waiting for Keychain/);
  assert.match(v.accountBadge({ ...waiting, enabled: false }), /Paused/);
  assert.match(v.trackingHealth([waiting]).text, /Steam is waiting for iCloud Keychain/);
  assert.match(v.trackingHealth([waiting, { ...xbox, last_status: 'error' }]).text, /Xbox sync failed/);
});

test('Sync all explains a Keychain wait and only confirms accounts actually checked', async () => {
  const code = `
    const state = { runtime: 'ios' };
    let phoneBatch = null, syncSince = 0;
    let phoneChecks = new Map();
    const sessionGuard = () => () => true;
    const safeToRefreshStatus = () => false;
    const refreshDupeBadge = () => {};
    const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
    const setTimeout = () => {};
    const api = async path => path === '/sync' ? { started, waiting: 1 } :
      [{ account_id: 1, status: 'ok', finished_at: Date.now() }];
    function syncStarted(_, since, count) { phoneBatch = { since, count }; syncSince = since; }
    ${page('app.js','expectCheck')}
    async ${page('app.js','syncAll')}
    async ${page('app.js','syncDone')}
    return { syncAll, syncDone };
  `;
  const waiting = { ...steam, last_status: 'waiting', last_error: null, sign_in: { waiting: true } };
  for (const n of [0, 1]) {
    const notices = [];
    const flow = new Function('started', 'toast', code)(n, text => notices.push(text));
    await flow.syncAll();
    if (n) await flow.syncDone([waiting, { ...xbox, last_status: 'ok' }], false);
    assert.equal(notices.length, n+1);
    for (const note of notices) assert.match(note, /Keychain/);
  }
});

test('a service that failed is explained in words, with what it said for itself', () => {
  const say = view()([]).syncMessage;
  assert.match(say('Network error talking to 192.168.1.9:8080: ECONNREFUSED'), /^Couldn’t reach 192\.168\.1\.9:8080\. Check the address/);
  assert.match(say('Request to nas timed out after 20s'), /^Couldn’t reach nas\./);
  assert.match(say('Network error talking to lichess.org: ENOTFOUND'), /Check your internet connection/);
  assert.equal(say('xbl.io responded 503: Maintenance until 5 PM'), 'xbl.io is having trouble (it answered 503). Try again later. It said: Maintenance until 5 PM');
  assert.equal(say('api.chess.com responded 500: {}'), 'api.chess.com is having trouble (it answered 500). Try again later.');
  // the same on a server, where a timeout was once shown as it was written for the log
  const server = view('server')([]).syncMessage;
  for (const raw of ['Network error talking to lichess.org: ENOTFOUND', 'Request to lichess.org timed out after 30s']) assert.equal(server(raw), 'Couldn’t reach the service. Check that this server is online, and try again.');
  assert.match(say('lichess.org returned invalid JSON: login'), /sent a web page/);
  assert.match(say('lichess.org responded 401 (check credentials / privacy settings): no'), /refused to answer.*It said: no$/);
  assert.equal(say('xbl.io responded 429 (rate limited)'), 'xbl.io responded 429 (rate limited)');
});
