// Telling several accounts of one platform apart: each has a name of its own, and rows say whose they
// are only where there is more than one to choose from.
import { providers } from '../providers/index.js';

/**
 * SQL: the account's name where another of its platform is connected too, else NULL (nothing to tell apart).
 * Two with one name (from before names were kept apart) or none carry their number, as the Accounts page does.
 */
export const accountLabelSql = (a) => `(SELECT CASE WHEN COUNT(*) = 0 THEN NULL WHEN trim(${a}.name) = '' THEN 'Account ' || ${a}.id
  WHEN MAX(lower(trim(o.name)) = lower(trim(${a}.name))) = 1 THEN 'Account ' || ${a}.id || ' · ' || trim(${a}.name) ELSE ${a}.name END
  FROM accounts o WHERE o.platform = ${a}.platform AND o.id <> ${a}.id)`;

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** The other account of this platform with this name, if any. */
export function namesake(db, platform, name, except = null) {
  return db.prepare('SELECT id, name FROM accounts WHERE platform = ? AND id IS NOT ? ORDER BY id').all(platform, except).find((a) => same(a.name, name)) || null;
}

/** The name, or with a number after it when another account of the platform has it. */
export function freeName(db, platform, name, except = null) {
  let out = name;
  for (let n = 2; namesake(db, platform, out, except); n++) out = `${name.slice(0, 72)} (${n})`;
  return out;
}

/**
 * A second account nobody named ("PlayStation", "PlayStation (2)") is called after its player once the
 * platform says who that is. The first keeps its plain name, and a name you gave is never touched.
 * Returns the new name, or null.
 */
export function nameAfterPlayer(db, { id, platform, name }, persona) {
  const label = providers[platform]?.label;
  if (!label) return null;
  const numbered = name.startsWith(`${label} (`) && /^\(\d+\)$/.test(name.slice(label.length + 1));
  if (!numbered && !(name === label && namesake(db, platform, name, id)?.id < id)) return null;
  const player = String(persona || '').trim().slice(0, 40);
  if (!player && numbered) return null;
  const next = freeName(db, platform, player ? `${label} (${player})` : label, id);
  if (next === name) return null;
  db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run(next, id);
  return next;
}
