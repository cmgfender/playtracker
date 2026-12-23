// Red Dead. The format is described in ../franchises.js.
export default {
  id: 'red-dead', name: 'Red Dead', aliases: ['Red Dead'], prefix: ['red dead'],
  guide: {
    about: "Rockstar's westerns. Red Dead Redemption follows John Marston in 1911; Red Dead Redemption 2, a prequel, follows Arthur Morgan and the Van der Linde gang in 1899.",
    start: 'Either Redemption can come first: 2 takes place before the first.',
    lines: [
      ['Redemption', 'The Van der Linde gang, before and after its fall', ['Red Dead Redemption', 'Red Dead Redemption 2']],
    ],
  },
  look: ['#a3180f', '#f0c48a'],
  map: {
    kind: 'rail', title: 'The end of the West',
    note: 'Redemption 2 is a prequel: play it first and the story runs in order.',
    rows: [
      ['The Van der Linde gang', 'In story order', [['Red Dead Online', '1898'], ['Red Dead Redemption 2', '1899'], ['Red Dead Redemption', '1911']]],
      ['On their own', 'Other tales', [['Red Dead Revolver', 'Red Harlow, bounty hunter'], ['Red Dead Redemption: Undead Nightmare', 'The dead rise']]],
    ],
  },
  entries: [
    [2004, 'Red Dead Revolver'],
    [2010, 'Red Dead Redemption'],
    [2010, 'Red Dead Redemption: Undead Nightmare', 'spinoff'],
    [2018, 'Red Dead Redemption 2'],
    [2019, 'Red Dead Online', 'spinoff', { play: 'online' }],
  ],
};
