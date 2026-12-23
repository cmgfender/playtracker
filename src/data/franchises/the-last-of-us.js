// The Last of Us. The format is described in ../franchises.js.
export default {
  id: 'the-last-of-us', name: 'The Last of Us', aliases: ['The Last of Us'], prefix: ['last of us'],
  guide: {
    about: "Naughty Dog's story of Joel and Ellie, crossing an America in ruins twenty years after a fungal outbreak. Part I, from 2022, is a remake of the first game.",
    start: 'Play the first game (or Part I) and its Left Behind chapter before Part II.',
    lines: [
      ['Joel and Ellie', 'The two games', ['The Last of Us', 'The Last of Us Part II']],
    ],
  },
  look: ['#46603c', '#c9b48a'],
  map: {
    kind: 'rail', title: 'Joel and Ellie',
    note: 'The outbreak was in 2013. Left Behind fills in what happened to Ellie before and during the first game.',
    rows: [
      ['After the outbreak', 'In story order', [['The Last of Us: Left Behind', 'Ellie and Riley'], ['The Last of Us', '20 years after'], ['The Last of Us Part II', 'About 5 years later']]],
    ],
  },
  entries: [
    [2013, 'The Last of Us'],
    [2014, 'The Last of Us: Left Behind', 'spinoff'],
    [2014, 'The Last of Us Remastered', 'remaster', { of: 'The Last of Us' }],
    [2020, 'The Last of Us Part II'],
    [2022, 'The Last of Us Part I', 'remake', { of: 'The Last of Us' }],
    [2024, 'The Last of Us Part II Remastered', 'remaster', { of: 'The Last of Us Part II' }],
    [2025, 'The Last of Us Complete', 'collection', { includes: ['The Last of Us Part I', 'The Last of Us Part II Remastered'] }],
  ],
};
