// Far Cry. The format is described in ../franchises.js.
export default {
  id: 'far-cry', name: 'Far Cry', aliases: ['Far Cry'], prefix: ['far cry'],
  eras: [
    ['Far Cry', 'Crytek and Far Cry 2', 'The tropical original, its console versions, and Africa'],
    ['Far Cry 3', 'The open-world formula', 'Outposts, towers and a villain on the cover: the Rook Islands, Kyrat and the Stone Age'],
    ['Far Cry 5', 'Hope County and Yara', 'Montana, its aftermath, and Yara'],
  ],
  guide: {
    about: "Ubisoft's open-world shooters, each with a new place and a new villain: Pacific islands, Africa, the Himalayas, Montana, a Caribbean island. Crytek made the first game; Ubisoft has made the rest.",
    start: 'Stories do not carry over, except New Dawn, which follows Far Cry 5.',
    lines: [
      ['Hope County', "Montana's cult, and the same county seventeen years after the bombs", ['Far Cry 5', 'Far Cry New Dawn']],
      ['Instincts', 'The first game reworked for Xbox, and the follow-up that Wii got too', ['Far Cry Instincts', 'Far Cry Instincts: Evolution', 'Far Cry Vengeance']],
    ],
  },
  look: ['#a83a1f', '#e3b23c'],
  map: {
    kind: 'rail', title: 'Lost somewhere new',
    note: 'Most stand alone: a place cut off from the world, and whoever rules it.',
    rows: [
      ['The numbered games', 'A place, and who runs it', [['Far Cry', 'A Pacific archipelago'], ['Far Cry 2', 'Central Africa'], ['Far Cry 3', 'The Rook Islands, and Vaas'], ['Far Cry 4', 'Kyrat, and Pagan Min'], ['Far Cry 5', 'Hope County, and Joseph Seed'], ['Far Cry 6', 'Yara, and Antón Castillo']]],
      ['Off the map', 'Between the numbers', [['Far Cry 3: Blood Dragon', 'A neon 2007'], ['Far Cry Primal', 'The Stone Age'], ['Far Cry New Dawn', 'Hope County, years after 5']]],
    ],
  },
  entries: [
    [2004, 'Far Cry'],
    [2005, 'Far Cry Instincts', 'spinoff'],
    [2006, 'Far Cry Instincts: Evolution', 'spinoff'],
    [2006, 'Far Cry Instincts: Predator', 'collection', { includes: ['Far Cry Instincts', 'Far Cry Instincts: Evolution'] }],
    [2006, 'Far Cry Vengeance', 'spinoff'],
    [2008, 'Far Cry 2'],
    [2012, 'Far Cry 3'],
    [2013, 'Far Cry 3: Blood Dragon', 'spinoff'],
    [2014, 'Far Cry 4'],
    [2016, 'Far Cry Primal', 'spinoff'],
    [2018, 'Far Cry 5'],
    [2018, 'Far Cry 3 Classic Edition', 'remaster', { of: 'Far Cry 3' }],
    [2019, 'Far Cry New Dawn', 'spinoff'],
    [2021, 'Far Cry 6'],
  ],
};
