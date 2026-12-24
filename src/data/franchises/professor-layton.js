// Professor Layton. The format is described in ../franchises.js.
export default {
  id: 'professor-layton', name: 'Professor Layton', aliases: ['Professor Layton', 'Layton'], prefix: ['professor layton', 'layton'],
  eras: [
    ['Professor Layton and the Curious Village', 'The first trilogy', 'Layton and Luke on DS: Curious Village, Diabolical Box and Unwound Future'],
    ['Professor Layton and the Last Specter', 'The prequel trilogy', 'Set before Curious Village: Last Specter, Miracle Mask and Azran Legacy'],
    ["Layton's Mystery Journey: Katrielle and the Millionaires' Conspiracy", 'Katrielle', "Layton's daughter Katrielle solves cases in London"],
  ],
  guide: {
    about: "Level-5's puzzle adventures with a gentleman professor and his apprentice Luke: every person in every town has a riddle.",
    start: 'The Curious Village, or The Last Specter, where the story begins. Each mystery is solved within its game.',
  },
  look: ['#5b3b1e', '#c98d3c'],
  map: {
    kind: 'rail', title: 'Two trilogies, back to front',
    note: 'The second trilogy is set before the first, so either is a place to begin.',
    rows: [
      ['The first trilogy and after', 'Layton and Luke', [['Professor Layton and the Curious Village', 'St. Mystere'], ['Professor Layton and the Diabolical Box', 'Dropstone and Folsense'], ['Professor Layton and the Unwound Future', 'London'], ['Professor Layton and the New World of Steam', 'Steam Bison, America']]],
      ['The prequels', 'How they met', [['Professor Layton and the Last Specter', 'Misthallery'], ['Professor Layton and the Miracle Mask', "Monte d'Or"], ['Professor Layton and the Azran Legacy', 'Around the world']]],
      ['The next generation', 'His daughter', [["Layton's Mystery Journey: Katrielle and the Millionaires' Conspiracy", 'London, with Katrielle']]],
    ],
  },
  entries: [
    [2007, 'Professor Layton and the Curious Village'],
    [2007, 'Professor Layton and the Diabolical Box', 'main', { aka: ["Professor Layton and Pandora's Box"] }],
    [2008, 'Professor Layton and the Unwound Future', 'main', { aka: ['Professor Layton and the Lost Future'] }],
    [2009, 'Professor Layton and the Last Specter', 'main', { aka: ["Professor Layton and the Spectre's Call"] }],
    [2011, 'Professor Layton and the Miracle Mask'],
    [2013, 'Professor Layton and the Azran Legacy'],
    [2017, "Layton's Mystery Journey: Katrielle and the Millionaires' Conspiracy"],
    [2018, "Layton's Mystery Journey: Katrielle and the Millionaires' Conspiracy – Deluxe Edition", 'rerelease', { of: "Layton's Mystery Journey: Katrielle and the Millionaires' Conspiracy" }],
    [2026, 'Professor Layton and the New World of Steam'],
  ],
  story: ['Professor Layton and the Last Specter', 'Professor Layton and the Miracle Mask', 'Professor Layton and the Azran Legacy',
    'Professor Layton and the Curious Village', 'Professor Layton and the Diabolical Box', 'Professor Layton and the Unwound Future', 'Professor Layton and the New World of Steam',
    "Layton's Mystery Journey: Katrielle and the Millionaires' Conspiracy"],
};
