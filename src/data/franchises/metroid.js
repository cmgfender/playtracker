// Metroid. The format is described in ../franchises.js.
export default {
  id: 'metroid', name: 'Metroid', aliases: ['Metroid'], prefix: ['metroid'],
  eras: [
    ['Metroid', 'The 2D originals', 'Samus on NES, Game Boy and Super NES'],
    ['Metroid Prime', 'Prime and Fusion', "Retro's first-person Prime trilogy, Fusion, Zero Mission and Other M"],
    ['Metroid: Samus Returns', 'The return', "MercurySteam's Samus Returns and Dread, Prime remastered, and Prime 4"],
  ],
  guide: {
    about: "Nintendo's sci-fi exploration series: bounty hunter Samus Aran explores a hostile planet alone, and each new ability opens places you already passed. The 2D games are side-scrollers; the Prime games, mostly by Retro Studios, are in first person.",
    start: 'The 2D games tell one story in number order: Metroid (or Zero Mission), II (or Samus Returns), Super, Fusion and Dread. The Prime trilogy happens between the first and the second.',
    lines: [
      ['2D', "Samus's main story, from Zebes to ZDR", ['Metroid', 'Metroid II: Return of Samus', 'Super Metroid', 'Metroid Fusion', 'Metroid Dread']],
      ['Prime', 'First-person exploration', ['Metroid Prime', 'Metroid Prime 2: Echoes', 'Metroid Prime 3: Corruption', 'Metroid Prime 4: Beyond']],
    ],
  },
  look: ['#c1531f', '#4fd0a0'],
  map: {
    kind: 'rail', title: "Samus's hunt",
    note: 'The side-on games are one story from Zebes to ZDR. The Prime games start after the first of them.',
    rows: [
      ['The main story', 'In the order it happens', [['Metroid', 'Zebes'], ['Metroid II: Return of Samus', 'SR388'], ['Super Metroid', 'Zebes again'], ['Metroid: Other M', 'The Bottle Ship'], ['Metroid Fusion', 'The BSL station'], ['Metroid Dread', 'ZDR']]],
      ['Metroid Prime', 'Through the visor', [['Metroid Prime', 'Tallon IV'], ['Metroid Prime Hunters', 'The Alimbic Cluster'], ['Metroid Prime 2: Echoes', 'Aether'], ['Metroid Prime 3: Corruption', 'Planet by planet'], ['Metroid Prime: Federation Force', 'The Bermuda System'], ['Metroid Prime 4: Beyond', 'Viewros']]],
    ],
  },
  entries: [
    [1986, 'Metroid'],
    [1991, 'Metroid II: Return of Samus'],
    [1994, 'Super Metroid'],
    [2002, 'Metroid Prime'],
    [2002, 'Metroid Fusion'],
    [2004, 'Metroid: Zero Mission', 'remake', { of: 'Metroid' }],
    [2004, 'Metroid Prime 2: Echoes'],
    [2006, 'Metroid Prime Hunters', 'spinoff'],
    [2007, 'Metroid Prime 3: Corruption'],
    [2009, 'Metroid Prime: Trilogy', 'collection', { includes: ['Metroid Prime', 'Metroid Prime 2: Echoes', 'Metroid Prime 3: Corruption'] }],
    [2010, 'Metroid: Other M'],
    [2016, 'Metroid Prime: Federation Force', 'spinoff'],
    [2017, 'Metroid: Samus Returns', 'remake', { of: 'Metroid II: Return of Samus' }],
    [2021, 'Metroid Dread'],
    [2023, 'Metroid Prime Remastered', 'remaster', { of: 'Metroid Prime' }],
    [2025, 'Metroid Prime 4: Beyond'],
  ],
};
