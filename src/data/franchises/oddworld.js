// Oddworld. The format is described in ../franchises.js.
export default {
  id: 'oddworld', name: 'Oddworld', aliases: ['Oddworld'],
  prefix: ['oddworld'],
  guide: {
    about: 'The adventures of Abe in a strange world. Two more games visit it: one with Munch, and one with a bounty hunter called Stranger.',
    start: "New 'n' Tasty is the first game made anew, and Soulstorm reimagines the second.",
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
