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
  look: ['#7f120d', '#f07a2a'],
  map: {
    kind: 'rail', title: 'Who you are up against',
    note: 'One story, told in order. Immortal fills the gap between II and III.',
    rows: [
      ['Sanctuary', 'In the order it happens', [['Diablo', 'Diablo, under Tristram'], ['Diablo II', 'The three Prime Evils'], ['Diablo Immortal', 'Shards of the Worldstone'], ['Diablo III', 'The Black Soulstone'], ['Diablo IV', 'Lilith returns']]],
    ],
  },
  entries: [
    [1996, 'Diablo', 'main', { expansions: ['Diablo: Hellfire'] }],
    [2000, 'Diablo II', 'main', { expansions: ['Diablo II: Lord of Destruction'] }],
    [2012, 'Diablo III'],
    [2014, 'Diablo III: Ultimate Evil Edition', 'rerelease', { of: 'Diablo III', aka: ['Diablo III: Reaper of Souls – Ultimate Evil Edition', 'Diablo III: Reaper of Souls'] }],
    [2017, 'Diablo III: Eternal Collection', 'rerelease', { of: 'Diablo III' }],
    [2021, 'Diablo II: Resurrected', 'remaster', { of: 'Diablo II' }],
    [2022, 'Diablo Immortal', 'spinoff', { play: 'free' }],
    [2023, 'Diablo IV', 'main', { play: 'online', expansions: ['Diablo IV: Vessel of Hatred'] }],
  ],
};
