// Doom. The format is described in ../franchises.js.
export default {
  id: 'doom', name: 'Doom', aliases: ['Doom'], prefix: ['doom'],
  eras: [
    ['Doom (1993)', 'The id classics', 'Doom, Doom II and their 90s offshoots'],
    ['Doom 3', 'Doom 3', 'Slower and darker: a horror shooter on Mars'],
    ['Doom (2016)', 'The modern saga', 'The Slayer: Doom, Eternal and The Dark Ages, and the classics re-released'],
  ],
  guide: {
    about: "id Software's demon-slaying shooters. The 1993 original made the first-person shooter a genre; Doom 3 turned to horror, and the 2016 reboot began a fast, brutal saga that Eternal and The Dark Ages carry on.",
    start: 'The classics need no story. The modern games are one: The Dark Ages is a prequel to Doom (2016).',
    lines: [
      ['The classics', 'Fast, flat and endlessly modded', ['Doom (1993)', 'Doom II', 'Final Doom', 'Doom 64']],
      ['The modern saga', 'The Doom Slayer', ['Doom (2016)', 'Doom Eternal', 'Doom: The Dark Ages']],
    ],
  },
  look: ['#a32a12', '#e6a13a'],
  map: {
    kind: 'lanes', title: 'Three times through hell',
    note: 'The Dark Ages comes first in the modern story, though it came out last.',
    rows: [
      ['The originals', 'Run, find the key, get out', ['Doom (1993)', 'Doom II', 'Final Doom', 'Doom 64']],
      ['Doom 3', 'Slow and in the dark', ['Doom 3']],
      ['The modern Slayer', 'Fast again', ['Doom (2016)', 'Doom Eternal', 'Doom: The Dark Ages', 'Doom VFR']],
    ],
  },
  entries: [
    [1993, 'Doom (1993)', 'main', { aka: ['Doom', 'The Ultimate Doom'] }],
    [1994, 'Doom II', 'main', { aka: ['Doom II: Hell on Earth'] }],
    [1996, 'Final Doom', 'spinoff'],
    [1997, 'Doom 64', 'spinoff'],
    [2004, 'Doom 3'],
    [2012, 'Doom 3: BFG Edition', 'remaster', { of: 'Doom 3' }],
    [2016, 'Doom (2016)', 'main', { aka: ['Doom'] }],
    [2017, 'Doom VFR', 'spinoff'],
    [2020, 'Doom Eternal'],
    [2024, 'Doom + Doom II', 'collection', { includes: ['Doom (1993)', 'Doom II', 'Final Doom'] }],
    [2025, 'Doom: The Dark Ages'],
  ],
};
