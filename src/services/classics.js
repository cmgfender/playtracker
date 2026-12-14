// An offline, hand-picked starting shelf, not a ranking. Years refer to the original
// North American console releases. Optional ranges are orientation only, never play
// entries. See docs/REMEMBER.md for sources and scope.
import { normalizeTitle } from './titles.js';
import { HttpError } from '../util.js';

const shelves = {
  n64: [
    [1996, 'Super Mario 64', 'Jumping through paintings in the castle', '10–15', ['Mario 64']],
    [1996, 'Pilotwings 64', 'Hang gliders and the rocket belt'],
    [1996, 'Wave Race 64', 'Jet skis and red and yellow buoys'],
    [1996, 'Star Wars: Shadows of the Empire', 'The Battle of Hoth'],
    [1997, 'Mario Kart 64', 'The train on Kalimari Desert'],
    [1997, 'GoldenEye 007', 'Four friends on a split screen', null, ['GoldenEye', 'GoldenEye 64']],
    [1997, 'Star Fox 64', 'Taking different paths through the planets', '1–3', ['Lylat Wars']],
    [1997, 'Diddy Kong Racing', 'Planes, hovercraft and karts'],
    [1997, 'Turok: Dinosaur Hunter', 'The foggy jungle'],
    [1998, 'The Legend of Zelda: Ocarina of Time', 'The Temple of Time and the Master Sword', '25–30', ['Ocarina of Time', 'Zelda: Ocarina of Time']],
    [1998, 'Banjo-Kazooie', 'Collecting Jiggies with a bird in your backpack'],
    [1998, 'F-Zero X', 'Racing thirty machines at once'],
    [1998, 'Star Wars: Rogue Squadron', 'Flying an X-wing over Tatooine'],
    [1998, 'Yoshi’s Story', 'A pop-up book full of fruit'],
    [1999, 'Super Smash Bros.', 'Knocking friends off the stage'],
    [1999, 'Pokémon Snap', 'Photographing Pokémon from a rail car', '3–5'],
    [1999, 'Donkey Kong 64', 'Five Kongs and golden bananas', '25–30'],
    [1999, 'Mario Party', 'Mini-games and the spinning control stick'],
    [1999, 'Star Wars Episode I: Racer', 'Podracing on Tatooine'],
    [2000, 'The Legend of Zelda: Majora’s Mask', 'A falling moon and three days to save the town', null, ['Majora’s Mask', 'Zelda: Majora’s Mask']],
    [2000, 'Banjo-Tooie', 'The Isle o’ Hags'],
    [2000, 'Pokémon Stadium', 'The Transfer Pak and mini-games'],
    [2000, 'Mario Tennis', 'Waluigi on the court'],
    [2000, 'Mario Party 2', 'Costumes for every board'],
    [2001, 'Paper Mario', 'Star Spirits and turn-based battles'],
    [2001, 'Conker’s Bad Fur Day', 'A red squirrel trying to get home']
  ],
  gamecube: [
    [2001, 'Luigi’s Mansion', 'Catching ghosts with a vacuum', '5–8'],
    [2001, 'Super Smash Bros. Melee', 'Unlocking fighters and collecting trophies'],
    [2001, 'Pikmin', 'Olimar and the missing ship parts', '7–10'],
    [2001, 'Star Wars Rogue Squadron II: Rogue Leader', 'The Death Star trench run', null, ['Rogue Leader', 'Star Wars: Rogue Leader']],
    [2001, 'Super Monkey Ball', 'Tilting platforms above the clouds'],
    [2002, 'Super Mario Sunshine', 'Cleaning up Isle Delfino with FLUDD', '12–18'],
    [2002, 'Metroid Prime', 'Exploring Tallon IV through a visor', '12–16'],
    [2002, 'Animal Crossing', 'Paying off the house and meeting the neighbors'],
    [2002, 'Resident Evil Zero', 'Swapping between Rebecca and Billy', '10–14', ['Resident Evil 0']],
    [2002, 'Eternal Darkness: Sanity’s Requiem', 'The mansion and the sanity meter'],
    [2002, 'Star Fox Adventures', 'Exploring Dinosaur Planet'],
    [2003, 'The Legend of Zelda: The Wind Waker', 'Sailing the Great Sea in a red boat', '25–32', ['The Wind Waker', 'Zelda: The Wind Waker']],
    [2003, 'Mario Kart: Double Dash!!', 'Two drivers on one kart'],
    [2003, 'F-Zero GX', 'Racing through Mute City'],
    [2003, 'Soulcalibur II', 'Link as a guest fighter'],
    [2003, 'Viewtiful Joe', 'Slowing down an action movie'],
    [2004, 'Paper Mario: The Thousand-Year Door', 'Rogueport and the Crystal Stars', '28–35'],
    [2004, 'Pikmin 2', 'Underground caves full of treasure', '10–15'],
    [2004, 'Metroid Prime 2: Echoes', 'Switching between two worlds', '15–20'],
    [2004, 'Pokémon Colosseum', 'Rescuing Shadow Pokémon'],
    [2005, 'Resident Evil 4', 'Leon and the village bell', '14–19'],
    [2005, 'Super Mario Strikers', 'Five-a-side soccer and Super Strikes'],
    [2005, 'Fire Emblem: Path of Radiance', 'Ike and the Greil Mercenaries'],
    [2006, 'The Legend of Zelda: Twilight Princess', 'Wolf Link and Midna', '32–42', ['Twilight Princess', 'Zelda: Twilight Princess']]
  ]
};

const key = title => normalizeTitle(title).replace(/[^a-z0-9]/g, '');
const classics = Object.entries(shelves).flatMap(([platform, rows]) => rows.map(([year, title, cue, hours, aliases]) =>
  ({ platform, year, title, cue, hours: hours || null, aliases: aliases || [] })));

export function missingClassics(db) {
  const known = new Set();
  for (const { title } of db.prepare('SELECT title FROM games UNION SELECT title FROM entries UNION SELECT name AS title FROM game_meta WHERE name IS NOT NULL').all()) {
    known.add(key(title));
    known.add(key(title.replace(/\s*\((?:(?:19|20)\d\d|N64|Nintendo 64|GCN|GameCube)\)$/i, '')));
  }
  return classics.filter(g => ![g.title, ...g.aliases].some(t => known.has(key(t))));
}

// Check again in the same synchronous transaction that writes the plays. This
// prevents a second tap or a sync between preview and save adding duplicate hours.
export function checkMemories(db, rows) {
  const available = new Map(missingClassics(db).map(g => [g.title, g]));
  for (const row of rows) {
    const game = available.get(row.title);
    if (!game || row.platform !== game.platform) throw new HttpError(409, 'One of these games is already in your library or the list changed. Reopen Remember old games to review the remaining suggestions.');
    available.delete(row.title);
    if (row.year != null && (!Number.isInteger(row.year) || row.year < game.year)) {
      throw new HttpError(400, 'Choose the North American release year or later, or leave the year open.');
    }
  }
}
