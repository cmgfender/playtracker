// Sid Meier's Civilization. The format is described in ../franchises.js.
export default {
  id: 'civilization', name: "Sid Meier's Civilization", aliases: ["Sid Meier's Civilization", 'Civilization'], prefix: ["sid meier's civilization", 'civilization'],
  eras: [
    ["Sid Meier's Civilization", 'MicroProse', 'The first two, made at MicroProse'],
    ["Sid Meier's Alpha Centauri", 'Firaxis', 'Firaxis takes over: Alpha Centauri, III, IV and the console Revolution'],
    ["Sid Meier's Civilization V", 'Hexes', 'One unit to a hex from V, districts in VI, ages in VII'],
  ],
  guide: {
    about: "Sid Meier's turn-based strategy: lead a civilization from the Stone Age to the space age, one more turn at a time. MicroProse made the first two and Firaxis the rest; each new number reworks the rules.",
    start: 'There is no story, so start with any numbered game.',
    lines: [
      ['The numbered games', 'From the Stone Age to the stars', ["Sid Meier's Civilization", "Sid Meier's Civilization II", "Sid Meier's Civilization III", "Sid Meier's Civilization IV", "Sid Meier's Civilization V", "Sid Meier's Civilization VI", "Sid Meier's Civilization VII"]],
      ['Other worlds', 'Settling a new planet', ["Sid Meier's Alpha Centauri", "Sid Meier's Civilization: Beyond Earth"]],
    ],
  },
  look: ['#24568f', '#d9b45a'],
  map: {
    kind: 'numbers', title: 'The numbered games, and what grew from them',
    note: 'Each number rebuilds the rules; most of what came between is built from one of them.',
    rows: [
      ['I', "Sid Meier's Civilization", []],
      ['II', "Sid Meier's Civilization II", ["Sid Meier's Alpha Centauri"]],
      ['III', "Sid Meier's Civilization III", []],
      ['IV', "Sid Meier's Civilization IV", ["Sid Meier's Civilization IV: Colonization"]],
      ['V', "Sid Meier's Civilization V", ["Sid Meier's Civilization: Beyond Earth"]],
      ['VI', "Sid Meier's Civilization VI", []],
      ['VII', "Sid Meier's Civilization VII", []],
    ],
  },
  entries: [
    [1991, "Sid Meier's Civilization"],
    [1996, "Sid Meier's Civilization II"],
    [1999, "Sid Meier's Alpha Centauri", 'spinoff'],
    [2001, "Sid Meier's Civilization III", 'main', { aka: ["Sid Meier's Civilization III: Complete"] }],
    [2005, "Sid Meier's Civilization IV"],
    [2008, "Sid Meier's Civilization Revolution", 'spinoff'],
    [2008, "Sid Meier's Civilization IV: Colonization", 'spinoff'],
    [2010, "Sid Meier's Civilization V"],
    [2014, "Sid Meier's Civilization: Beyond Earth", 'spinoff'],
    [2016, "Sid Meier's Civilization VI"],
    [2025, "Sid Meier's Civilization VII"],
  ],
};
