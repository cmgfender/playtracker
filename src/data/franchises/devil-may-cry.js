// Devil May Cry. The format is described in ../franchises.js.
export default {
  id: 'devil-may-cry', name: 'Devil May Cry', aliases: ['Devil May Cry'], prefix: ['devil may cry'],
  eras: [
    ['Devil May Cry', 'Dante on PlayStation 2', 'The original trilogy'],
    ['Devil May Cry 4', 'Nero', 'Nero joins in 4, the DmC reboot, and 5'],
  ],
  guide: {
    about: "Capcom's stylish action games about the demon hunter Dante, later joined by Nero and V, where every fight is graded on style. DmC: Devil May Cry, by Ninja Theory, is a reboot outside the main story.",
    start: '3 is the earliest in the story and 5 the latest; either is a good first game.',
    lines: [
      ['The numbered games', 'Dante, Nero and V against the demon world', ['Devil May Cry', 'Devil May Cry 2', "Devil May Cry 3: Dante's Awakening", 'Devil May Cry 4', 'Devil May Cry 5']],
    ],
  },
  look: ['#8a1420', '#5b6f9c'],
  map: {
    kind: 'rail', title: 'In story order',
    note: "Capcom's own order: 3 comes first, and 2 sits before 4.",
    rows: [
      ['Sons of Sparda', 'In the order it happens', [["Devil May Cry 3: Dante's Awakening", 'Dante and Vergil, young'], ['Devil May Cry', 'Mallet Island'], ['Devil May Cry 2', 'Dumary Island'], ['Devil May Cry 4', 'Nero in Fortuna'], ['Devil May Cry 5', 'Nero, Dante and V']]],
      ['On its own', 'Another Dante', [['DmC: Devil May Cry', 'Limbo City']]],
    ],
  },
  entries: [
    [2001, 'Devil May Cry'],
    [2003, 'Devil May Cry 2'],
    [2005, "Devil May Cry 3: Dante's Awakening"],
    [2006, "Devil May Cry 3: Dante's Awakening Special Edition", 'rerelease', { of: "Devil May Cry 3: Dante's Awakening" }],
    [2008, 'Devil May Cry 4'],
    [2012, 'Devil May Cry HD Collection', 'collection', { includes: ['Devil May Cry', 'Devil May Cry 2', "Devil May Cry 3: Dante's Awakening Special Edition"] }],
    [2013, 'DmC: Devil May Cry', 'spinoff'],
    [2015, 'DmC: Devil May Cry – Definitive Edition', 'remaster', { of: 'DmC: Devil May Cry' }],
    [2015, 'Devil May Cry 4: Special Edition', 'rerelease', { of: 'Devil May Cry 4' }],
    [2019, 'Devil May Cry 5'],
    [2020, 'Devil May Cry 5: Special Edition', 'rerelease', { of: 'Devil May Cry 5' }],
  ],
};
