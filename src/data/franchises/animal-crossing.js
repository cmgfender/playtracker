// Animal Crossing. The format is described in ../franchises.js.
export default {
  id: 'animal-crossing', name: 'Animal Crossing', aliases: ['Animal Crossing', 'Dōbutsu no Mori'], prefix: ['animal crossing'],
  eras: [
    ['Animal Crossing', 'GameCube, DS and Wii', 'A village that runs on the real clock, then Wild World and City Folk'],
    ['Animal Crossing: New Leaf', '3DS and Wii U', 'The player becomes mayor in New Leaf; the amiibo spin-offs'],
    ['Animal Crossing: Pocket Camp', 'Phones and Switch', 'A campsite on phones, and a deserted island in New Horizons'],
  ],
  guide: {
    about: "Nintendo's life among animal neighbours, played in real time: the clock and seasons are your own. Fish, catch bugs, decorate a home and pay off Tom Nook.",
    start: 'Any of them. There are no set goals, and each game starts a new town or island.',
  },
  look: ['#3f8f5a', '#f2c14e'],
  map: {
    kind: 'rail', title: 'Where you move to',
    note: 'Each game is a new place to live, and it keeps going while the console is off.',
    rows: [
      ['Your town', 'One move a console', [['Animal Crossing', 'A village'], ['Animal Crossing: Wild World', 'A village in your pocket'], ['Animal Crossing: City Folk', 'A village, and a city by bus'], ['Animal Crossing: New Leaf', 'A town, as its mayor'], ['Animal Crossing: New Horizons', 'A desert island']]],
      ['Beside it', 'Homes and camps', [['Animal Crossing: Happy Home Designer', 'Designing homes'], ['Animal Crossing: amiibo Festival', 'A board game'], ['Animal Crossing: Pocket Camp', 'A campsite, on phones']]],
    ],
  },
  endless: true,
  entries: [
    [2001, 'Animal Crossing'],
    [2005, 'Animal Crossing: Wild World'],
    [2008, 'Animal Crossing: City Folk', 'main', { aka: ["Animal Crossing: Let's Go to the City"] }],
    [2012, 'Animal Crossing: New Leaf'],
    [2015, 'Animal Crossing: Happy Home Designer', 'spinoff'],
    [2015, 'Animal Crossing: amiibo Festival', 'spinoff'],
    [2016, 'Animal Crossing: New Leaf – Welcome amiibo', 'rerelease', { of: 'Animal Crossing: New Leaf' }],
    [2017, 'Animal Crossing: Pocket Camp', 'spinoff'],
    [2020, 'Animal Crossing: New Horizons'],
    [2024, 'Animal Crossing: Pocket Camp Complete', 'rerelease', { of: 'Animal Crossing: Pocket Camp' }],
  ],
};
