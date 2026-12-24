// Klonoa. The format is described in ../franchises.js.
export default {
  id: 'klonoa', name: 'Klonoa', aliases: ['Klonoa'],
  prefix: ['klonoa'],
  guide: {
    about: "Namco's platformers of dreams, running along a path that curves through a 3D world.",
    start: 'Phantasy Reverie Series holds both main games.',
  },
  look: ['#274a8a', '#ffd06b'],
  entries: [
    [1997, 'Klonoa: Door to Phantomile'],
    [2001, "Klonoa 2: Lunatea's Veil"],
    [2001, 'Klonoa: Empire of Dreams', 'spinoff'],
    [2002, 'Klonoa 2: Dream Champ Tournament', 'spinoff'],
    [2008, 'Klonoa', 'remake', { of: 'Klonoa: Door to Phantomile' }],
    [2022, 'Klonoa Phantasy Reverie Series', 'collection', { includes: ['Klonoa: Door to Phantomile', "Klonoa 2: Lunatea's Veil"] }],
  ],
};
