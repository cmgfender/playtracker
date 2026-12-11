// Release audit (Dec 11) S3/S4 fixes: each test is the audit's repro, failing before its fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spacer } from '../src/providers/http.js';

test('ENGINE-5: after the clock steps back an hour, the spacer does not sleep the hour', async () => {
  const real = Date.now;
  let shift = 0;
  Date.now = () => real() + shift;
  try {
    const gap = spacer(50);
    await gap(); await gap();
    shift = -3_600_000; // the clock steps back an hour
    const t0 = real();
    await gap();
    assert.ok(real() - t0 < 500, `waited ${real() - t0} ms`);
    // spacing still holds
    const t1 = real(); await gap(); await gap();
    assert.ok(real() - t1 >= 90, 'calls stay spaced');
  } finally { Date.now = real; }
});
