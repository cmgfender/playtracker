// The House of the Dead. The format is described in ../franchises.js.
export default {
  id: 'house-of-the-dead', name: 'The House of the Dead', aliases: ['The House of the Dead', 'House of the Dead'],
  prefix: ['the house of the dead', 'house of the dead'],
  guide: {
    about: "Sega's light-gun shooters: the dead come at the screen, and you shoot first. Overkill tells it as a cheap 1970s film.",
    start: "The first two have been remade for today's consoles.",
  },
  look: ['#3a3f1a', '#d23a2a'],
  entries: [
    [1996, 'The House of the Dead'],
    [1998, 'The House of the Dead 2'],
    [2002, 'The House of the Dead III'],
    [2005, 'The House of the Dead 4'],
    [2009, 'The House of the Dead: Overkill', 'spinoff'],
    [2018, 'House of the Dead: Scarlet Dawn'],
    [2022, 'The House of the Dead: Remake', 'remake', { of: 'The House of the Dead' }],
    [2025, 'The House of the Dead 2: Remake', 'remake', { of: 'The House of the Dead 2' }],
  ],
};
