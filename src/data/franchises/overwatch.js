// Overwatch. The format is described in ../franchises.js.
export default {
  id: 'overwatch', name: 'Overwatch', aliases: ['Overwatch'], prefix: ['overwatch'],
  guide: {
    about: "Blizzard's team shooter: two teams of heroes, each with powers of their own, fight over objectives. Overwatch 2 replaced the first game in 2022, free to play, and went back to being called just Overwatch in 2026.",
    start: 'The free-to-play game, Overwatch 2 at first, is the one still running.',
  },
  look: ['#d97a1f', '#6fb7e6'],
  entries: [
    [2016, 'Overwatch', 'main', { aka: ['Overwatch: Origins Edition'] }],
    // called Overwatch again from February 2026
    [2022, 'Overwatch 2', 'main', { play: 'free', aka: ['Overwatch'] }],
  ],
};
