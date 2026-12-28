// The Library's saved views are one setting: what is kept, what is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSettings } from '../src/services/settings.js';

const check = (views) => validateSettings({ library_views: typeof views === 'string' ? views : JSON.stringify(views) });
test('a view keeps its name and its filters, nothing else', () => {
  assert.deepEqual(check([{ name: ' Short backlog ', q: '?status=backlog&length=short', x: 1 }]), { values: { library_views: '[{"name":"Short backlog","q":"status=backlog&length=short"}]' }, errors: [] });
  assert.equal(check([]).values.library_views, '');
  assert.deepEqual(check('').errors, []);
});
test('what is no list of views is refused', () => {
  for (const bad of ['{', '{}', '5', [{ name: '', q: '' }], [{ name: 'x'.repeat(41), q: '' }], [{ name: 'a' }], [null], [{ name: 'a', q: 'x'.repeat(2001) }], Array(31).fill({ name: 'a', q: '' })]) assert.equal(check(bad).errors.length, 1, JSON.stringify(bad).slice(0, 60));
});
