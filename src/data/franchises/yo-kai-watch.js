// Yo-kai Watch. The format is described in ../franchises.js.
export default {
  id: 'yo-kai-watch', name: 'Yo-kai Watch', aliases: ['Yo-kai Watch', 'Yokai Watch', 'Youkai Watch'], prefix: ['yo kai watch', 'yokai watch', 'youkai watch'],
  eras: [
    ['Yo-kai Watch', 'Nintendo 3DS', 'Nate and Katie in Springdale: 1, 2, 3 and Blasters'],
    ['Yo-kai Watch 4', 'Nintendo Switch', '4 on Switch, bringing together heroes from different times'],
  ],
  guide: {
    about: "Level-5's role-playing games about befriending the spirits behind life's small annoyances.",
    start: 'Any of them: each summer stands alone.',
  },
  entries: [
    [2013, 'Yo-kai Watch'],
    [2014, 'Yo-kai Watch 2: Bony Spirits and Fleshy Souls', 'main', { aka: ['Yo-kai Watch 2: Bony Spirits', 'Yo-kai Watch 2: Fleshy Souls'] }],
    [2014, 'Yo-kai Watch 2: Psychic Specters', 'rerelease', { of: 'Yo-kai Watch 2: Bony Spirits and Fleshy Souls' }],
    [2015, 'Yo-kai Watch Blasters', 'spinoff', { aka: ['Yo-kai Watch Blasters: Red Cat Corps', 'Yo-kai Watch Blasters: White Dog Squad', 'Yo-kai Watch Busters'] }],
    [2016, 'Yo-kai Watch 3'],
    [2019, 'Yo-kai Watch 4'],
    [2019, 'Yo-kai Watch 1 for Nintendo Switch', 'rerelease', { of: 'Yo-kai Watch', era: 'Nintendo 3DS' }],
  ],
};
