// Gex. The format is described in ../franchises.js.
export default {
  id: 'gex', name: 'Gex', aliases: ['Gex'],
  prefix: ['gex: enter the gecko', 'gex 3', 'gex trilogy', 'gex 64'],
  guide: {
    about: "Crystal Dynamics' wisecracking gecko, pulled into the television: one flat game, then two in 3D.",
    start: 'Gex Trilogy holds all three.',
  },
  look: ['#1f5a3a', '#f06ac0'],
  entries: [
    [1995, 'Gex'],
    [1998, 'Gex: Enter the Gecko', 'main', { aka: ['Gex 64: Enter the Gecko'] }],
    [1999, 'Gex 3: Deep Cover Gecko'],
    [2025, 'Gex Trilogy', 'collection', { includes: ['Gex', 'Gex: Enter the Gecko', 'Gex 3: Deep Cover Gecko'] }],
  ],
};
