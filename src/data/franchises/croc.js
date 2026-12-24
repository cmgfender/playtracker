// Croc. The format is described in ../franchises.js.
export default {
  id: 'croc', name: 'Croc', aliases: ['Croc'],
  prefix: ['croc: legend of the gobbos', 'croc legend of the gobbos', 'croc 2'],
  guide: {
    about: "Argonaut's 3D platformers with a small crocodile and the furry Gobbos who raised him.",
    start: 'Both have been remastered; start with Legend of the Gobbos.',
  },
  look: ['#2a6a2c', '#ffce4a'],
  entries: [
    [1997, 'Croc: Legend of the Gobbos'],
    [1999, 'Croc 2'],
    [2025, 'Croc: Legend of the Gobbos (2025)', 'remaster', { of: 'Croc: Legend of the Gobbos' }],
    [2026, 'Croc 2: Kingdom of the Gobbos', 'remaster', { of: 'Croc 2' }],
  ],
};
