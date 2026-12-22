/** A self-hosted server's address as typed ("romm.local:8080/", with or without a sub-path) made whole. */
export function baseUrl(url) {
  let s = String(url || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  const u = new URL(s);
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** What is wrong with a typed server address, or null. */
export function addressProblem(url) {
  try {
    const u = new URL(baseUrl(url));
    if (/^(?:https?:\/\/)?[^/?#]*@/i.test(String(url).trim())) return 'Leave the username and password out of the address';
    return u.hostname ? null : 'Check the address';
  } catch { return 'That is not a web address. It looks like http://192.168.1.20:8080'; }
}
