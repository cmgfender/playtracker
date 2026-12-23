import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Use the shipped page functions and the same native shell flags as WebView.bootstrap.
function pageFunction(page, name) {
  const src = readFileSync(new URL('../public/pages/' + page + '.js', import.meta.url), 'utf8');
  const start = src.indexOf('function ' + name + '(');
  const end = src.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  return new Function('window', 'plural', 'icon', 'esc', "DEVICE = 'iPhone'", 'PHONE_LAYOUT', 'matchMedia = () => ({ matches: true })', 'return ' + src.slice(start, end + 2));
}

test('paused sample accounts are intentional, real paused and failing accounts still need attention', () => {
  const health = pageFunction('dashboard', 'trackingHealth');
  const paused = [{ enabled: false }, { enabled: false }, { enabled: false }];
  const personal = health({ vestigoApp: { mode: 'device', demo: false } }, String);
  assert.equal(personal(paused).level, 'warn');
  assert.equal(personal([{ enabled: true, last_status: 'error', name: 'Console' }]).level, 'bad');
  assert.equal(health({}, String)(paused).level, 'warn');
  assert.equal(health({ vestigoApp: { mode: 'device', demo: true } }, String)(paused), null);
});

test('sample and personal storage messages never assume iCloud is connected', () => {
  const render = pageFunction('settings', 'appCard');
  const draw = vestigoApp => render({ vestigoApp }, String, () => '', String)();
  const demo = draw({ mode: 'device', demo: true });
  assert.match(demo, /Sample library/);
  assert.doesNotMatch(demo, /kept in your iCloud/);
  const personal = draw({ mode: 'device', demo: false });
  assert.match(personal, /iCloud status/);
  assert.doesNotMatch(personal, /kept in your iCloud/);
  assert.match(draw({ mode: 'server', server: 'http://localhost:7720' }), /Your server: http:\/\/localhost:7720/);
});

test('sample suggestions have no warning marker or truncated account preview', () => {
  const render = pageFunction('dashboard', 'attentionPanel')({}, String, () => '', String);
  const suggestions = [['/duplicates', 'dupes', 'Review duplicates', 'Compare games'], ['/library', 'book', 'Find a game', 'Open Library']];
  const sample = render(suggestions, true, false);
  assert.match(sample, /Try these features/);
  assert.doesNotMatch(sample, /fx-dot|accounts are paused|quick fix|undefined/i);
  const normal = render(suggestions, false, false);
  assert.match(normal, /Library suggestions/);
  assert.match(normal, /<span class="small muted grow">2<\/span>/);
  assert.doesNotMatch(normal, /fx-dot/);
  const paused = ['/accounts', 'info', 'Your accounts are paused', 'Resume tracking'];
  const single = render([paused], false, true);
  assert.match(single, /dash-alert/);
  assert.match(single, /Your accounts are paused/);
  assert.doesNotMatch(single, /<details/);
  const multiple = render([paused, ['/accounts', 'info', 'Reconnect Steam', 'Sign in', 'bad']], false, true);
  assert.match(multiple, /<details[^>]* open>/);
  assert.match(multiple, /fx-dot/);
  assert.match(multiple, /Account checks/);
  assert.match(multiple, /Your accounts are paused/);
  assert.match(multiple, /Reconnect Steam/);
});
