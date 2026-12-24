// Microsoft Flight Simulator. The format is described in ../franchises.js.
export default {
  id: 'microsoft-flight-simulator', name: 'Microsoft Flight Simulator', aliases: ['Microsoft Flight Simulator'], prefix: ['microsoft flight simulator', 'flight simulator x'],
  eras: [
    ['Microsoft Flight Simulator', 'Bruce Artwick', "The early PC versions, made by Bruce Artwick's subLOGIC and then BAO"],
    ['Microsoft Flight Simulator for Windows 95', 'ACES', "Made in-house after Microsoft bought BAO in 1995, up to FSX"],
    ['Microsoft Flight', 'After ACES', 'ACES closed in 2009: Microsoft Flight and the Steam edition of FSX'],
    ['Microsoft Flight Simulator (2020)', 'Asobo', "Asobo Studio's games, with scenery of the whole Earth streamed from Bing Maps"],
  ],
  guide: {
    about: 'Flying as it is, with real aircraft over real places. One of the longest-running series there is, begun by subLOGIC and since 1982 published by Microsoft.',
    start: 'The newest one. Each replaces the one before it.',
  },
  entries: [
    [1982, 'Microsoft Flight Simulator', 'main', { aka: ['Microsoft Flight Simulator 1.0'] }],
    [1984, 'Microsoft Flight Simulator 2.0'],
    [1988, 'Microsoft Flight Simulator 3.0'],
    [1989, 'Microsoft Flight Simulator 4.0'],
    [1993, 'Microsoft Flight Simulator 5.0'],
    [1996, 'Microsoft Flight Simulator for Windows 95'],
    [1997, 'Microsoft Flight Simulator 98'],
    [1999, 'Microsoft Flight Simulator 2000'],
    [2001, 'Microsoft Flight Simulator 2002'],
    [2003, 'Microsoft Flight Simulator 2004: A Century of Flight'],
    [2006, 'Microsoft Flight Simulator X', 'main', { aka: ['Flight Simulator X'] }],
    [2012, 'Microsoft Flight', 'spinoff'],
    [2014, 'Microsoft Flight Simulator X: Steam Edition', 'rerelease', { of: 'Microsoft Flight Simulator X' }],
    [2020, 'Microsoft Flight Simulator (2020)', 'main', { aka: ['Microsoft Flight Simulator', 'Microsoft Flight Simulator 2020'] }],
    [2024, 'Microsoft Flight Simulator 2024'],
  ],
};
