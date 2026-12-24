// SteamWorld. The format is described in ../franchises.js.
export default {
  id: 'steamworld', name: 'SteamWorld', aliases: ['SteamWorld'],
  prefix: ['steamworld'],
  guide: {
    about: 'Steam-driven robots in a different kind of game each time: digging, bouncing bullets off walls, cards, city-building.',
    start: 'Dig 2 and Heist are the favourites; the stories barely touch each other.',
  },
  look: ['#5a3518', '#58c4b8'],
  map: {
    kind: 'lanes', title: 'One world, many kinds of game',
    note: 'What you do in each.',
    rows: [
      ['Dig', 'Down the mine and back up', ['SteamWorld Dig', 'SteamWorld Dig 2']],
      ['Heist', 'Turn-based shoot-outs, aimed by hand', ['SteamWorld Heist', 'SteamWorld Heist II']],
      ['One of a kind', 'Towers, cards and a city', ['SteamWorld Tower Defense', 'SteamWorld Quest: Hand of Gilgamech', 'SteamWorld Build']],
    ],
  },
  entries: [
    [2010, 'SteamWorld Tower Defense'],
    [2013, 'SteamWorld Dig'],
    [2015, 'SteamWorld Heist'],
    [2017, 'SteamWorld Dig 2'],
    [2019, 'SteamWorld Quest: Hand of Gilgamech', 'main', { aka: ['SteamWorld Quest'] }],
    [2023, 'SteamWorld Build'],
    [2024, 'SteamWorld Heist II'],
  ],
};
