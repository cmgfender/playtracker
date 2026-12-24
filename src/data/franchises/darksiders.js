// Darksiders. The format is described in ../franchises.js.
export default {
  id: 'darksiders', name: 'Darksiders', aliases: ['Darksiders'],
  prefix: ['darksiders'],
  guide: {
    about: 'Each game follows one of the Four Horsemen after the end of the world has come too early: War, Death, Fury and, in Genesis, Strife.',
    start: 'They tell one stretch of events from different sides, so the first game is the place to begin.',
  },
  look: ['#5a1f1a', '#e8a33d'],
  map: {
    kind: 'lanes', title: 'Which Horseman you ride with',
    note: 'Four riders, four games.',
    rows: [
      ['War', 'Blamed for starting the end', ['Darksiders']],
      ['Death', "Out to clear his brother's name", ['Darksiders II']],
      ['Fury', 'Hunting the Seven Deadly Sins', ['Darksiders III']],
      ['Strife', 'With War, before the first game', ['Darksiders Genesis']],
    ],
  },
  entries: [
    [2010, 'Darksiders'],
    [2012, 'Darksiders II'],
    [2015, 'Darksiders II: Deathinitive Edition', 'remaster', { of: 'Darksiders II' }],
    [2016, 'Darksiders Warmastered Edition', 'remaster', { of: 'Darksiders' }],
    [2018, 'Darksiders III'],
    [2019, 'Darksiders Genesis', 'spinoff'],
  ],
};
