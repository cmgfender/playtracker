import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Run just the title observer from the browser module against a moving header.
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const observer = source.slice(source.indexOf('let titleWatch ='), source.indexOf('function goBack()'));
assert.ok(observer.includes('function watchTitle('));

test('a header sliding off the top never forms a double-negative IntersectionObserver margin', () => {
  let margin;
  const header = { bottom: 55.8 };
  const bar = { getBoundingClientRect: () => header };
  const title = { classList: { toggle() {} } };
  class Observer {
    constructor(callback, options) { margin = options.rootMargin; }
    observe() {}
    disconnect() {}
  }
  const watch = new Function('$', 'IntersectionObserver', observer + '\nreturn watchTitle;')(() => ({}), Observer);
  for (const [bottom, expected] of [[55.8, '-56px'], [-12, '0px'], [0, '0px'], [NaN, '0px']]) {
    header.bottom = bottom;
    watch(bar, title, true);
    assert.equal(margin, expected + ' 0px 0px 0px');
  }
});

test('the mobile offline bar gives Retry the right safe area independently of the left', () => {
  const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8');
  const mobile = css.match(/\.offline-bar \{ left: 0;[^}]*\}/)?.[0];
  assert.ok(mobile);
  assert.match(mobile, /safe-area-inset-right.*safe-area-inset-left/);
});

// The login error belongs to the form. It must not linger over a successful sign-in.
test('a rejected password followed by success leaves no error on the library', async () => {
  const render = source.slice(source.indexOf('function render() {'), source.indexOf('// ---------- offline ----------'));
  const state = { needLogin: true };
  const globalErrors = [];
  const error = { textContent: '' };
  const button = { disabled: false };
  const app = {};
  let submit, input, opened = false;
  let reply = async () => { throw Object.assign(Error('Wrong password'), { status: 401 }); };
  const marks = {};
  const password = {
    value: 'fixture', focus() {},
    addEventListener(type, fn) { if (type === 'input') input = fn; },
    setAttribute(name, value) { marks[name] = value; },
    removeAttribute(name) { delete marks[name]; },
  };
  const form = {
    password,
    addEventListener(type, fn) { if (type === 'submit') submit = fn; },
    querySelector: (sel) => sel === 'button' ? button : error,
  };
  password.form = form;
  const nodes = { '#app': app, '#login-form': form, '#login-error': error, '#login-password': password };
  const deps = {
    state, $: (sel) => nodes[sel], $$: () => [], document: { documentElement: { style: {} } },
    pollTimer: null, setTitle() {}, BRAND: { name: 'Vestigo' }, brand: () => '', tagline: () => '', linkLabels() {}, holdPage() {},
    api: () => reply(),
    fail: (e) => globalErrors.push(e.message), boot: async () => { opened = true; },
    sheets: [],
  };
  const draw = new Function(...Object.keys(deps), render + '\nreturn render;')(...Object.values(deps));
  draw();
  assert.doesNotMatch(app.innerHTML, /Your session ended/);
  state.sessionEnded = true;
  draw();
  assert.match(app.innerHTML, /id="session-ended">Your session ended\. Sign in again\./);
  assert.match(app.innerHTML, /aria-describedby="session-ended login-error"/);
  const event = { preventDefault() {}, target: form, currentTarget: form };
  await submit(event);
  assert.equal(error.textContent, 'Wrong password');
  assert.equal(marks['aria-invalid'], 'true');
  assert.match(app.innerHTML, /id="login-error" role="alert"/);
  assert.equal(button.disabled, false);
  const edit = (value) => { password.value = value; input({ currentTarget: password }); };
  edit('second');
  assert.equal(error.textContent, '');
  assert.equal(marks['aria-invalid'], undefined);

  reply = async () => { throw Object.assign(Error('Please wait'), { status: 429 }); };
  await submit(event);
  assert.equal(error.textContent, 'Please wait');
  assert.equal(marks['aria-invalid'], undefined);

  let rejectOld;
  reply = () => new Promise((_, reject) => { rejectOld = reject; });
  const old = submit(event);
  edit('corrected');
  rejectOld(Object.assign(Error('Wrong password'), { status: 401 }));
  await old;
  assert.equal(error.textContent, '');
  assert.equal(marks['aria-invalid'], undefined);
  assert.equal(button.disabled, false);

  reply = async () => ({ ok: true });
  await submit(event);
  assert.equal(opened, true);
  assert.equal(state.needLogin, false);
  assert.equal(error.textContent, '');
  assert.equal(marks['aria-invalid'], undefined);
  assert.deepEqual(globalErrors, []);
});

test('history and tracked daily averages are distinguished on the Activity page', () => {
  const stats = readFileSync(new URL('../public/pages/stats.js', import.meta.url), 'utf8');
  assert.match(stats, /kpi\(s\.estimated_minutes \? 'Tracked daily avg' : 'Daily avg', fmtMin\(s\.avg_per_day_minutes\)/);
  assert.match(stats, /included in the platform totals/);
});
