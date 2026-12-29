// Local console only. The one-time code is replaced on successful recovery.
// The library and its platform credentials are never read by this command.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { resolveDbFile } from './env.js';
import { tx } from './db.js';

const file = resolveDbFile() + '.household/members.db';
if (!fs.existsSync(file)) throw new Error('No household directory was found beside the configured library.');
const registry = new DatabaseSync(file);
try {
  registry.exec('PRAGMA busy_timeout = 5000'); // the server may be writing to it
  const code = crypto.randomBytes(18).toString('base64url');
  const name = tx(registry, () => {
    const owner = registry.prepare("SELECT id,name FROM members WHERE role='Owner' AND state='active'").get();
    if (!owner) throw new Error('No active owner. Restore the household directory.');
    registry.prepare('UPDATE members SET recovery=? WHERE id=?').run(crypto.createHash('sha256').update(code).digest('hex'),owner.id);
    registry.prepare('INSERT INTO events VALUES(?,?,?)').run(owner.id,'console recovery requested',Date.now());
    return owner.name;
  });
  console.log('Open Forgot password? on this server. Keep this code private until you use it.');
  console.log('Owner', name);
  console.log('Recovery code', code);
} finally { registry.close(); }
