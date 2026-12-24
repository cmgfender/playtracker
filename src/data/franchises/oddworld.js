// Oddworld. The format is described in ../franchises.js.
export default {
  id: 'oddworld', name: 'Oddworld', aliases: ['Oddworld'],
  prefix: ['oddworld'],
  guide: {
    about: 'Abe is a slave in a meat factory until he learns he is on the menu. His world has two games of his own, one with Munch and one with a bounty hunter.',
    start: "New 'n' Tasty is the first game made anew, and Soulstorm tells the second again.",
  },
  look: ['#3f3a1e', '#a6cf5a'],
  entries: [
    [1997, "Oddworld: Abe's Oddysee"],
    [1998, "Oddworld: Abe's Exoddus"],
    [2001, "Oddworld: Munch's Oddysee"],
    [2005, "Oddworld: Stranger's Wrath"],
    [2011, "Oddworld: Stranger's Wrath HD", 'remaster', { of: "Oddworld: Stranger's Wrath" }],
    [2014, "Oddworld: New 'n' Tasty", 'remake', { of: "Oddworld: Abe's Oddysee" }],
    [2021, 'Oddworld: Soulstorm', 'remake', { of: "Oddworld: Abe's Exoddus" }],
  ],
};
