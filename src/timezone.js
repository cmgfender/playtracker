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
/** The TZ that was set and means nothing here, so that days begin at midnight UTC. null: all is well. */
export function unknownZone(set = process.env.TZ) {
  if (!set || offsets().some(Boolean) || (known() ?? 'UTC') !== 'UTC' || UTC.test(set)) return null;
  return set;
}
