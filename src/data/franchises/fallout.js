// Fallout. The format is described in ../franchises.js.
export default {
  id: 'fallout', name: 'Fallout', aliases: ['Fallout'], prefix: ['fallout'],
  eras: [
    ['Fallout', 'Interplay and Black Isle', 'The isometric originals, and the first spin-offs'],
    ['Fallout 3', 'Bethesda', "Open worlds since Fallout 3: the Capital Wasteland, Obsidian's New Vegas, the Commonwealth and Appalachia"],
  ],
  guide: {
    about: 'America after a nuclear war in 2077, seen through the survivors of the Vaults. Interplay made the first two as top-down RPGs; Bethesda took it to first person with Fallout 3, and Obsidian made New Vegas.',
    start: 'Each game is its own story somewhere new, so start anywhere. Fallout 76 is online and set before the others.',
    lines: [
      ['Top-down', 'The turn-based originals', ['Fallout', 'Fallout 2', 'Fallout Tactics: Brotherhood of Steel']],
      ['Open worlds', 'First person: Washington, the Mojave, Boston, Appalachia', ['Fallout 3', 'Fallout: New Vegas', 'Fallout 4', 'Fallout 76']],
    ],
  },
  look: ['#2f6b52', '#f0d24a'],
  map: {
    kind: 'rail', title: 'Years after the bombs',
    note: 'The bombs fell in 2077. In story order, 76 comes first.',
    rows: [
      ['The West', 'California and the Mojave', [['Fallout', 'Southern California, 2161'], ['Fallout 2', 'Northern California, 2241'], ['Fallout: New Vegas', 'The Mojave, 2281']]],
      ['The East', 'Where Bethesda took it', [['Fallout 76', 'West Virginia, 2102'], ['Fallout 3', 'Washington, D.C., 2277'], ['Fallout 4', 'Boston, 2287']]],
      ['Beside them', 'Other ways to play', [['Fallout Tactics: Brotherhood of Steel', 'The Midwest, 2197'], ['Fallout: Brotherhood of Steel', 'Texas, 2208'], ['Fallout Shelter', 'A vault of your own']]],
    ],
  },
  entries: [
    [1997, 'Fallout'],
    [1998, 'Fallout 2'],
    [2001, 'Fallout Tactics: Brotherhood of Steel', 'spinoff'],
    [2004, 'Fallout: Brotherhood of Steel', 'spinoff'],
    [2008, 'Fallout 3'],
    [2010, 'Fallout: New Vegas'],
    [2015, 'Fallout Shelter', 'spinoff', { play: 'free' }],
    [2015, 'Fallout 4'],
    [2017, 'Fallout 4 VR', 'rerelease', { of: 'Fallout 4' }],
    [2018, 'Fallout 76', 'main', { play: 'online' }],
  ],
};
