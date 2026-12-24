// Wolfenstein. The format is described in ../franchises.js.
export default {
  id: 'wolfenstein', name: 'Wolfenstein', aliases: ['Wolfenstein'], prefix: ['wolfenstein', 'castle wolfenstein', 'beyond castle wolfenstein', 'return to castle wolfenstein'],
  eras: [
    ['Castle Wolfenstein', 'Muse Software', 'The Apple II stealth games that started the series'],
    ['Wolfenstein 3D', 'id Software', 'The first-person shooter is born: Wolfenstein 3D and Spear of Destiny'],
    ['Return to Castle Wolfenstein', 'Activision years', 'Gray Matter, Splash Damage and Raven bring the series back'],
    ['Wolfenstein: The New Order', 'MachineGames', 'An alternate history in which the Nazis won the war'],
  ],
  guide: {
    about: "B.J. Blazkowicz against the Nazis: Castle Wolfenstein in 1981, id's Wolfenstein 3D, and MachineGames' story of a world in which they won the war.",
    start: 'The New Order, then The New Colossus. The Old Blood is set before both.',
  },
  look: ['#7d1a1a', '#8a8f7a'],
  map: {
    kind: 'rail', title: 'A war that went wrong',
    note: "In MachineGames' story the Nazis win, and B.J. wakes up in 1960.",
    rows: [
      ['The castle', 'The Second World War', [['Castle Wolfenstein', 'Sneaking out'], ['Beyond Castle Wolfenstein', 'Into the bunker'], ['Wolfenstein 3D', 'B.J. Blazkowicz'], ['Return to Castle Wolfenstein', '1943'], ['Wolfenstein (2009)', 'Isenstadt']]],
      ['The war is lost', 'In story order', [['Wolfenstein: The Old Blood', '1946'], ['Wolfenstein: The New Order', '1946, then 1960'], ['Wolfenstein II: The New Colossus', '1961'], ['Wolfenstein: Youngblood', 'Paris, 1980']]],
    ],
  },
  entries: [
    [1981, 'Castle Wolfenstein'],
    [1984, 'Beyond Castle Wolfenstein'],
    [1992, 'Wolfenstein 3D'],
    [1992, 'Spear of Destiny', 'spinoff'],
    [2001, 'Return to Castle Wolfenstein'],
    [2003, 'Wolfenstein: Enemy Territory', 'spinoff'],
    [2009, 'Wolfenstein (2009)', 'main', { aka: ['Wolfenstein'] }],
    [2014, 'Wolfenstein: The New Order'],
    [2015, 'Wolfenstein: The Old Blood', 'spinoff'],
    [2017, 'Wolfenstein II: The New Colossus'],
    [2019, 'Wolfenstein: Youngblood', 'spinoff'],
    [2019, 'Wolfenstein: Cyberpilot', 'spinoff'],
  ],
};
