// node scripts/check-small-server.js
// Exercise cold and warm reads after a restart with constrained V8 old space.
// RSS includes native allocations, SQLite and code. It is reported separately.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vestigo-small-'));
const bench = fileURLToPath(new URL('./bench-api.js', import.meta.url));
function run(args) {
  const result = spawnSync(process.execPath, args, {
    env: { ...process.env, BENCH_DB: join(dir, 'library.db') },
    stdio: 'inherit', timeout: 600_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Server scan failed with ' + (result.signal || result.status));
}
try {
  run([bench, '5000', '120000', '--seed-only']);
  const report = join(dir, 'reads.json');
  run(['--max-old-space-size=64', bench, '5000', '120000', '--strict', '--json', report]);
  const { counts, rows } = JSON.parse(readFileSync(report, 'utf8'));
  assert.equal(counts.g, 5000);
  assert.ok(counts.s >= 120000 && counts.a > 150000);
  assert.ok(rows.length >= 60);
  for (const name of ['/showcase', '/stats/milestones', '/legends', '/stats/timeline']) {
    assert.ok(rows.some(r => r.path === name), 'Missing coverage for ' + name);
  }
  console.log('Passed', rows.length, 'cold and warm route pairs with a 64 MiB old-space limit');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
