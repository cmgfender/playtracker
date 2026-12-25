// TZ holds something that is no time zone: days are counted in UTC, and the server says so.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zoneName, unknownZone } from '../src/timezone.js';

const own = process.env.TZ;
afterEach(() => { if (own === undefined) delete process.env.TZ; else process.env.TZ = own; });
const at = (tz) => { process.env.TZ = tz; return [zoneName(), unknownZone()]; };

test('a zone keeps its name; a mistyped one is UTC and named as the mistake', () => {
  assert.deepEqual(at('America/New_York'), ['America/New_York', null]);
  for (const utc of ['', 'UTC', 'GMT', 'Etc/UTC', 'UTC0', ':UTC']) assert.deepEqual(at(utc), ['UTC', null], utc);
  assert.deepEqual(at('Africa/Abidjan'), ['Africa/Abidjan', null]);
  for (const wrong of ['America/NewYork', 'America/New York', 'Mars/Base']) assert.deepEqual(at(wrong), ['UTC', wrong]);
});

test('a zone given as hours from UTC is counted as it says, and has no name of its own', () => {
  assert.deepEqual(at('XYZ5'), ['UTC-5', null]);
  assert.deepEqual(at('XYZ-9'), ['UTC+9', null]);
});

test('an unsupported offset can leave the host clock in effect', () => {
  const [, warning] = at('XYZ-5:30');
  const honored = [0, 6].every(m => new Date(2026, m, 15).getTimezoneOffset() === -330);
  assert.equal(warning, honored ? null : 'XYZ-5:30');
  // Model both observed fallbacks without depending on the machine running the tests.
  for (const host of ['UTC', 'America/New_York']) {
    process.env.TZ = host;
    for (const requested of ['XYZ-5:30', 'UTC+05:30', '+05:30']) {
      assert.equal(unknownZone(requested), requested);
      assert.equal(zoneName(), host);
    }
  }
  process.env.TZ = 'Asia/Kolkata';
  assert.equal(unknownZone('XYZ-5:30'), null);
  assert.equal(unknownZone('+05:30'), null);
  assert.equal(unknownZone('XYZ+5:30'), 'XYZ+5:30');
});

for (const format of ['text', 'json']) test(format + ' • startup warns once and tells the System page', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zone-'));
  const port = 30_000 + Math.floor(Math.random() * 20_000);
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, LOG_FORMAT: format, LOG_LEVEL: 'info', TZ: 'America/NewYork', PORT: String(port), VESTIGO_DATA: dir, VESTIGO_MDNS: 'false' },
  });
  t.after(async () => {
    if (child.exitCode == null && child.signalCode == null) {
      const gone = new Promise(resolve => { child.once('exit', resolve); });
      child.kill('SIGTERM');
      await gone;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let output = '';
  let errors = '';
  child.stdout.on('data', x => { output += x; });
  child.stderr.on('data', x => { errors += x; });
  const ready = () => /ready on port (\d+)/.exec(output);
  for (let i = 0; i < 400 && (!ready() || !/was not applied.*\n/.test(errors)); i++) {
    await new Promise(r => { setTimeout(r, 25); });
  }
  const warnings = errors.split('\n').filter(line => line.includes('was not applied'));
  assert.equal(warnings.length, 1);
  const warning = format === 'json' ? JSON.parse(warnings[0]).message : warnings[0];
  assert.match(warning, /TZ "America\/NewYork" was not applied - daily stats use UTC/);
  assert.ok(ready());
  const used = Number(ready()[1]);
  const sys = await (await fetch(`http://127.0.0.1:${used}/api/v1/system`)).json();
  assert.deepEqual([sys.tz, sys.tz_env, sys.tz_unknown], ['UTC', 'America/NewYork', 'America/NewYork']);
});
