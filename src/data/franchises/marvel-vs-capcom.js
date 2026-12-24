// Marvel vs. Capcom. The format is described in ../franchises.js.
export default {
  id: 'marvel-vs-capcom', name: 'Marvel vs. Capcom', aliases: ['Marvel vs. Capcom'],
  prefix: ['marvel vs. capcom', 'ultimate marvel vs. capcom'],
  guide: {
    about: "Capcom's tag-team fighting games, where Marvel's heroes meet its own: Wolverine beside Ryu, hits by the hundred.",
    start: 'No story to follow. The Fighting Collection holds the arcade games, up to Marvel vs. Capcom 2.',
  },
  look: ['#6a1330', '#f6c445'],
  eras: [
    ['X-Men vs. Street Fighter', 'The arcade years', 'Drawn fighters, in teams of two and then three'],
    ['Marvel vs. Capcom 3: Fate of Two Worlds', 'In 3D', 'New engines, and online play at home'],
  ],
  entries: [
    [1996, 'X-Men vs. Street Fighter'],
    [1997, 'Marvel Super Heroes vs. Street Fighter'],
    [1998, 'Marvel vs. Capcom: Clash of Super Heroes', 'main', { aka: ['Marvel vs. Capcom'] }],
    [2000, 'Marvel vs. Capcom 2: New Age of Heroes', 'main', { aka: ['Marvel vs. Capcom 2'] }],
    [2011, 'Marvel vs. Capcom 3: Fate of Two Worlds', 'main', { aka: ['Marvel vs. Capcom 3'] }],
    [2011, 'Ultimate Marvel vs. Capcom 3', 'rerelease', { of: 'Marvel vs. Capcom 3: Fate of Two Worlds' }],
    [2012, 'Marvel vs. Capcom Origins', 'collection', { includes: ['Marvel vs. Capcom: Clash of Super Heroes'], era: 'The arcade years' }],
    [2017, 'Marvel vs. Capcom: Infinite'],
    [2024, 'Marvel vs. Capcom Fighting Collection: Arcade Classics', 'collection', { includes: ['X-Men vs. Street Fighter', 'Marvel Super Heroes vs. Street Fighter', 'Marvel vs. Capcom: Clash of Super Heroes', 'Marvel vs. Capcom 2: New Age of Heroes'], era: 'The arcade years' }],
  ],
};
