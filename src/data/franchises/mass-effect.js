// Mass Effect. The format is described in ../franchises.js.
export default {
  id: 'mass-effect', name: 'Mass Effect', aliases: ['Mass Effect'], prefix: ['mass effect'],
  eras: [
    ['Mass Effect', 'The Shepard trilogy', "Commander Shepard's fight against the Reapers"],
    ['Mass Effect: Andromeda', 'After Shepard', 'Andromeda, and the trilogy remastered'],
  ],
  guide: {
    about: "BioWare's sci-fi RPGs where your choices carry over: each game of Commander Shepard's trilogy picks up your save from the one before. Andromeda starts over in another galaxy.",
    start: 'Play the trilogy in order; Mass Effect Legendary Edition holds all three.',
    lines: [
      ['Shepard', 'One commander, three games, your choices throughout', ['Mass Effect', 'Mass Effect 2', 'Mass Effect 3']],
    ],
  },
  look: ['#9f1d23', '#5aa7d8'],
  map: {
    kind: 'rail', title: 'One Shepard, three games',
    note: 'Your save carries your choices from each game to the next.',
    rows: [
      ["Shepard's war", 'The Milky Way', [['Mass Effect', '2183'], ['Mass Effect 2', '2185'], ['Mass Effect 3', '2186']]],
      ['A new galaxy', '600 years on, a new crew', [['Mass Effect: Andromeda', '2819']]],
    ],
  },
  entries: [
    [2007, 'Mass Effect'],
    [2010, 'Mass Effect 2'],
    [2012, 'Mass Effect 3'],
    [2012, 'Mass Effect Trilogy', 'collection', { includes: ['Mass Effect', 'Mass Effect 2', 'Mass Effect 3'] }],
    [2017, 'Mass Effect: Andromeda'],
    [2021, 'Mass Effect Legendary Edition', 'collection', { includes: ['Mass Effect', 'Mass Effect 2', 'Mass Effect 3'] }],
  ],
};
