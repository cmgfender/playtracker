// The places Vestigo can report what you play to. Each is one object:
//   id, label, about, site, notes[]   what Settings shows
//   onPhone      works from the iPhone app too (it sends while the app is open)
//   snapshot     what it sends is one state, not a list of games (Settings then counts nothing)
//   live         it also wants to hear when a game starts or stops
//   fromNow      what was there before it is turned on never goes (posts others see)
//   fields       [{ key, label, secret?, optional?, placeholder, help, options? }]; a secret one never leaves the
//                server again; options: [[value, what it says], ...] makes it a choice, the first one unless picked
//   check(config)       the config made whole, or a ReportError (400)
//   where(config)       which server that is, in a word, with nothing secret in it
//   rows({ db, settings, config, playing, runtime })  { rows: [{ key, sig, once?, title, ... }], unmatched? }: everything it should
//                hold now. A row goes when its sig differs from the one last sent for its key; a
//                `once` row never goes twice, not even with "send everything again"
//   unit         what a row is called when it is not a game ('session', 'day', 'post')
//   every        the least time between two sends of its own accord, in ms (a plan that counts requests)
//   batch        how many rows one send() gets
//   unit         what a row is, when it is not a game ('session')
//   offer        said with the count when it is turned on, when not every row will go
//   pairs        its token is got by a code you approve there, so it can be empty at first (see videogametrackarr.js)
//   keep         what was sent is remembered after disconnecting too (its keys then name the server)
//                (each row comes to send with was: the sig last sent for its key)
//   send(rows, { config, fetch, memo })   resolves to what is settled: keys, or { key, sig?, passed? } to
//                remember another sig, or a row it has no place for (passed). memo is a Map for one whole send
//   test({ config, fetch })         resolves to a sentence, or throws a ReportError
// services/reporting.js keeps the settings, remembers what was sent and decides when to send.
import { homeassistant } from './homeassistant.js';
import { romm } from './romm.js';
import { ryot } from './ryot.js';
import { obsidian } from './obsidian.js';
import { notion } from './notion.js';
import { neodb } from './neodb.js';
import { questarr } from './questarr.js';
import { beeminder } from './beeminder.js';
import { mastodon, bluesky, discord, fluxer, slack, matrix } from './social.js';
import { micropub } from './micropub.js';
import { airtable } from './airtable.js';
import { grist } from './grist.js';
import { baserow } from './baserow.js';
import { memos } from './memos.js';
import { trilium } from './trilium.js';
import { silverbullet } from './silverbullet.js';
import { savepoint } from './savepoint.js';
import { slaanesh } from './slaanesh.js';
import { trmnl } from './trmnl.js';
import { videogametrackarr } from './videogametrackarr.js';
import { floppy } from './floppy.js';
import { habitica } from './habitica.js';
import { solidtime } from './solidtime.js';
import { beaverhabits } from './beaverhabits.js';

export const targets = [homeassistant, trmnl, romm, ryot, obsidian, trilium, silverbullet, notion, airtable, grist, baserow, memos, neodb, savepoint, floppy, slaanesh, videogametrackarr, questarr, beeminder, beaverhabits, solidtime, mastodon, bluesky, discord, fluxer, slack, matrix, micropub, ...(habitica.creator ? [habitica] : [])];
