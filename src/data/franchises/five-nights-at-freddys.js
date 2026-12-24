// Five Nights at Freddy's. The format is described in ../franchises.js.
export default {
  id: 'five-nights-at-freddys', name: "Five Nights at Freddy's", aliases: ["Five Nights at Freddy's", 'FNaF'],
  prefix: ["five nights at freddy's", 'fnaf'],
  guide: {
    about: "Scott Cawthon's night-shift horror: watch the cameras of a pizza restaurant until morning while its animatronics come for you. Later games let you walk around in it.",
    start: 'Start with the first: each game adds a piece to the story behind the restaurant.',
  },
  look: ['#4a1f4f', '#f2b13c'],
  eras: [
    ["Five Nights at Freddy's", 'The night shifts', 'One room, a few cameras and the time until six in the morning'],
    ["Five Nights at Freddy's: Help Wanted", 'Walking the halls', 'Bigger games by Steel Wool and others, in VR and on foot'],
  ],
  entries: [
    [2014, "Five Nights at Freddy's"],
    [2014, "Five Nights at Freddy's 2"],
    [2015, "Five Nights at Freddy's 3"],
    [2015, "Five Nights at Freddy's 4"],
    [2016, 'FNaF World', 'spinoff'],
    [2016, "Five Nights at Freddy's: Sister Location"],
    [2017, "Freddy Fazbear's Pizzeria Simulator", 'main', { aka: ["Five Nights at Freddy's: Pizzeria Simulator"] }],
    [2018, 'Ultimate Custom Night', 'spinoff'],
    [2019, "Five Nights at Freddy's: Help Wanted", 'main', { aka: ["Five Nights at Freddy's VR: Help Wanted"] }],
    [2021, "Five Nights at Freddy's: Security Breach"],
    [2023, "Five Nights at Freddy's: Help Wanted 2"],
    [2024, "Five Nights at Freddy's: Into the Pit", 'spinoff'],
    [2025, "Five Nights at Freddy's: Secret of the Mimic"],
  ],
};
