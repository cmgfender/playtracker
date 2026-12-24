// Disney Infinity. The format is described in ../franchises.js.
export default {
  id: 'disney-infinity', name: 'Disney Infinity', aliases: ['Disney Infinity'],
  prefix: ['disney infinity'],
  guide: {
    about: 'Toys that step into the game when you stand them on a base: Disney and Pixar first, then Marvel, then Star Wars.',
    start: 'Figures from the older games work in 3.0, the last one.',
  },
  look: ['#0f4a8a', '#f5a33a'],
  entries: [
    [2013, 'Disney Infinity'],
    [2014, 'Disney Infinity 2.0: Marvel Super Heroes', 'main', { aka: ['Disney Infinity 2.0', 'Disney Infinity: Marvel Super Heroes'] }],
    [2015, 'Disney Infinity 3.0', 'main', { aka: ['Disney Infinity 3.0: Star Wars'] }],
  ],
};
