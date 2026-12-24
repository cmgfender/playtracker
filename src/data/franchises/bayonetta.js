// Bayonetta. The format is described in ../franchises.js.
export default {
  id: 'bayonetta', name: 'Bayonetta', aliases: ['Bayonetta'], prefix: ['bayonetta'],
  guide: {
    about: "PlatinumGames' action games about a witch who fights angels and demons with guns, hair and perfectly timed dodges.",
    start: 'Bayonetta, then 2 and 3. Bayonetta Origins tells of Cereza as a child, and plays quite differently.',
  },
  look: ['#4a1d5c', '#d64a7a'],
  entries: [
    [2009, 'Bayonetta'],
    [2014, 'Bayonetta 2'],
    [2020, 'Bayonetta & Vanquish 10th Anniversary Bundle', 'collection', { includes: ['Bayonetta'] }],
    [2022, 'Bayonetta 3'],
    [2023, 'Bayonetta Origins: Cereza and the Lost Demon', 'spinoff'],
  ],
  story: ['Bayonetta Origins: Cereza and the Lost Demon', 'Bayonetta', 'Bayonetta 2', 'Bayonetta 3'],
};
