// Infamous. The format is described in ../franchises.js.
export default {
  id: 'infamous', name: 'Infamous', aliases: ['Infamous'], prefix: ['infamous'],
  eras: [
    ['Infamous', 'Cole MacGrath', "Cole's story in Empire City and New Marais, on PS3"],
    ['Infamous Second Son', 'Seattle', 'Delsin Rowe and Fetch in Seattle, on PS4'],
  ],
  guide: {
    about: "Sucker Punch's games about people with powers in an open city, and about whether they become heroes or villains.",
    start: 'Infamous, then Infamous 2. Second Son has a new hero, seven years later.',
  },
  look: ['#1f5fa8', '#c23b2e'],
  map: {
    kind: 'rail', title: 'Hero or villain, city by city',
    note: 'Second Son starts afresh with a new conduit.',
    rows: [
      ['Cole MacGrath', 'Lightning', [['Infamous', 'Empire City'], ['Infamous 2', 'New Marais'], ['Infamous: Festival of Blood', 'New Marais, with vampires']]],
      ['Seattle', 'Smoke and neon', [['Infamous First Light', 'Fetch, before Second Son'], ['Infamous Second Son', 'Delsin Rowe']]],
    ],
  },
  entries: [
    [2009, 'Infamous'],
    [2011, 'Infamous 2'],
    [2011, 'Infamous: Festival of Blood', 'spinoff'],
    [2012, 'Infamous Collection', 'collection', { includes: ['Infamous', 'Infamous 2', 'Infamous: Festival of Blood'] }],
    [2014, 'Infamous Second Son'],
    [2014, 'Infamous First Light', 'spinoff'],
  ],
};
