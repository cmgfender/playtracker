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
  for (const wrong of ['America/NewYork', 'America/New York', 'Mars/Base', 'XYZ-5:30']) assert.deepEqual(at(wrong), ['UTC', wrong]);
});

test('a zone given as hours from UTC is counted as it says, and has no name of its own', () => {
  assert.deepEqual(at('XYZ5'), ['UTC-5', null]);
  assert.deepEqual(at('XYZ-9'), ['UTC+9', null]);
});

test('the server starts, warns once and tells the System page', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zone-'));
  const port = 30_000 + Math.floor(Math.random() * 20_000);
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TZ: 'America/NewYork', PORT: String(port), VESTIGO_DATA: dir, VESTIGO_MDNS: 'false' },
  });
  t.after(async () => { const gone = new Promise((r) => { child.on('exit', r); }); child.kill('SIGTERM'); await gone; fs.rmSync(dir, { recursive: true, force: true }); });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (x) => { out += x; });
  for (let i = 0; i < 400 && !/is not a time zone/.test(out); i++) await new Promise((r) => { setTimeout(r, 25); });
  assert.match(out, /TZ "America\/NewYork" is not a time zone - daily stats use UTC/);
  const used = Number(out.match(/ready on port (\d+)/)[1]);
  const sys = await (await fetch(`http://127.0.0.1:${used}/api/v1/system`)).json();
  assert.deepEqual([sys.tz, sys.tz_env, sys.tz_unknown], ['UTC', 'America/NewYork', 'America/NewYork']);
});
