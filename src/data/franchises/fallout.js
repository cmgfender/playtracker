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
