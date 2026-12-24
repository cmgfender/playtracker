// Nioh. The format is described in ../franchises.js.
export default {
  id: 'nioh', name: 'Nioh', aliases: ['Nioh'], prefix: ['nioh'],
  guide: {
    about: "Team Ninja's demanding samurai action in a Japan full of yokai, with loot and several fighting stances.",
    start: 'Nioh. Nioh 2 is mostly set before it, and each has its own hero.',
  },
  look: ['#6a1a1a', '#c79a3f'],
  entries: [
    [2017, 'Nioh'],
    [2020, 'Nioh 2'],
    [2021, 'The Nioh Collection', 'collection', { includes: ['Nioh', 'Nioh 2'] }],
    [2026, 'Nioh 3'],
  ],
};
