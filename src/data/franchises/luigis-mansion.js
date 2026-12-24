// Luigi's Mansion. The format is described in ../franchises.js.
export default {
  id: 'luigis-mansion', name: "Luigi's Mansion", aliases: ["Luigi's Mansion"], prefix: ["luigi's mansion"],
  guide: {
    about: "Nintendo's gentle ghost hunts: Luigi, a torch and a vacuum cleaner.",
    start: "Any of them. Luigi's Mansion 3 is on Switch, and all three stand alone.",
  },
  look: ['#1d5a34', '#8f6fc4'],
  entries: [
    [2001, "Luigi's Mansion"],
    [2013, "Luigi's Mansion: Dark Moon", 'main', { aka: ["Luigi's Mansion 2"] }],
    [2018, "Luigi's Mansion (2018)", 'remake', { of: "Luigi's Mansion" }],
    [2019, "Luigi's Mansion 3"],
    [2024, "Luigi's Mansion 2 HD", 'remaster', { of: "Luigi's Mansion: Dark Moon" }],
  ],
};
