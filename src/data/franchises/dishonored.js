// Dishonored. The format is described in ../franchises.js.
export default {
  id: 'dishonored', name: 'Dishonored', aliases: ['Dishonored'], prefix: ['dishonored'],
  guide: {
    about: "Arkane's stealth games in the Empire of the Isles: supernatural powers, many ways into each building, and a world that remembers how many you killed.",
    start: 'Dishonored, then Dishonored 2 and Death of the Outsider.',
  },
  look: ['#2f4858', '#a88b4c'],
  map: {
    kind: 'rail', title: 'Marked by the Outsider',
    note: '2 and Death of the Outsider follow straight on.',
    rows: [
      ['The Empire of the Isles', 'In order', [['Dishonored', 'Dunwall, as Corvo'], ['Dishonored 2', 'Karnaca, as Emily or Corvo'], ['Dishonored: Death of the Outsider', 'Karnaca, as Billie Lurk']]],
    ],
  },
  entries: [
    [2012, 'Dishonored'],
    [2015, 'Dishonored: Definitive Edition', 'remaster', { of: 'Dishonored' }],
    [2016, 'Dishonored 2'],
    [2017, 'Dishonored: Death of the Outsider', 'spinoff'],
  ],
};
