// MediEvil. The format is described in ../franchises.js.
export default {
  id: 'medievil', name: 'MediEvil', aliases: ['MediEvil'],
  prefix: ['medievil'],
  guide: {
    about: 'Sir Daniel Fortesque, a knight who fell to the first arrow, gets a second chance as a skeleton.',
    start: 'The 2019 remake of the first is the place to start.',
  },
  look: ['#2d3a22', '#d98a2e'],
  entries: [
    [1998, 'MediEvil'],
    [2000, 'MediEvil 2'],
    [2005, 'MediEvil: Resurrection', 'remake', { of: 'MediEvil' }],
    [2019, 'MediEvil (2019)', 'remake', { of: 'MediEvil' }],
  ],
};
