// Driver. The format is described in ../franchises.js.
export default {
  id: 'driver', name: 'Driver', aliases: ['Driver', 'Driver (series)'],
  prefix: ['driver 2', 'driver 3', 'driv3r', 'driver 76', "driver '76", 'driver: parallel lines', 'driver: san francisco', 'driver: you are the wheelman', 'driver: renegade'],
  guide: {
    about: "Reflections' games of car chases out of 1970s films. The driver is Tanner, an undercover policeman, in most of them.",
    start: 'Start with the first, or with San Francisco, in which Tanner can jump from car to car.',
  },
  look: ['#2a2f45', '#f2b84b'],
  entries: [
    [1999, 'Driver', 'main', { aka: ['Driver: You Are the Wheelman'] }],
    [2000, 'Driver 2', 'main', { aka: ['Driver 2: The Wheelman Is Back', 'Driver 2: Back on the Streets'] }],
    [2004, 'Driver 3', 'main', { aka: ['Driv3r'] }],
    [2006, 'Driver: Parallel Lines'],
    [2007, 'Driver 76', 'spinoff', { aka: ["Driver '76"] }],
    [2011, 'Driver: Renegade 3D', 'spinoff'],
    [2011, 'Driver: San Francisco'],
  ],
};
