// Halo. The format is described in ../franchises.js.
export default {
  id: 'halo', name: 'Halo', aliases: ['Halo'], prefix: ['halo'],
  eras: [
    ['Halo: Combat Evolved', 'Bungie', "Bungie's original trilogy, ODST and Reach, and Ensemble's Halo Wars"],
    ['Halo: Combat Evolved Anniversary', '343 Industries', 'The Reclaimer saga, the anniversary remasters, the collection and Infinite'],
    ['Halo: Campaign Evolved', 'Halo Studios', 'Unreal Engine 5, and a return to where it began'],
  ],
  guide: {
    about: 'Bungie made Halo up to Reach; 343 Industries took over with Halo 4 and was renamed Halo Studios in 2024. The Master Chief Collection holds Combat Evolved to Halo 4, with ODST and Reach.',
    start: "The Master Chief's story runs in order: Combat Evolved, 2, 3, 4, 5 and Infinite. Reach, a prequel, is a good first game too.",
    lines: [
      ['Master Chief', "John-117's war, from the first ring to Zeta Halo", ['Halo: Combat Evolved', 'Halo 2', 'Halo 3', 'Halo 4', 'Halo 5: Guardians', 'Halo Infinite']],
      ['Without the Chief', "ODST's troopers in New Mombasa, and Noble Team on Reach before the first game", ['Halo 3: ODST', 'Halo: Reach']],
      ['Halo Wars', 'Strategy games following the crew of the Spirit of Fire', ['Halo Wars', 'Halo Wars 2']],
      ['Twin-stick', 'Top-down shooters made for phones and tablets first', ['Halo: Spartan Assault', 'Halo: Spartan Strike']],
    ],
    links: [
      ['Halo Waypoint', 'https://www.halowaypoint.com/', 'your Halo Infinite service record, after signing in'],
      ['Halo Archive', 'https://haloarchive.com/', 'a fan project bringing back Halo 2 and Halo 3 match stats'],
    ],
  },
  look: ['#3f6b4a', '#46b8d8'],
  map: {
    kind: 'grid', title: 'Whose war you fought',
    note: 'In the order the story takes place, with the year each game begins. Spartan Assault and Strike are training simulations, so they are left out.',
    cols: [['Halo Wars', '2531'], ['Halo: Reach', '2552'], ['Halo: Combat Evolved', '2552'], ['Halo 2', '2552'], ['Halo 3: ODST', '2552'], ['Halo 3', '2552'], ['Halo 4', '2557'], ['Halo 5: Guardians', '2558'], ['Halo Wars 2', '2559'], ['Halo Infinite', '2560']],
    rows: [
      ['Master Chief', 'John-117', ['Halo: Combat Evolved', 'Halo 2', 'Halo 3', 'Halo 4', 'Halo 5: Guardians', 'Halo Infinite']],
      ['The Arbiter', 'A turn in 2, player two in 3', ['Halo 2', 'Halo 3']],
      ['Other squads', 'Noble Team, the ODSTs, Fireteam Osiris', ['Halo: Reach', 'Halo 3: ODST', 'Halo 5: Guardians']],
      ['Spirit of Fire', 'Strategy from above', ['Halo Wars', 'Halo Wars 2']],
    ],
  },
  entries: [
    [2001, 'Halo: Combat Evolved', 'main', { aka: ['Halo CE', 'Halo'] }],
    [2004, 'Halo 2'],
    [2007, 'Halo 3'],
    [2009, 'Halo Wars', 'spinoff'],
    [2009, 'Halo 3: ODST'],
    [2010, 'Halo: Reach'],
    [2011, 'Halo: Combat Evolved Anniversary', 'remaster', { of: 'Halo: Combat Evolved' }],
    [2012, 'Halo 4'],
    [2013, 'Halo: Spartan Assault', 'spinoff'],
    [2014, 'Halo 2: Anniversary', 'remaster', { of: 'Halo 2' }],
    [2014, 'Halo: The Master Chief Collection', 'collection', { includes: ['Halo: Combat Evolved Anniversary', 'Halo 2: Anniversary', 'Halo 3', 'Halo 3: ODST', 'Halo: Reach', 'Halo 4'] }],
    [2015, 'Halo: Spartan Strike', 'spinoff'],
    [2015, 'Halo 5: Guardians'],
    [2016, 'Halo Wars: Definitive Edition', 'remaster', { of: 'Halo Wars' }],
    [2017, 'Halo Wars 2', 'spinoff'],
    [2021, 'Halo Infinite'],
    [2026, 'Halo: Campaign Evolved', 'remake', { of: 'Halo: Combat Evolved' }],
  ],
  // by the year the story is set: Halo Wars (2531), Reach and Combat Evolved (2552), Halo 2 and ODST
  // (2552), Halo 3 (2552-53), Halo 4 (2557), Halo 5 (2558), Halo Wars 2 (2559), Infinite (2560)
  story: ['Halo Wars', 'Halo: Reach', 'Halo: Combat Evolved', 'Halo 2', 'Halo 3: ODST', 'Halo 3', 'Halo 4', 'Halo 5: Guardians', 'Halo Wars 2', 'Halo Infinite'],
};
