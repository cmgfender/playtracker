// Dragon Age. The format is described in ../franchises.js.
export default {
  id: 'dragon-age', name: 'Dragon Age', aliases: ['Dragon Age'], prefix: ['dragon age'],
  guide: {
    about: "BioWare's fantasy role-playing games set in Thedas. Each has a new hero, and the same world and many of the same faces.",
    start: 'Dragon Age: Origins, or Inquisition for a newer one. The Veilguard follows on from Inquisition.',
  },
  look: ['#7c1f24', '#c9a45c'],
  map: {
    kind: 'rail', title: 'Across Thedas',
    note: 'A new hero and a new corner of the map each time, one story running under all four.',
    rows: [
      ['Thedas', 'In order', [['Dragon Age: Origins', 'Ferelden, as the Warden'], ['Dragon Age II', 'Kirkwall, as Hawke'], ['Dragon Age: Inquisition', 'Ferelden and Orlais, as the Inquisitor'], ['Dragon Age: The Veilguard', 'The north, as Rook']]],
    ],
  },
  entries: [
    [2009, 'Dragon Age: Origins'],
    [2011, 'Dragon Age II'],
    [2014, 'Dragon Age: Inquisition'],
    [2024, 'Dragon Age: The Veilguard'],
  ],
};
