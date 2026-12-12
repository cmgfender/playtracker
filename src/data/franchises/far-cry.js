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
      ['Instincts', 'The first game remade for Xbox and Wii', ['Far Cry Instincts', 'Far Cry Instincts: Evolution', 'Far Cry Vengeance']],
    ],
  },
  entries: [
    [2004, 'Far Cry'],
    [2005, 'Far Cry Instincts', 'spinoff'],
    [2006, 'Far Cry Instincts: Evolution', 'spinoff'],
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
