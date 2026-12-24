// Ape Escape. The format is described in ../franchises.js.
export default {
  id: 'ape-escape', name: 'Ape Escape', aliases: ['Ape Escape'],
  prefix: ['ape escape'],
  guide: {
    about: "Catch escaped apes with a net on the right stick: the first game that could not be played without PlayStation's DualShock.",
    start: 'The first three can be played in any order.',
  },
  look: ['#1f5a7a', '#ffd23f'],
  entries: [
    [1999, 'Ape Escape'],
    [2002, 'Ape Escape 2'],
    [2004, 'Ape Escape: Pumped & Primed', 'spinoff'],
    [2005, 'Ape Escape: On the Loose', 'remake', { of: 'Ape Escape' }],
    [2005, 'Ape Escape 3'],
  ],
};
