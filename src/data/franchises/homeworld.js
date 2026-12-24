// Homeworld. The format is described in ../franchises.js.
export default {
  id: 'homeworld', name: 'Homeworld', aliases: ['Homeworld'],
  prefix: ['homeworld'],
  guide: {
    about: 'Strategy in open space, up and down as well as across: a people whose planet is gone search for the one they came from, fleet and all.',
    start: 'The Remastered Collection holds the first two, and is the place to start.',
  },
  look: ['#1a2c4a', '#f0a24d'],
  entries: [
    [1999, 'Homeworld'],
    [2000, 'Homeworld: Cataclysm', 'spinoff', { aka: ['Homeworld: Emergence'] }],
    [2003, 'Homeworld 2'],
    [2015, 'Homeworld Remastered Collection', 'collection', { includes: ['Homeworld', 'Homeworld 2'] }],
    [2016, 'Homeworld: Deserts of Kharak', 'spinoff'],
    [2024, 'Homeworld 3'],
  ],
};
