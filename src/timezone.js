// @ts-check
// The time zone days are counted in: the server's own (TZ in a container).

/** The name Intl gives it, or nothing where TZ holds no zone it knows ('' and 'America/NewYork' both count days in UTC). */
function known() {
  try {
    const name = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return name && !['Etc/Unknown', '+00:00'].includes(name) ? name : null;
  } catch { return null; } // older embedded engines
}
/** Minutes behind UTC in January and in July. */
const offsets = () => [0, 6].map((month) => new Date(2026, month, 15).getTimezoneOffset());

/** Its name, or how far from UTC it is where it has none (TZ=XYZ5). */
export function zoneName() {
  const name = known();
  if (name) return name;
  const behind = offsets()[0];
  if (!behind) return 'UTC';
  return `UTC${behind > 0 ? '-' : '+'}${Math.abs(behind) / 60}`;
}

// (what Node can't read, such as a zone of half an hour written XYZ-5:30, it may call UTC too)
const UTC = /^:?(etc\/)?(utc|uct|gmt|zulu|universal|greenwich)([+-]?0+)?$/i;
/** Return the setting when the runtime could not apply it. The actual fallback is zoneName(). */
export function unknownZone(set = process.env.TZ) {
  if (!set) return null;
  // A fixed offset with minutes can silently leave the host zone in effect.
  // A POSIX prefix reverses the sign compared with a bare numeric offset.
  const fixed = /^([a-z]{3,})?([+-])(\d{1,2}):([0-5]\d)$/i.exec(set);
  if (fixed) {
    const minutes = Number(fixed[3]) * 60 + Number(fixed[4]);
    const behind = minutes * (fixed[2] === '-' ? -1 : 1) * (fixed[1] ? 1 : -1);
    return offsets().some(value => value !== behind) ? set : null;
  }
  if (offsets().some(Boolean) || (known() ?? 'UTC') !== 'UTC' || UTC.test(set)) return null;
  return set;
}
