// The places Vestigo can report what you play to. Each is one object:
//   id, label, about, site, notes[]   what Settings shows
//   onPhone      works from the iPhone app too (it sends while the app is open)
//   snapshot     what it sends is one state, not a list of games (Settings then counts nothing)
//   live         it also wants to hear when a game starts or stops
//   fields       [{ key, label, secret?, optional?, placeholder, help }]; a secret one never leaves the server again
//   check(config)       the config made whole, or a ReportError (400)
//   where(config)       which server that is, in a word, with nothing secret in it
//   rows({ db, settings, config, playing, runtime })  { rows: [{ key, sig, once?, title, ... }], unmatched? }: everything it should
//                hold now. A row goes when its sig differs from the one last sent for its key; a
//                `once` row never goes twice, not even with "send everything again"
//   batch        how many rows one send() gets
//   send(rows, { config, fetch })   resolves to the keys that arrived
//   test({ config, fetch })         resolves to a sentence, or throws a ReportError
// services/reporting.js keeps the settings, remembers what was sent and decides when to send.
import { homeassistant } from './homeassistant.js';
import { ryot } from './ryot.js';

export const targets = [homeassistant, ryot];
