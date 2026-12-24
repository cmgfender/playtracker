// Icewind Dale. The format is described in ../franchises.js.
export default {
  id: 'icewind-dale', name: 'Icewind Dale', aliases: ['Icewind Dale'],
  prefix: ['icewind dale'],
  guide: {
    about: "Black Isle's Dungeons & Dragons games in the frozen north, with more fighting than talking and a party you make yourself.",
    start: 'Start with the Enhanced Edition of the first.',
  },
  look: ['#2a4f6a', '#cfe3ee'],
  entries: [
    [2000, 'Icewind Dale'],
    [2002, 'Icewind Dale II'],
    [2014, 'Icewind Dale: Enhanced Edition', 'remaster', { of: 'Icewind Dale' }],
  ],
};
