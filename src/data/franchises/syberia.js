// Syberia. The format is described in ../franchises.js.
export default {
  id: 'syberia', name: 'Syberia', aliases: ['Syberia'],
  prefix: ['syberia'],
  guide: {
    about: "Benoît Sokal's adventures of Kate Walker, a New York lawyer sent to sell a toy factory, and the clockwork train that takes her east.",
    start: 'The first two are one journey: start there. The first was remade in 2025.',
  },
  look: ['#33475a', '#c79a5a'],
  entries: [
    [2002, 'Syberia'],
    [2004, 'Syberia II'],
    [2017, 'Syberia 3'],
    [2022, 'Syberia: The World Before'],
    [2025, 'Syberia Remastered', 'remaster', { of: 'Syberia' }],
  ],
};
