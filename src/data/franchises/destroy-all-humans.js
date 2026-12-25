// Destroy All Humans!. The format is described in ../franchises.js.
export default {
  id: 'destroy-all-humans', name: 'Destroy All Humans!', aliases: ['Destroy All Humans!'],
  prefix: ['destroy all humans'],
  guide: {
    about: 'You are the alien: Crypto, let loose on 1950s and 1960s Earth with a flying saucer. The first two have been remade.',
    start: 'Start with the 2020 remake of the first, then Reprobed, the remake of the second.',
  },
  look: ['#234a35', '#c6e34b'],
  entries: [
    [2005, 'Destroy All Humans!'],
    [2006, 'Destroy All Humans! 2'],
    [2008, 'Destroy All Humans! Big Willy Unleashed', 'spinoff'],
    [2008, 'Destroy All Humans! Path of the Furon'],
    [2020, 'Destroy All Humans! (2020)', 'remake', { of: 'Destroy All Humans!' }],
    [2022, 'Destroy All Humans! 2 – Reprobed', 'remake', { of: 'Destroy All Humans! 2' }],
  ],
};
