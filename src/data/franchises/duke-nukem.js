// Duke Nukem. The format is described in ../franchises.js.
export default {
  id: 'duke-nukem', name: 'Duke Nukem', aliases: ['Duke Nukem'], prefix: ['duke nukem'],
  eras: [
    ['Duke Nukem', 'Platformers', 'The two 2D side-scrollers'],
    ['Duke Nukem 3D', 'The 3D Duke', 'Duke Nukem 3D, its console spin-offs and Manhattan Project'],
    ['Duke Nukem Forever', 'Gearbox', 'Forever, at last, and Duke Nukem 3D released again'],
  ],
  guide: {
    about: 'An action hero of few manners: first in side-scrolling games, then in the 1996 shooter Duke Nukem 3D that made his name.',
    start: 'Duke Nukem 3D, in the 20th Anniversary World Tour.',
  },
  entries: [
    [1991, 'Duke Nukem', 'main', { aka: ['Duke Nukum'] }],
    [1993, 'Duke Nukem II'],
    [1996, 'Duke Nukem 3D'],
    [1998, 'Duke Nukem: Time to Kill', 'spinoff'],
    [1999, 'Duke Nukem: Zero Hour', 'spinoff'],
    [2000, 'Duke Nukem: Land of the Babes', 'spinoff'],
    [2002, 'Duke Nukem: Manhattan Project', 'spinoff'],
    [2011, 'Duke Nukem Forever'],
    [2013, 'Duke Nukem 3D: Megaton Edition', 'rerelease', { of: 'Duke Nukem 3D' }],
    [2016, 'Duke Nukem 3D: 20th Anniversary World Tour', 'rerelease', { of: 'Duke Nukem 3D' }],
  ],
};
