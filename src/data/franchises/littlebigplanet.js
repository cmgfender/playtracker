// LittleBigPlanet, with the Sackboy spin-offs. The format is described in ../franchises.js.
export default {
  id: 'littlebigplanet', name: 'LittleBigPlanet', aliases: ['LittleBigPlanet'], prefix: ['littlebigplanet', 'sackboy'],
  eras: [
    ['LittleBigPlanet', 'Media Molecule', "Media Molecule's two PS3 games, and the PSP game"],
    ['LittleBigPlanet PS Vita', 'Other studios', 'Made by other studios, from the Vita game to Sackboy: A Big Adventure'],
  ],
  guide: {
    about: 'Platform games with Sackboy, where players build and share levels of their own. Media Molecule made the first two.',
    start: 'Any of them, or Sackboy: A Big Adventure, which is all ready-made levels.',
  },
  look: ['#7a4a1c', '#3fa0b8'],
  entries: [
    [2008, 'LittleBigPlanet'],
    [2009, 'LittleBigPlanet (2009)', 'spinoff', { aka: ['LittleBigPlanet PSP'] }],
    [2011, 'LittleBigPlanet 2'],
    [2012, 'LittleBigPlanet PS Vita', 'spinoff'],
    [2012, 'LittleBigPlanet Karting', 'spinoff'],
    [2014, 'LittleBigPlanet 3'],
    [2020, 'Sackboy: A Big Adventure', 'spinoff'],
  ],
};
