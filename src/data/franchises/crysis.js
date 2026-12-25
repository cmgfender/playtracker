// Crysis. The format is described in ../franchises.js.
export default {
  id: 'crysis', name: 'Crysis', aliases: ['Crysis'],
  prefix: ['crysis'],
  guide: {
    about: "Crytek's shooters about soldiers in a Nanosuit that can harden, hide or hit harder, first on a group of islands and then in New York.",
    start: 'Play them in order: Crysis 3 closes the story the first one opens.',
  },
  look: ['#1d4d5c', '#7fd4e0'],
  entries: [
    [2007, 'Crysis'],
    [2008, 'Crysis Warhead', 'spinoff'],
    [2011, 'Crysis 2'],
    [2013, 'Crysis 3'],
    [2020, 'Crysis Remastered', 'remaster', { of: 'Crysis' }],
    [2021, 'Crysis Remastered Trilogy', 'collection', { includes: ['Crysis Remastered', 'Crysis 2 Remastered', 'Crysis 3 Remastered'] }],
    [2021, 'Crysis 2 Remastered', 'remaster', { of: 'Crysis 2' }],
    [2021, 'Crysis 3 Remastered', 'remaster', { of: 'Crysis 3' }],
  ],
};
