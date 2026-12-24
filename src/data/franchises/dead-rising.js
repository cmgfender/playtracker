// Dead Rising. The format is described in ../franchises.js.
export default {
  id: 'dead-rising', name: 'Dead Rising', aliases: ['Dead Rising'], prefix: ['dead rising'],
  eras: [
    ['Dead Rising', 'Willamette', "Frank West's 72 hours in a mall overrun by zombies, and its Wii remake"],
    ['Dead Rising 2: Case Zero', 'Fortune City and after', 'Chuck Greene in Fortune City, Nick Ramos in 3 and Frank West again in 4'],
  ],
  guide: {
    about: "Capcom's zombie games in crowded malls and towns, where almost anything can be a weapon. Most of them run against the clock.",
    start: 'Dead Rising, or its Deluxe Remaster. Frank West leads the first and fourth, Chuck Greene the second.',
  },
  look: ['#b3541e', '#7d8f3b'],
  map: {
    kind: 'rail', title: 'Where the outbreak is',
    note: 'A new town full of zombies each time.',
    rows: [
      ['The numbered games', 'Town by town', [['Dead Rising', 'Willamette, with Frank West'], ['Dead Rising 2', 'Fortune City, with Chuck Greene'], ['Dead Rising 3', 'Los Perdidos, with Nick Ramos'], ['Dead Rising 4', 'Willamette again, with Frank']]],
      ['Either side of 2', 'Short stories', [['Dead Rising 2: Case Zero', 'Before it'], ['Dead Rising 2: Case West', 'After it']]],
    ],
  },
  entries: [
    [2006, 'Dead Rising'],
    [2009, 'Dead Rising: Chop Till You Drop', 'remake', { of: 'Dead Rising' }],
    [2010, 'Dead Rising 2: Case Zero', 'spinoff'],
    [2010, 'Dead Rising 2'],
    [2010, 'Dead Rising 2: Case West', 'spinoff'],
    [2011, 'Dead Rising 2: Off the Record', 'rerelease', { of: 'Dead Rising 2' }],
    [2013, 'Dead Rising 3'],
    [2016, 'Dead Rising 4'],
    [2024, 'Dead Rising Deluxe Remaster', 'remaster', { of: 'Dead Rising', era: 'Willamette' }],
  ],
};
