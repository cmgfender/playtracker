// Forza Horizon. The format is described in ../franchises.js.
export default {
  id: 'forza-horizon', name: 'Forza Horizon', aliases: ['Forza Horizon'], prefix: ['forza horizon'],
  guide: {
    about: "Playground Games' open-world racing festivals, each somewhere new: Colorado, southern Europe, Australia, Britain, Mexico and Japan.",
    start: 'No story carries over, so the newest is the usual place to start.',
  },
  look: ['#c2256b', '#f59b23'],
  map: {
    kind: 'rail', title: 'Where the festival goes',
    note: 'Every game moves the Horizon festival to a new country.',
    rows: [
      ['The festival', 'Stop by stop', [['Forza Horizon', 'Colorado'], ['Forza Horizon 2', 'Southern France and Italy'], ['Forza Horizon 3', 'Australia'], ['Forza Horizon 4', 'Great Britain'], ['Forza Horizon 5', 'Mexico'], ['Forza Horizon 6', 'Japan']]],
    ],
  },
  entries: [
    [2012, 'Forza Horizon'],
    [2014, 'Forza Horizon 2'],
    [2015, 'Forza Horizon 2 Presents Fast & Furious', 'spinoff'],
    [2016, 'Forza Horizon 3'],
    [2018, 'Forza Horizon 4'],
    [2021, 'Forza Horizon 5'],
    [2026, 'Forza Horizon 6'],
  ],
};
