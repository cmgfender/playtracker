// Baten Kaitos. The format is described in ../franchises.js.
export default {
  id: 'baten-kaitos', name: 'Baten Kaitos', aliases: ['Baten Kaitos'],
  prefix: ['baten kaitos'],
  guide: {
    about: 'Role-playing games on islands in the sky, with everything on cards, by Monolith Soft and tri-Crescendo.',
    start: 'Origins is set first, but was made to be played second.',
  },
  look: ['#1f4a6a', '#f2b45a'],
  entries: [
    [2003, 'Baten Kaitos: Eternal Wings and the Lost Ocean'],
    [2006, 'Baten Kaitos Origins'],
    [2023, 'Baten Kaitos I & II HD Remaster', 'collection', { includes: ['Baten Kaitos: Eternal Wings and the Lost Ocean', 'Baten Kaitos Origins'] }],
  ],
};
