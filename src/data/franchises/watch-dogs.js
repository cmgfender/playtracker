// Watch Dogs. The format is described in ../franchises.js.
export default {
  id: 'watch-dogs', name: 'Watch Dogs', aliases: ['Watch Dogs', 'Watch_Dogs'], prefix: ['watch dogs'],
  guide: {
    about: "Ubisoft's open cities where the phone is the weapon: hack cameras, traffic and people. Chicago, San Francisco, then London.",
    start: 'Watch Dogs 2. Each has a new city and new people.',
  },
  look: ['#1f4e5f', '#d6d13a'],
  map: {
    kind: 'rail', title: 'City by city',
    note: 'Each stands alone, with a few faces passing through.',
    rows: [
      ['ctOS', 'A city to hack', [['Watch Dogs', 'Chicago, as Aiden Pearce'], ['Watch Dogs 2', 'San Francisco, as Marcus Holloway'], ['Watch Dogs: Legion', 'London, as anyone at all']]],
    ],
  },
  entries: [
    [2014, 'Watch Dogs'],
    [2016, 'Watch Dogs 2'],
    [2020, 'Watch Dogs: Legion'],
  ],
};
