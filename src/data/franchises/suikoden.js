// Suikoden. The format is described in ../franchises.js.
export default {
  id: 'suikoden', name: 'Suikoden', aliases: ['Suikoden', 'Gensō Suikoden'], prefix: ['suikoden', 'genso suikoden'],
  eras: [
    ['Suikoden', 'Gate Rune and Dunan', 'The Gate Rune War and the Dunan Unification War, on PlayStation'],
    ['Suikoden III', 'PlayStation 2 and DS', 'III, IV and V, with the Tactics and Tierkreis spin-offs'],
  ],
  guide: {
    about: "Konami's role-playing games about 108 allies gathered into one castle and one war. They share a world and its history.",
    start: 'Suikoden, then II, remastered together. The story of II follows a few years on.',
  },
  look: ['#1f4a5a', '#c9a24a'],
  entries: [
    [1995, 'Suikoden', 'main', { aka: ['Gensō Suikoden'] }],
    [1998, 'Suikoden II'],
    [2002, 'Suikoden III'],
    [2004, 'Suikoden IV'],
    [2005, 'Suikoden Tactics', 'spinoff'],
    [2006, 'Suikoden V'],
    [2008, 'Suikoden Tierkreis', 'spinoff'],
    [2025, 'Suikoden I & II HD Remaster: Gate Rune and Dunan Unification Wars', 'remaster', { of: ['Suikoden', 'Suikoden II'], era: 'Gate Rune and Dunan', aka: ['Suikoden I & II HD Remaster'] }],
  ],
  // IV is set 150 years before the first game, Tactics just after it, V six years before; III fifteen years after II
  story: ['Suikoden IV', 'Suikoden Tactics', 'Suikoden V', 'Suikoden', 'Suikoden II', 'Suikoden III'],
};
