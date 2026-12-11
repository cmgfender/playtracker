// ENGINE-10: the server keeps the slow answers beside the library (vestigo.db.answers), so the first
// page after a restart or an image update is not worked out afresh; VESTIGO_KEEP_ANSWERS=false turns it off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { DatabaseSync } from 'node:sqlite';

const server = path.resolve('src/server.js');

const freePort = () => new Promise((r) => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => r(port)); }); });

/** Start the real server (its main) on a free port; resolves { base, stop }. */
async function start(data, extra = {}) {
  const port = await freePort();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', server], {
      env: { ...process.env, VESTIGO_DATA: data, PORT: String(port), VESTIGO_MDNS: 'false', VESTIGO_PASSWORD: '', ...extra },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`no start:\n${out}`)); }, 20_000);
    const read = (b) => {
      out += b;
      if (/ready on port/.test(out)) {
        child.stdout.off('data', read); child.stderr.off('data', read); child.stdout.resume(); child.stderr.resume();
        clearTimeout(timer);
        const stop = () => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); });
        resolve({ base: `http://127.0.0.1:${port}/api/v1`, stop });
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
  });
}

const kept = (file) => {
  const d = new DatabaseSync(file, { readOnly: true });
  try {
    const t = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name).find((n) => n !== 'sqlite_sequence');
    return t ? d.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n : 0;
  } finally { d.close(); }
};

test('the server keeps slow answers beside the library, and uses them after a restart', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-keep-'));
  try {
    let s = await start(data);
    const first = await (await fetch(`${s.base}/stats/milestones`)).json();
    await s.stop();
    const file = path.join(data, 'vestigo.db.answers');
    assert.ok(fs.existsSync(file), 'answers kept beside the library');
    assert.ok(kept(file) > 0, 'with something in it');
    s = await start(data);
    const again = await (await fetch(`${s.base}/stats/milestones`)).json();
    await s.stop();
    assert.deepEqual(again, first, 'the same answer after a restart');
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});

test('VESTIGO_KEEP_ANSWERS=false keeps none', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'vg-keep-off-'));
  try {
    const s = await start(data, { VESTIGO_KEEP_ANSWERS: 'false' });
    assert.equal((await fetch(`${s.base}/stats/milestones`)).status, 200);
    await s.stop();
    assert.equal(fs.existsSync(path.join(data, 'vestigo.db.answers')), false);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});
