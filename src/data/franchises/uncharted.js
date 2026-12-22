// Uncharted. The format is described in ../franchises.js.
export default {
  id: 'uncharted', name: 'Uncharted', aliases: ['Uncharted'], prefix: ['uncharted'],
  eras: [
    ["Uncharted: Drake's Fortune", 'The PlayStation 3 trilogy', "Nathan Drake's first three adventures, and Golden Abyss"],
    ["Uncharted: The Nathan Drake Collection", "A Thief's End", 'The trilogy remastered, the last Drake story, and Chloe and Nadine'],
  ],
  guide: {
    about: "Naughty Dog's film-like treasure hunts with Nathan Drake, from Drake's Fortune to A Thief's End, with a PlayStation Vita prequel and The Lost Legacy, starring Chloe and Nadine.",
    start: "Play Drake's four in order; The Nathan Drake Collection holds the first three.",
    lines: [
      ['Nathan Drake', 'Four adventures, from El Dorado to Libertalia', ["Uncharted: Drake's Fortune", 'Uncharted 2: Among Thieves', "Uncharted 3: Drake's Deception", "Uncharted 4: A Thief's End"]],
    ],
  },
  look: ['#7a5a2f', '#6db3c9'],
  map: {
    kind: 'rail', title: 'What Drake is after',
    note: 'In story order. The Lost Legacy is Chloe and Nadine, without him.',
    rows: [
      ['Nathan Drake', 'A lost city each time', [['Uncharted: Golden Abyss', 'Quivira'], ["Uncharted: Drake's Fortune", 'El Dorado'], ['Uncharted 2: Among Thieves', 'Shambhala'], ["Uncharted 3: Drake's Deception", 'Iram of the Pillars'], ["Uncharted 4: A Thief's End", 'Libertalia']]],
      ['After Drake', 'Chloe Frazer', [['Uncharted: The Lost Legacy', 'The Tusk of Ganesh']]],
    ],
  },
  entries: [
    [2007, "Uncharted: Drake's Fortune"],
    [2009, 'Uncharted 2: Among Thieves'],
    [2011, "Uncharted 3: Drake's Deception"],
    [2011, 'Uncharted: Golden Abyss', 'spinoff'],
    [2015, 'Uncharted: The Nathan Drake Collection', 'collection', { includes: ["Uncharted: Drake's Fortune", 'Uncharted 2: Among Thieves', "Uncharted 3: Drake's Deception"] }],
    [2016, "Uncharted 4: A Thief's End"],
    [2017, 'Uncharted: The Lost Legacy', 'spinoff'],
    [2022, 'Uncharted: Legacy of Thieves Collection', 'collection', { includes: ["Uncharted 4: A Thief's End", 'Uncharted: The Lost Legacy'] }],
  ],
};
