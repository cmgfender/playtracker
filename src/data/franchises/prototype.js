// Prototype. The format is described in ../franchises.js.
export default {
  id: 'prototype', name: 'Prototype', aliases: ['Prototype'], prefix: ['prototype 2'],
  guide: {
    about: "Radical Entertainment's games of a virus loose in Manhattan, and a man it turned into a shapeshifting weapon: Alex Mercer in the first, James Heller in the second.",
    start: 'In order: in the second, Heller hunts the hero of the first.',
  },
  look: ['#4a1518', '#b9b2a6'],
  strict: true,
  entries: [
    [2009, 'Prototype'],
    [2012, 'Prototype 2'],
    [2015, 'Prototype Biohazard Bundle', 'collection', { includes: ['Prototype', 'Prototype 2'] }],
  ],
};
