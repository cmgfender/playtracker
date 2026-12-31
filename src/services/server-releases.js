import { readText } from '../providers/http.js';

// The page may link only here from a note, so it is told the address.
const REPOSITORY = 'https://github.com/cmgfender/playtracker/';
const RELEASE_URL = 'https://api.github.com/repos/cmgfender/playtracker/releases/latest';
const VERSION = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

// The Unraid template ships with each server version, even before a GitHub
// release is published. Never fall back to a different version's notes.
export function installedNotes(xml, version) {
  const changes = xml.match(/<Changes>([\s\S]*?)<\/Changes>/)?.[1] || '';
  const lines = changes.replace(/&#(?:xD|13);\r?\n?/gi, '\n').split(/\r?\n/);
  const start = lines.findIndex(line => /^###\s+(\S+)/.exec(line)?.[1] === version);
  if (start < 0) return '';
  const end = lines.findIndex((line, i) => i > start && /^###\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim()
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'").replaceAll('&amp;', '&');
}

function statusOf(latest, installed) {
  if (!VERSION.test(installed)) return 'unknown';
  const running = installed.split('.').map(Number);
  for (const [i, n] of latest.split('.').map(Number).entries()) {
    if (n !== running[i]) return n > running[i] ? 'newer' : 'ahead';
  }
  return 'current';
}

// Only an explicit request contacts GitHub. Share one check across tabs,
// keep the last good answer on failure, and never forward request headers.
export function serverReleases(version, xml, now = Date.now) {
  const installed = installedNotes(xml, version);
  let latest = null;
  let pending;
  let retryAt = 0;
  let unavailable = false;
  const snapshot = () => ({ installed, latest, unavailable, repository: REPOSITORY });
  async function check() {
    try {
      const response = await fetch(RELEASE_URL, {
        redirect: 'error', signal: AbortSignal.timeout(6000),
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Vestigo' },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Release request failed');
      }
      const data = JSON.parse(await readText(response, 'GitHub', 256 * 1024));
      const tag = data?.tag_name;
      if (typeof tag !== 'string' || data.draft || data.prerelease || !VERSION.test(tag.replace(/^v/, ''))) {
        throw new Error('No stable release');
      }
      const number = tag.replace(/^v/, '');
      latest = { version: number, status: statusOf(number, version), checked_at: now(),
        notes: typeof data.body === 'string' ? data.body.trim() : '' };
      unavailable = false;
      retryAt = now() + 5 * 60_000;
    } catch {
      unavailable = true;
      retryAt = now() + 30_000;
    }
    return snapshot();
  }
  return {
    snapshot,
    check() {
      // A clock adjustment must not lock the check out indefinitely.
      const left = retryAt - now();
      if (left > 0 && left <= (unavailable ? 30_000 : 5 * 60_000)) return snapshot();
      pending ??= check().finally(() => { pending = undefined; });
      return pending;
    },
  };
}
