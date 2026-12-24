// Tom Clancy's Splinter Cell. The format is described in ../franchises.js.
export default {
  id: 'splinter-cell', name: "Tom Clancy's Splinter Cell", aliases: ["Tom Clancy's Splinter Cell", 'Splinter Cell'], prefix: ["tom clancy's splinter cell", 'splinter cell'],
  eras: [
    ["Tom Clancy's Splinter Cell", 'Third Echelon', 'Sam Fisher in the shadows for Third Echelon, from Splinter Cell to Double Agent'],
    ["Tom Clancy's Splinter Cell: Conviction", 'Conviction and Blacklist', 'Faster stealth action: Sam on his own, then leading Fourth Echelon'],
  ],
  guide: {
    about: "Tom Clancy's stealth games about Sam Fisher, who hides in the shadows. Conviction is much faster.",
    start: 'Chaos Theory, the best reviewed, or Blacklist for a newer one.',
  },
  look: ['#1f4a3a', '#7fd66b'],
  map: {
    kind: 'lanes', title: 'Who Sam Fisher works for',
    note: 'Chaos Theory is also Splinter Cell 3D on the 3DS.',
    rows: [
      ['Third Echelon', 'In the shadows', ["Tom Clancy's Splinter Cell", "Tom Clancy's Splinter Cell: Pandora Tomorrow", "Tom Clancy's Splinter Cell: Chaos Theory", "Tom Clancy's Splinter Cell: Double Agent"]],
      ['On his own', 'Faster, and personal', ["Tom Clancy's Splinter Cell: Conviction"]],
      ['Fourth Echelon', 'Sam leads the team', ["Tom Clancy's Splinter Cell: Blacklist"]],
    ],
  },
  entries: [
    [2002, "Tom Clancy's Splinter Cell", 'main', { aka: ['Splinter Cell'] }],
    [2004, "Tom Clancy's Splinter Cell: Pandora Tomorrow", 'main', { aka: ['Splinter Cell: Pandora Tomorrow'] }],
    [2005, "Tom Clancy's Splinter Cell: Chaos Theory", 'main', { aka: ['Splinter Cell: Chaos Theory'] }],
    [2006, "Tom Clancy's Splinter Cell: Essentials", 'spinoff', { aka: ['Splinter Cell: Essentials'] }],
    [2006, "Tom Clancy's Splinter Cell: Double Agent", 'main', { aka: ['Splinter Cell: Double Agent'] }],
    [2010, "Tom Clancy's Splinter Cell: Conviction", 'main', { aka: ['Splinter Cell: Conviction'] }],
    [2011, "Tom Clancy's Splinter Cell 3D", 'rerelease', { of: "Tom Clancy's Splinter Cell: Chaos Theory", era: 'Third Echelon', aka: ['Splinter Cell 3D'] }],
    [2011, "Tom Clancy's Splinter Cell Classic Trilogy HD", 'collection', { era: 'Third Echelon', includes: ["Tom Clancy's Splinter Cell", "Tom Clancy's Splinter Cell: Pandora Tomorrow", "Tom Clancy's Splinter Cell: Chaos Theory"], aka: ['Splinter Cell Classic Trilogy HD'] }],
    [2013, "Tom Clancy's Splinter Cell: Blacklist", 'main', { aka: ['Splinter Cell: Blacklist'] }],
  ],
};
