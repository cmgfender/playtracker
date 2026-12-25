// Shenmue. The format is described in ../franchises.js.
export default {
  id: 'shenmue', name: 'Shenmue', aliases: ['Shenmue'], prefix: ['shenmue'],
  guide: {
    about: "Yu Suzuki's story of Ryo Hazuki, looking for the man who killed his father. Known for its everyday life: shops, jobs and a clock.",
    start: 'Shenmue, then II and III: one story, not yet finished.',
  },
  look: ['#2a3f5a', '#b8863a'],
  entries: [
    [1999, 'Shenmue'],
    [2001, 'Shenmue II'],
    [2018, 'Shenmue I & II', 'collection', { includes: ['Shenmue', 'Shenmue II'] }],
    [2019, 'Shenmue III'],
  ],
};
