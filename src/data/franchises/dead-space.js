// Dead Space. The format is described in ../franchises.js.
export default {
  id: 'dead-space', name: 'Dead Space', aliases: ['Dead Space'], prefix: ['dead space'],
  guide: {
    about: 'Science-fiction horror: engineer Isaac Clarke cuts the limbs off what used to be the crew. Visceral Games made the series, and Motive the remake.',
    start: 'Dead Space, as the original or the 2023 remake. The story runs through 2 and 3.',
  },
  look: ['#5a1d18', '#4fb3bf'],
  entries: [
    [2008, 'Dead Space'],
    [2009, 'Dead Space: Extraction', 'spinoff'],
    [2011, 'Dead Space 2'],
    [2013, 'Dead Space 3'],
    [2023, 'Dead Space (2023)', 'remake', { of: 'Dead Space' }],
  ],
};
