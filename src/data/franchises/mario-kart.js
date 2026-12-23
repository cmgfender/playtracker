// Mario Kart. The format is described in ../franchises.js.
export default {
  id: 'mario-kart', name: 'Mario Kart', aliases: ['Mario Kart'], prefix: ['mario kart', 'super mario kart'],
  eras: [
    ['Super Mario Kart', 'Split screen', 'Couch racing from Super NES to GameCube'],
    ['Mario Kart DS', 'Online', 'Races online, from Mario Kart DS to 8 Deluxe'],
    ['Mario Kart World', 'Open world', 'Every track joined into one world'],
  ],
  guide: {
    about: "Nintendo's kart racers: Mario's cast, item boxes and the blue shell, about one new game for each console. Mario Kart 8 Deluxe became the best-selling of them all.",
    start: 'No story to follow: the newest one is usually the place to start.',
    lines: [
      ['Handhelds', 'Made for Game Boy Advance, DS and 3DS', ['Mario Kart: Super Circuit', 'Mario Kart DS', 'Mario Kart 7']],
    ],
  },
  look: ['#1f7fd1', '#f2b705'],
  map: {
    kind: 'rail', title: 'One for every console',
    note: 'Nintendo makes about one a machine, so yours says which ones you had.',
    rows: [
      ['On the TV', 'Split screen on the sofa', [['Super Mario Kart', 'Super NES'], ['Mario Kart 64', 'Nintendo 64'], ['Mario Kart: Double Dash!!', 'GameCube'], ['Mario Kart Wii', 'Wii'], ['Mario Kart 8', 'Wii U'], ['Mario Kart World', 'Switch 2']]],
      ['In your hands', 'Handhelds', [['Mario Kart: Super Circuit', 'Game Boy Advance'], ['Mario Kart DS', 'DS'], ['Mario Kart 7', '3DS']]],
    ],
  },
  entries: [
    [1992, 'Super Mario Kart'],
    [1996, 'Mario Kart 64'],
    [2001, 'Mario Kart: Super Circuit'],
    [2003, 'Mario Kart: Double Dash!!'],
    [2005, 'Mario Kart DS'],
    [2008, 'Mario Kart Wii'],
    [2011, 'Mario Kart 7'],
    [2014, 'Mario Kart 8'],
    [2017, 'Mario Kart 8 Deluxe', 'rerelease', { of: 'Mario Kart 8' }],
    [2019, 'Mario Kart Tour', 'spinoff', { play: 'free' }],
    [2020, 'Mario Kart Live: Home Circuit', 'spinoff'],
    [2025, 'Mario Kart World'],
  ],
};
