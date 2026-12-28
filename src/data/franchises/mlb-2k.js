// 2K Sports' baseball games. Sony's MLB The Show is in mlb-the-show.js. The format is described in ../franchises.js.
export default {
  id: 'mlb-2k', name: 'MLB 2K', aliases: ['MLB 2K', 'Major League Baseball 2K'], prefix: ['mlb 2k', 'major league baseball 2k'],
  guide: {
    about: "2K Sports' baseball games, one a year from 2005 to 2013. The Bigs are arcade games on the side.",
    start: 'MLB 2K13 is the last one.',
  },
  look: ['#14306b', '#d0342c'],
  annual: true,
  entries: [
    [2005, 'Major League Baseball 2K5', 'main', { aka: ['MLB 2K5'] }],
    [2006, 'Major League Baseball 2K6', 'main', { aka: ['MLB 2K6'] }],
    [2007, 'Major League Baseball 2K7', 'main', { aka: ['MLB 2K7'] }],
    [2007, 'The Bigs', 'spinoff'],
    [2008, 'Major League Baseball 2K8', 'main', { aka: ['MLB 2K8'] }],
    [2009, 'Major League Baseball 2K9', 'main', { aka: ['MLB 2K9'] }],
    [2009, 'The Bigs 2', 'spinoff'],
    [2010, 'Major League Baseball 2K10', 'main', { aka: ['MLB 2K10'] }],
    [2011, 'Major League Baseball 2K11', 'main', { aka: ['MLB 2K11'] }],
    [2012, 'Major League Baseball 2K12', 'main', { aka: ['MLB 2K12'] }],
    [2013, 'Major League Baseball 2K13', 'main', { aka: ['MLB 2K13'] }],
  ],
};
