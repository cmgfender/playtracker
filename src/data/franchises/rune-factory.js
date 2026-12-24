// Rune Factory. The format is described in ../franchises.js.
export default {
  id: 'rune-factory', name: 'Rune Factory', aliases: ['Rune Factory'], prefix: ['rune factory'],
  eras: [
    ['Rune Factory: A Fantasy Harvest Moon', 'Neverland', 'Made by Neverland, from the first game to 4, before the studio closed'],
    ['Rune Factory 4 Special', 'Marvelous', 'Revived by Marvelous: 4 Special, 5, 3 Special and Guardians of Azuma'],
  ],
  guide: {
    about: 'Farming with monsters and swords, begun as a spin-off of Harvest Moon, now called Story of Seasons.',
    start: 'Rune Factory 4 Special or Guardians of Azuma. Each stands alone.',
  },
  look: ['#2f6a4a', '#e8a04a'],
  entries: [
    [2006, 'Rune Factory: A Fantasy Harvest Moon'],
    [2008, 'Rune Factory 2: A Fantasy Harvest Moon'],
    [2008, 'Rune Factory Frontier'],
    [2009, 'Rune Factory 3: A Fantasy Harvest Moon'],
    [2011, 'Rune Factory: Tides of Destiny', 'spinoff', { aka: ['Rune Factory Oceans'] }],
    [2012, 'Rune Factory 4'],
    [2019, 'Rune Factory 4 Special', 'remaster', { of: 'Rune Factory 4' }],
    [2021, 'Rune Factory 5'],
    [2023, 'Rune Factory 3 Special', 'remaster', { of: 'Rune Factory 3: A Fantasy Harvest Moon' }],
    [2025, 'Rune Factory: Guardians of Azuma'],
  ],
};
