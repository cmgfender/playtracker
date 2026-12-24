// WarioWare. The format is described in ../franchises.js.
export default {
  id: 'warioware', name: 'WarioWare', aliases: ['WarioWare', 'Made in Wario'], prefix: ['warioware'],
  eras: [
    ['WarioWare, Inc.: Mega Microgame$!', 'Game Boy Advance and GameCube', 'Five-second microgames, and the tilt sensor of Twisted!'],
    ['WarioWare: Touched!', 'DS and Wii', 'Touch, the Wii Remote, and making microgames in D.I.Y.'],
    ['Game & Wario', 'Wii U and 3DS', 'Game & Wario on the GamePad, and Gold'],
    ['WarioWare: Get It Together!', 'Switch', 'Playing as the cast in Get It Together!, and poses in Move It!'],
  ],
  guide: {
    about: "Nintendo's five-second games: read one word, do the thing, and on to the next.",
    start: 'Any of them: the difference is in how you play, from touch to waving your arms.',
  },
  look: ['#8a6a12', '#8a3fb0'],
  entries: [
    [2003, 'WarioWare, Inc.: Mega Microgame$!', 'main', { aka: ['WarioWare, Inc.: Mega Microgames!'] }],
    [2003, 'WarioWare, Inc.: Mega Party Game$!', 'main', { aka: ['WarioWare, Inc.: Mega Party Games!'] }],
    [2004, 'WarioWare: Twisted!'],
    [2004, 'WarioWare: Touched!'],
    [2006, 'WarioWare: Smooth Moves'],
    [2009, 'WarioWare D.I.Y.', 'main', { aka: ['WarioWare: Do It Yourself', 'WarioWare DIY'] }],
    [2013, 'Game & Wario', 'spinoff'],
    [2018, 'WarioWare Gold'],
    [2021, 'WarioWare: Get It Together!'],
    [2023, 'WarioWare: Move It!'],
  ],
};
