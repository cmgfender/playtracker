// Chrono. The format is described in ../franchises.js.
export default {
  id: 'chrono', name: 'Chrono', aliases: ['Chrono'], prefix: ['chrono trigger', 'chrono cross', 'radical dreamers'],
  guide: {
    about: "Square's role-playing games about time travel, and the parallel worlds that come of it.",
    start: 'Chrono Trigger, then Chrono Cross, which is set in the same world with a new cast.',
  },
  look: ['#1f4f73', '#d9a13b'],
  entries: [
    [1995, 'Chrono Trigger'],
    [1996, 'Radical Dreamers', 'spinoff', { aka: ['Radical Dreamers: Le Trésor Interdit', 'Radical Dreamers: Nusumenai Hōseki'] }],
    [1999, 'Chrono Cross'],
    [2022, 'Chrono Cross: The Radical Dreamers Edition', 'collection', { includes: ['Chrono Cross', 'Radical Dreamers'] }],
  ],
};
