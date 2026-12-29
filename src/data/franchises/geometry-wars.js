// Geometry Wars. The first one is hidden in Project Gotham Racing 2, and Waves in Project Gotham Racing 4. The format is described in ../franchises.js.
export default {
  id: 'geometry-wars', name: 'Geometry Wars', aliases: ['Geometry Wars'], prefix: ['geometry wars'],
  guide: {
    about: 'Neon arcade shooters played for a high score, seen from above. It began as a hidden game in Project Gotham Racing 2. Bizarre Creations made most of them, and Lucid Games made 3.',
    start: 'Any of them: Geometry Wars 3 is the newest.',
  },
  look: ['#141a4a', '#4fe0c0'],
  endless: true,
  entries: [
    [2005, 'Geometry Wars: Retro Evolved', 'main', { aka: ['Geometry Wars Evolved'] }],
    [2007, 'Geometry Wars: Galaxies', 'spinoff'],
    [2008, 'Geometry Wars: Retro Evolved 2', 'main', { aka: ['Geometry Wars Evolved 2', 'Geometry Wars: Retro Evolved²', 'Geometry Wars Evolved²'] }],
    [2010, 'Geometry Wars: Touch', 'rerelease', { of: 'Geometry Wars: Retro Evolved 2' }],
    [2014, 'Geometry Wars 3: Dimensions', 'main', { aka: ['Geometry Wars 3: Dimensions Evolved'] }],
  ],
};
