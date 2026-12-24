// Titanfall. The format is described in ../franchises.js.
export default {
  id: 'titanfall', name: 'Titanfall', aliases: ['Titanfall'], prefix: ['titanfall'],
  guide: {
    about: "Respawn's shooters with wall-running pilots and the giant Titans they call down. Apex Legends is set in the same world.",
    start: 'Titanfall 2, the one with a story for one player.',
  },
  look: ['#c4551d', '#4f7f8f'],
  map: {
    kind: 'rail', title: 'The Frontier',
    note: 'Apex Legends is the same universe, after the war.',
    rows: [
      ['The Frontier War', 'Pilots and Titans', [['Titanfall', 'Online only'], ['Titanfall 2', 'Jack Cooper and BT-7274']]],
      ['After the war', 'No Titans', [['Apex Legends', 'The Apex Games']]],
    ],
  },
  entries: [
    [2014, 'Titanfall'],
    [2016, 'Titanfall 2'],
    [2019, 'Apex Legends', 'spinoff'],
  ],
};
