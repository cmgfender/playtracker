// Outlast. The format is described in ../franchises.js.
export default {
  id: 'outlast', name: 'Outlast', aliases: ['Outlast'],
  prefix: ['outlast'],
  guide: {
    about: "Red Barrels' horror games in which you cannot fight: hide, run, and see in the dark through a camera or goggles that eat batteries.",
    start: 'Each story stands on its own; the first is the usual start. The Trials is for up to four players and is set before the others.',
  },
  look: ['#1f3d2b', '#9fe07a'],
  entries: [
    [2013, 'Outlast'],
    [2017, 'Outlast 2'],
    [2017, 'Outlast Trinity', 'collection', { includes: ['Outlast', 'Outlast 2'] }],
    [2024, 'The Outlast Trials'],
  ],
};
