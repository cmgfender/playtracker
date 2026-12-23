// The places Vestigo can report what you play to. Each is one object:
//   id, label, about, site, notes[]   what Settings shows
//   onPhone      works from the iPhone app too (it sends while the app is open)
//   fromNow      what was there before it is turned on never goes (posts others see)
//   fields       [{ key, label, secret?, optional?, placeholder, help }]; a secret one never leaves the server again
//   check(config)       the config made whole, or a ReportError (400)
//   where(config)       which server that is, in a word, with nothing secret in it
//   rows({ db, settings, config })  { rows: [{ key, sig, once?, title, ... }], unmatched? }: everything it should
//                hold now. A row goes when its sig differs from the one last sent for its key; a
//                `once` row never goes twice, not even with "send everything again"
//   unit         what a row is called when it is not a game ('session', 'day', 'post')
//   batch        how many rows one send() gets
//   send(rows, { config, fetch })   resolves to the keys that arrived
//   test({ config, fetch })         resolves to a sentence, or throws a ReportError
// services/reporting.js keeps the settings, remembers what was sent and decides when to send.
import { ryot } from './ryot.js';
import { obsidian } from './obsidian.js';
import { notion } from './notion.js';
import { neodb } from './neodb.js';
import { questarr } from './questarr.js';
import { beeminder } from './beeminder.js';
import { mastodon, bluesky } from './social.js';

export const targets = [ryot, obsidian, notion, neodb, questarr, beeminder, mastodon, bluesky];
