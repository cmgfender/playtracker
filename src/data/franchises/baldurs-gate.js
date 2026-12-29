// Baldur's Gate. The format is described in ../franchises.js.
export default {
  id: 'baldurs-gate', name: "Baldur's Gate", aliases: ["Baldur's Gate"], prefix: ["baldur's gate"],
  eras: [
    ["Baldur's Gate", 'Interplay', "BioWare's Bhaalspawn saga and Snowblind's Dark Alliance games, for Interplay"],
    ["Baldur's Gate: Enhanced Edition", 'Beamdog', "Beamdog's Enhanced Editions of BioWare's games, and Siege of Dragonspear"],
    ["Baldur's Gate 3", 'Larian', "Larian's turn-based sequel, set over a century after the Bhaalspawn saga"],
  ],
  guide: {
    about: 'Role-playing games by the rules of Dungeons & Dragons, set in the Forgotten Realms. BioWare made the first two, and Larian Studios made the third.',
    start: "Baldur's Gate 3 is the newest, by another studio. The first two are best played in order.",
  },
  look: ['#6b2a1c', '#c79a4b'],
  map: {
    kind: 'rail', title: "Bhaal's children",
    note: 'The first games are one story with one hero. 3 picks up more than a century later.',
    rows: [
      ['The Bhaalspawn', 'One hero, start to end', [["Baldur's Gate", 'The Sword Coast'], ["Baldur's Gate: Tales of the Sword Coast", 'Its expansion'], ["Baldur's Gate: Siege of Dragonspear", 'Between I and II'], ["Baldur's Gate II: Shadows of Amn", 'Athkatla'], ["Baldur's Gate II: Throne of Bhaal", 'The end of it']]],
      ['A century later', 'A new party', [["Baldur's Gate 3", 'The road to the city']]],
      ['Dark Alliance', 'Action games on the side', [["Baldur's Gate: Dark Alliance", 'The city'], ["Baldur's Gate: Dark Alliance II", 'The Onyx Tower']]],
    ],
  },
  entries: [
    [1998, "Baldur's Gate"],
    [1999, "Baldur's Gate: Tales of the Sword Coast", 'spinoff'],
    [2000, "Baldur's Gate II: Shadows of Amn", 'main', { aka: ["Baldur's Gate II"] }],
    [2001, "Baldur's Gate II: Throne of Bhaal", 'spinoff'],
    [2001, "Baldur's Gate: Dark Alliance", 'spinoff'],
    [2004, "Baldur's Gate: Dark Alliance II", 'spinoff'],
    [2012, "Baldur's Gate: Enhanced Edition", 'remaster', { of: ["Baldur's Gate", "Baldur's Gate: Tales of the Sword Coast"] }],
    [2013, "Baldur's Gate II: Enhanced Edition", 'remaster', { of: ["Baldur's Gate II: Shadows of Amn", "Baldur's Gate II: Throne of Bhaal"] }],
    [2016, "Baldur's Gate: Siege of Dragonspear", 'spinoff'],
    [2019, "Baldur's Gate and Baldur's Gate II: Enhanced Editions", 'collection', { includes: ["Baldur's Gate: Enhanced Edition", "Baldur's Gate: Siege of Dragonspear", "Baldur's Gate II: Enhanced Edition"], aka: ["The Baldur's Gate: Enhanced Edition Pack"] }],
    [2021, "Baldur's Gate: Dark Alliance (2021)", 'rerelease', { of: "Baldur's Gate: Dark Alliance", era: 'Interplay' }],
    [2022, "Baldur's Gate: Dark Alliance II (2022)", 'rerelease', { of: "Baldur's Gate: Dark Alliance II", era: 'Interplay' }],
    [2023, "Baldur's Gate 3"],
  ],
  // Siege of Dragonspear is set between the first game and the second
  story: ["Baldur's Gate", "Baldur's Gate: Tales of the Sword Coast", "Baldur's Gate: Siege of Dragonspear", "Baldur's Gate II: Shadows of Amn", "Baldur's Gate II: Throne of Bhaal", "Baldur's Gate 3"],
};
