// Ace Combat. The format is described in ../franchises.js.
export default {
  id: 'ace-combat', name: 'Ace Combat', aliases: ['Ace Combat'], prefix: ['ace combat'],
  eras: [
    ['Air Combat', 'PlayStation', 'Arcade-style dogfights and the first stories, on PlayStation'],
    ['Ace Combat 04: Shattered Skies', 'PlayStation 2', "04, 5 and Zero tell Strangereal's wars on PS2, with X on PSP"],
    ['Ace Combat 6: Fires of Liberation', 'HD consoles', 'From 6 on Xbox 360 to 7 and 8, with the Assault Horizon games and Infinity'],
  ],
  guide: {
    about: "Bandai Namco's jet fighter games: arcade-style flying with a war story, most of them set in Strangereal, an invented world with its own countries and history.",
    start: 'Any numbered game. The wars share a world and its history, but each has its own pilots.',
  },
  look: ['#1c4a78', '#e0862f'],
  map: {
    kind: 'rail', title: 'The wars of Strangereal',
    note: 'The numbers are not the order of the wars. Three games leave Strangereal for our own world.',
    rows: [
      ['Strangereal', 'In the order of its history', [['Ace Combat Zero: The Belkan War', 'Belka, 1995'], ['Air Combat', 'The Skully Islands, 1995'], ['Ace Combat 2', 'A coup in Usea, 1997'], ['Ace Combat 04: Shattered Skies', 'Erusea and the asteroid guns'], ['Ace Combat 5: The Unsung War', 'Osea and Yuktobania, 2010'], ['Ace Combat 6: Fires of Liberation', 'Emmeria, 2015'], ['Ace Combat 7: Skies Unknown', 'Osea and Erusea, 2019'], ['Ace Combat X: Skies of Deception', 'Aurelia, 2020'], ['Ace Combat 8: Wings of Theve', 'Central Usea, 2029'], ['Ace Combat 3: Electrosphere', 'Usea, 2040']]],
      ['Our world', 'Real countries and cities', [['Ace Combat: Joint Assault', 'A task force against Valahia'], ['Ace Combat: Assault Horizon', 'From Africa to Washington'], ['Ace Combat Infinity', 'After the asteroids']]],
    ],
  },
  entries: [
    [1995, 'Air Combat', 'main', { aka: ['Ace Combat'] }],
    [1997, 'Ace Combat 2'],
    [1999, 'Ace Combat 3: Electrosphere'],
    [2001, 'Ace Combat 04: Shattered Skies', 'main', { aka: ['Ace Combat 4: Shattered Skies', 'Ace Combat: Distant Thunder'] }],
    [2004, 'Ace Combat 5: The Unsung War', 'main', { aka: ['Ace Combat: Squadron Leader'] }],
    [2006, 'Ace Combat Zero: The Belkan War', 'main', { aka: ['Ace Combat: The Belkan War'] }],
    [2006, 'Ace Combat X: Skies of Deception', 'spinoff'],
    [2007, 'Ace Combat 6: Fires of Liberation'],
    [2010, 'Ace Combat: Joint Assault', 'spinoff'],
    [2011, 'Ace Combat: Assault Horizon', 'spinoff'],
    [2011, 'Ace Combat: Assault Horizon Legacy', 'remake', { of: 'Ace Combat 2', era: 'PlayStation', aka: ['Ace Combat 3D: Cross Rumble', 'Ace Combat: Assault Horizon Legacy+'] }],
    [2014, 'Ace Combat Infinity', 'spinoff'],
    [2019, 'Ace Combat 7: Skies Unknown'],
    [2026, 'Ace Combat 8: Wings of Theve'],
  ],
};
