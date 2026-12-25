// Fable. The format is described in ../franchises.js.
export default {
  id: 'fable', name: 'Fable', aliases: ['Fable'], prefix: ['fable'],
  eras: [
    ['Fable', 'Xbox', 'The first game and The Lost Chapters'],
    ['Fable II', 'Xbox 360', "Lionhead's sequels, spin-offs and the Anniversary remaster"],
  ],
  guide: {
    about: "Lionhead's fairy-tale role-playing games in Albion: grow from child to hero, or to villain, and be loved or feared for it.",
    start: 'Fable, or Anniversary, its remake. Fable II is set 500 years later, and III fifty years after that.',
  },
  look: ['#2f6b4f', '#d9a93a'],
  map: {
    kind: 'rail', title: 'The ages of Albion',
    note: 'The same land each time, further from its fairy tales.',
    rows: [
      ['Albion', 'Age by age', [['Fable', 'Heroes and the Guild'], ['Fable II', '500 years on, with guns'], ['Fable III', '50 years later, with factories']]],
    ],
  },
  entries: [
    [2004, 'Fable'],
    [2005, 'Fable: The Lost Chapters', 'rerelease', { of: 'Fable' }],
    [2008, 'Fable II'],
    [2010, 'Fable III'],
    [2012, 'Fable Heroes', 'spinoff'],
    [2012, 'Fable: The Journey', 'spinoff'],
    [2014, 'Fable Anniversary', 'remaster', { of: 'Fable' }],
  ],
};
