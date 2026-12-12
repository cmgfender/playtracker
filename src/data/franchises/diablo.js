// Diablo. The format is described in ../franchises.js.
export default {
  id: 'diablo', name: 'Diablo', aliases: ['Diablo'], prefix: ['diablo'],
  eras: [
    ['Diablo', 'Blizzard North', 'The gothic originals'],
    ['Diablo III', 'Blizzard', 'Diablo III, Immortal, IV, and II resurrected'],
  ],
  guide: {
    about: "Blizzard's dark action RPGs in the world of Sanctuary: kill, loot, repeat, alone or with friends. Blizzard North made the first two; Diablo IV is played online in a shared world.",
    start: 'The stories follow on, but each game explains enough to start with it.',
    lines: [
      ['The numbered games', 'Sanctuary and the war of Heaven and Hell', ['Diablo', 'Diablo II', 'Diablo III', 'Diablo IV']],
    ],
  },
  entries: [
    [1996, 'Diablo'],
    [2000, 'Diablo II'],
    [2012, 'Diablo III'],
    [2014, 'Diablo III: Ultimate Evil Edition', 'rerelease', { of: 'Diablo III', aka: ['Diablo III: Reaper of Souls – Ultimate Evil Edition', 'Diablo III: Reaper of Souls'] }],
    [2017, 'Diablo III: Eternal Collection', 'rerelease', { of: 'Diablo III' }],
    [2021, 'Diablo II: Resurrected', 'remaster', { of: 'Diablo II' }],
    [2022, 'Diablo Immortal', 'spinoff', { play: 'free' }],
    [2023, 'Diablo IV', 'main', { play: 'online' }],
  ],
};
