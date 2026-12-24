// Ratchet & Clank. The format is described in ../franchises.js.
export default {
  id: 'ratchet-and-clank', name: 'Ratchet & Clank', aliases: ['Ratchet & Clank'], prefix: ['ratchet & clank', 'ratchet deadlocked', 'ratchet gladiator', 'secret agent clank'],
  eras: [
    ['Ratchet & Clank', 'The PS2 years', "Insomniac's first four games, and Size Matters on PSP"],
    ['Ratchet & Clank Future: Tools of Destruction', 'The Future saga', "The PS3 games: Ratchet's search for the Lombaxes, and the spin-offs"],
    ['Ratchet & Clank (2016)', 'PS4 and PS5', 'The first game reimagined, then Rift Apart'],
  ],
  guide: {
    about: "Insomniac's games about a mechanic and a small robot, with weapons nobody else would think of.",
    start: 'Ratchet & Clank (2016) or the first game. Rift Apart follows the Future games, but explains itself.',
  },
  look: ['#c77a1c', '#3f6fb0'],
  map: {
    kind: 'lanes', title: 'Galaxy by galaxy',
    note: 'Rift Apart follows on from the Future games.',
    rows: [
      ['PlayStation 2', 'The first four', ['Ratchet & Clank', 'Ratchet & Clank: Going Commando', 'Ratchet & Clank: Up Your Arsenal', 'Ratchet: Deadlocked']],
      ['Future', 'Where the Lombaxes went', ['Ratchet & Clank Future: Tools of Destruction', 'Ratchet & Clank Future: Quest for Booty', 'Ratchet & Clank Future: A Crack in Time', 'Ratchet & Clank: Into the Nexus', 'Ratchet & Clank: Rift Apart']],
      ['On the side', 'Handhelds and co-op', ['Ratchet & Clank: Size Matters', 'Secret Agent Clank', 'Ratchet & Clank: All 4 One', 'Ratchet & Clank: Full Frontal Assault']],
    ],
  },
  entries: [
    [2002, 'Ratchet & Clank'],
    [2003, 'Ratchet & Clank: Going Commando', 'main', { aka: ['Ratchet & Clank 2: Locked and Loaded', 'Ratchet & Clank 2'] }],
    [2004, 'Ratchet & Clank: Up Your Arsenal', 'main', { aka: ['Ratchet & Clank 3'] }],
    [2005, 'Ratchet: Deadlocked', 'main', { aka: ['Ratchet: Gladiator'] }],
    [2007, 'Ratchet & Clank: Size Matters', 'spinoff'],
    [2007, 'Ratchet & Clank Future: Tools of Destruction', 'main', { aka: ['Ratchet & Clank: Tools of Destruction'] }],
    [2008, 'Secret Agent Clank', 'spinoff'],
    [2008, 'Ratchet & Clank Future: Quest for Booty', 'main', { aka: ['Ratchet & Clank: Quest for Booty'] }],
    [2009, 'Ratchet & Clank Future: A Crack in Time', 'main', { aka: ['Ratchet & Clank: A Crack in Time'] }],
    [2011, 'Ratchet & Clank: All 4 One', 'spinoff'],
    [2012, 'Ratchet & Clank Collection', 'collection', { aka: ['The Ratchet & Clank Trilogy'], includes: ['Ratchet & Clank', 'Ratchet & Clank: Going Commando', 'Ratchet & Clank: Up Your Arsenal'], era: 'The PS2 years' }],
    [2012, 'Ratchet & Clank: Full Frontal Assault', 'spinoff', { aka: ['Ratchet & Clank: QForce'] }],
    [2013, 'Ratchet & Clank: Into the Nexus', 'main', { aka: ['Ratchet & Clank: Nexus'] }],
    [2016, 'Ratchet & Clank (2016)', 'remake', { of: 'Ratchet & Clank', aka: ['Ratchet & Clank'] }],
    [2021, 'Ratchet & Clank: Rift Apart'],
  ],
};
