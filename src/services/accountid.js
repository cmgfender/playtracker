// Who an account signs in as, so the same sign-in is never linked twice. A second account with the
// same Steam profile, PlayStation token, OpenXBL key or Nintendo sign-in brings the same library in
// again and counts every hour twice (a double click on "Connect & import", or a slow network).

const norm = (v) => String(v ?? '').trim();
/** A Steam profile as typed: a link, a custom name or a SteamID64, without what changes nothing. */
function steamInput(v) {
  const s = norm(v).replace(/\/+$/, '');
  const m = /steamcommunity\.com\/(?:id|profiles)\/([^/?#]+)/i.exec(s);
  return (m ? m[1] : s).toLowerCase();
}

/** The marks of one sign-in: any one shared by two accounts of a platform makes them the same. */
export function identities(platform, config = {}, state = {}) {
  const out = [];
  const add = (k, v) => { if (norm(v)) out.push(`${k}:${norm(v)}`); };
  if (platform === 'steam') {
    const typed = config.steam_id ? steamInput(config.steam_id) : '';
    if (/^\d{17}$/.test(typed)) add('id', typed); else add('typed', typed);
    add('id', state?.steamid64);
  } else if (platform === 'psn') {
    add('npsso', config.npsso);
    add('id', state?.account_id);
  } else if (platform === 'xbox') {
    add('key', config.api_key);
    add('id', state?.xuid);
  } else if (platform === 'nintendo') {
    add('token', config.session_token);
    add('token', state?.session_token);
    add('link', config.sign_in_link);
  }
  // custom (push) accounts have no sign-in: any number of them is fine
  return out;
}

/** The account already linked with this sign-in, or null. `accounts`: parsed rows ({ id, platform, name, config, state }). */
export function linkedAlready(accounts, platform, config, state = {}) {
  const mine = new Set(identities(platform, config, state));
  if (!mine.size) return null;
  return accounts.find((a) => a.platform === platform && identities(a.platform, a.config || {}, a.state || {}).some((k) => mine.has(k))) || null;
}
