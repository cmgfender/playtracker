// The Witcher. The format is described in ../franchises.js.
export default {
  id: 'the-witcher', name: 'The Witcher', aliases: ['The Witcher', 'Witcher'], prefix: ['witcher'],
  guide: {
    about: "CD Projekt Red's RPGs from Andrzej Sapkowski's novels: Geralt of Rivia, a monster hunter for hire, in a world where choices come back to you much later.",
    start: 'The Witcher 3 is the usual first game, though its story follows on from the first two.',
    lines: [
      ['Geralt', "Geralt's three games", ['The Witcher', 'The Witcher 2: Assassins of Kings', 'The Witcher 3: Wild Hunt']],
    ],
  },
  entries: [
    [2007, 'The Witcher'],
    [2011, 'The Witcher 2: Assassins of Kings'],
    [2015, 'The Witcher 3: Wild Hunt'],
    [2018, 'Gwent: The Witcher Card Game', 'spinoff', { play: 'free' }],
    [2018, 'Thronebreaker: The Witcher Tales', 'spinoff'],
    [2026, 'The Witcher 3: Wild Hunt – Remastered', 'remaster', { of: 'The Witcher 3: Wild Hunt' }],
  ],
};
