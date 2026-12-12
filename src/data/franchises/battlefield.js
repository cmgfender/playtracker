// Battlefield. The format is described in ../franchises.js.
export default {
  id: 'battlefield', name: 'Battlefield', aliases: ['Battlefield'], prefix: ['battlefield'],
  eras: [
    ['Battlefield 1942', 'The PC originals', 'Big maps, vehicles and Conquest, from 1942 to 2142'],
    ['Battlefield: Bad Company', 'Frostbite', 'Destruction, from Bad Company to Battlefield 4 and Hardline'],
    ['Battlefield 1', 'Back to history', 'The First and Second World Wars'],
    ['Battlefield 2042', 'Near future and now', '2042 and Battlefield 6'],
  ],
  hubs: [
    { title: 'Battlefield', from: 2025, ids: { xbox: ['1840884885'] }, note: 'The Battlefield app: its time is not split by game' },
  ],
  guide: {
    about: "DICE's large-scale war shooters, built around multiplayer: big maps, vehicles and squads, in settings from the Second World War to the near future.",
    start: 'Each game stands alone, so start with any of them.',
    lines: [
      ['History', 'The world wars and Vietnam', ['Battlefield 1942', 'Battlefield Vietnam', 'Battlefield 1', 'Battlefield V']],
      ['Modern war', 'The present day', ['Battlefield 2', 'Battlefield 3', 'Battlefield 4', 'Battlefield 6']],
      ['Near future', 'Wars still to come', ['Battlefield 2142', 'Battlefield 2042']],
      ['Bad Company', 'The four soldiers of B Company, with buildings you can blow apart', ['Battlefield: Bad Company', 'Battlefield: Bad Company 2']],
    ],
  },
  entries: [
    [2002, 'Battlefield 1942'],
    [2004, 'Battlefield Vietnam'],
    [2005, 'Battlefield 2'],
    [2005, 'Battlefield 2: Modern Combat', 'spinoff'],
    [2006, 'Battlefield 2142'],
    [2008, 'Battlefield: Bad Company'],
    [2009, 'Battlefield Heroes', 'spinoff', { play: 'free' }],
    [2009, 'Battlefield 1943', 'spinoff'],
    [2010, 'Battlefield: Bad Company 2'],
    [2011, 'Battlefield 3'],
    [2013, 'Battlefield 4'],
    [2015, 'Battlefield Hardline'],
    [2016, 'Battlefield 1'],
    [2018, 'Battlefield V'],
    [2021, 'Battlefield 2042'],
    [2025, 'Battlefield 6'],
    [2025, 'Battlefield REDSEC', 'spinoff', { play: 'free' }],
  ],
};
