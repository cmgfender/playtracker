// BioShock. The format is described in ../franchises.js.
export default {
  id: 'bioshock', name: 'BioShock', aliases: ['BioShock', 'Bioshock'], prefix: ['bioshock'],
  look: ['#175a63', '#c98f3a'],
  map: {
    kind: 'rail', title: 'A lighthouse, a man, a city',
    note: 'Two games under the sea and one above the clouds.',
    rows: [
      ['Rapture', 'Under the Atlantic', [['BioShock', '1960'], ['BioShock 2', '1968']]],
      ['Columbia', 'In the sky', [['BioShock Infinite', '1912']]],
    ],
  },
  entries: [
    [2007, 'BioShock'],
    [2010, 'BioShock 2'],
    [2013, 'BioShock Infinite'],
    [2016, 'BioShock: The Collection', 'collection', { includes: ['BioShock Remastered', 'BioShock 2 Remastered', 'BioShock Infinite'] }],
    [2016, 'BioShock Remastered', 'remaster', { of: 'BioShock' }],
    [2016, 'BioShock 2 Remastered', 'remaster', { of: 'BioShock 2' }],
  ],
};
