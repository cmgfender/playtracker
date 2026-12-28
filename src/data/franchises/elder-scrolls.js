// The Elder Scrolls. The format is described in ../franchises.js.
export default {
  id: 'elder-scrolls', name: 'The Elder Scrolls', aliases: ['The Elder Scrolls', 'Elder Scrolls'], prefix: ['elder scrolls'],
  eras: [
    ['The Elder Scrolls: Arena', 'The first games', 'Arena and Daggerfall: vast, generated worlds, and two spin-offs'],
    ['The Elder Scrolls III: Morrowind', 'Morrowind to Skyrim', 'Hand-made provinces: Vvardenfell, Cyrodiil and Skyrim'],
    ['The Elder Scrolls Online', 'Online and beyond', 'An MMO, card and mobile games, and Skyrim and Oblivion made new'],
  ],
  guide: {
    about: "Bethesda's open-world fantasy RPGs, each set in a different province of Tamriel, where you go anywhere and become whoever you like. Years pass between numbered games; The Elder Scrolls Online is an MMO across the whole continent.",
    start: 'The stories stand alone, so start with Skyrim or whichever province you like the look of.',
    lines: [
      ['The numbered games', 'The single-player games, a province each', ['The Elder Scrolls: Arena', 'The Elder Scrolls II: Daggerfall', 'The Elder Scrolls III: Morrowind', 'The Elder Scrolls IV: Oblivion', 'The Elder Scrolls V: Skyrim']],
      ['Free to play', 'A card game, a dungeon crawler and a castle builder', ['The Elder Scrolls: Legends', 'The Elder Scrolls: Blades', 'The Elder Scrolls: Castles']],
    ],
  },
  look: ['#6b5a3c', '#c9c2b0'],
  map: {
    kind: 'rail', title: 'A thousand years of Tamriel',
    note: 'Each game is a province and a year of its own. The Elder Scrolls Online is set about a thousand years before Skyrim.',
    rows: [
      ['The Second Era', 'Before the Empire', [['The Elder Scrolls Online', 'All of Tamriel, 2E 582'], ['The Elder Scrolls Adventures: Redguard', 'Hammerfell, 2E 864']]],
      ['The Third Era', 'The Septim emperors', [['The Elder Scrolls: Arena', 'All of Tamriel, 3E 389'], ['An Elder Scrolls Legend: Battlespire', 'Between worlds, 3E 398'], ['The Elder Scrolls II: Daggerfall', 'High Rock and Hammerfell, 3E 405'], ['The Elder Scrolls III: Morrowind', 'Morrowind, 3E 427'], ['The Elder Scrolls IV: Oblivion', 'Cyrodiil, 3E 433']]],
      ['The Fourth Era', 'Dragons return', [['The Elder Scrolls: Blades', 'A ruined town, 4E 180'], ['The Elder Scrolls V: Skyrim', 'Skyrim, 4E 201']]],
    ],
  },
  entries: [
    [1994, 'The Elder Scrolls: Arena'],
    [1996, 'The Elder Scrolls II: Daggerfall'],
    [1997, 'An Elder Scrolls Legend: Battlespire', 'spinoff', { aka: ['Battlespire'] }],
    [1998, 'The Elder Scrolls Adventures: Redguard', 'spinoff'],
    [2002, 'The Elder Scrolls III: Morrowind', 'main', { expansions: ['The Elder Scrolls III: Tribunal', 'The Elder Scrolls III: Bloodmoon'] }],
    [2006, 'The Elder Scrolls IV: Oblivion', 'main', { expansions: ['The Elder Scrolls IV: Shivering Isles', 'The Elder Scrolls IV: Knights of the Nine'] }],
    [2011, 'The Elder Scrolls V: Skyrim', 'main', { expansions: ['The Elder Scrolls V: Skyrim – Dawnguard', 'The Elder Scrolls V: Skyrim – Hearthfire', 'The Elder Scrolls V: Skyrim – Dragonborn'] }],
    [2014, 'The Elder Scrolls Online', 'main', { play: 'mmo' }],
    [2016, 'The Elder Scrolls V: Skyrim Special Edition', 'remaster', { of: 'The Elder Scrolls V: Skyrim' }],
    [2017, 'The Elder Scrolls: Legends', 'spinoff', { play: 'free' }],
    [2017, 'The Elder Scrolls V: Skyrim VR', 'rerelease', { of: 'The Elder Scrolls V: Skyrim' }],
    [2020, 'The Elder Scrolls: Blades', 'spinoff', { play: 'free' }],
    [2021, 'The Elder Scrolls V: Skyrim Anniversary Edition', 'rerelease', { of: 'The Elder Scrolls V: Skyrim' }],
    [2024, 'The Elder Scrolls: Castles', 'spinoff', { play: 'free' }],
    [2025, 'The Elder Scrolls IV: Oblivion Remastered', 'remaster', { of: 'The Elder Scrolls IV: Oblivion' }],
  ],
  // by era: Online (Second Era 582), Arena (3E 389), Daggerfall (3E 417), Morrowind (3E 427), Oblivion (3E 433), Skyrim (4E 201)
  story: ['The Elder Scrolls Online', 'The Elder Scrolls: Arena', 'The Elder Scrolls II: Daggerfall', 'The Elder Scrolls III: Morrowind', 'The Elder Scrolls IV: Oblivion', 'The Elder Scrolls V: Skyrim'],
};
