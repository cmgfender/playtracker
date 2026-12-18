// @ts-check
// The app's identity: names, file names, prefixes and the port. Everything else in src/ reads these
// from here instead of spelling them out, so a sister app built from this code (Specto, a linked
// fork that tracks movies and TV) replaces this one file and keeps the rest mergeable.
// Changing a value here changes what existing installs see (their database, tokens, cookies and
// backups), so Vestigo's values never change.

export const BRAND = Object.freeze({
  /** Short lower-case id: the health check's `app`, the mDNS TXT record, the Bonjour host name. */
  id: 'vestigo',
  /** The name in the UI. */
  name: 'Vestigo',
  /** The formal long name (OpenAPI, manifest, Docker and Unraid descriptions). */
  fullName: 'Vestigo Play Tracker',
  /** What the server does, for the OpenAPI description. */
  about: 'self-hosted playtime and session tracking',
  /** Environment variable prefixes, newest first: the first one set wins. */
  envPrefixes: Object.freeze(['VESTIGO_', 'PLAYTRACKER_']),
  /** The database file a new install creates. */
  dbName: 'vestigo.db',
  /** An older database name, used in place when found (null: none). */
  legacyDbName: /** @type {string|null} */ ('playtracker.db'),
  /** Backup file names start with this and a dash. */
  backupStem: 'vestigo',
  /** New API tokens start with this. */
  tokenPrefix: 'vg_',
  /** The login cookie. PlayTracker's name, kept so nobody is signed out by the rename. */
  cookie: 'pt_session',
  /** The default port. */
  port: 7720,
  /** The Bonjour service the iPhone app looks for. */
  mdnsService: '_vestigo._tcp.local',
  /** Prometheus series prefixes; every series is published under each. */
  metricsPrefixes: Object.freeze(['vestigo', 'playtracker']),
  /** The default interface accent (public/brand.js has the same). */
  accent: '#7656ff',
});
