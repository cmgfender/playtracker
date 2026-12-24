// Zone of the Enders. The format is described in ../franchises.js.
export default {
  id: 'zone-of-the-enders', name: 'Zone of the Enders', aliases: ['Zone of the Enders'],
  prefix: ['zone of the enders'],
  guide: {
    about: 'Fast robot fights in the air by Konami, produced by Hideo Kojima, with Jehuty as the machine you fly.',
    start: 'The 2nd Runner is the one to play, and tells you what came before.',
  },
  look: ['#1f3560', '#6fd3f0'],
  entries: [
    [2001, 'Zone of the Enders'],
    [2001, 'Zone of the Enders: The Fist of Mars', 'spinoff'],
    [2003, 'Zone of the Enders: The 2nd Runner'],
    [2012, 'Zone of the Enders HD Collection', 'collection', { includes: ['Zone of the Enders', 'Zone of the Enders: The 2nd Runner'] }],
    [2018, 'Zone of the Enders: The 2nd Runner – Mars', 'remaster', { of: 'Zone of the Enders: The 2nd Runner', aka: ['Zone of the Enders: The 2nd Runner M∀RS'] }],
  ],
};
