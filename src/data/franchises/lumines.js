// Lumines. The format is described in ../franchises.js.
export default {
  id: 'lumines', name: 'Lumines', aliases: ['Lumines'], prefix: ['lumines'],
  guide: {
    about: "Puzzle games set to music, begun by Q Entertainment on the PSP: falling blocks of two colours make squares, and a line sweeping to the beat clears them. Later ones are from Enhance.",
    start: 'Lumines Remastered is the first one again. Lumines Arise is the newest.',
  },
  look: ['#1c2a6b', '#ff8a3c'],
  endless: true,
  entries: [
    [2004, 'Lumines: Puzzle Fusion', 'main', { aka: ['Lumines'] }],
    [2006, 'Lumines Live!'],
    [2006, 'Lumines II'],
    [2007, 'Lumines Plus', 'rerelease', { of: 'Lumines: Puzzle Fusion' }],
    [2008, 'Lumines Supernova'],
    [2012, 'Lumines: Electronic Symphony'],
    [2016, 'Lumines: Puzzle & Music', 'spinoff'],
    [2018, 'Lumines Remastered', 'remaster', { of: 'Lumines: Puzzle Fusion' }],
    [2025, 'Lumines Arise'],
  ],
};
