// Hellblade. The format is described in ../franchises.js.
export default {
  id: 'hellblade', name: 'Hellblade', aliases: ['Hellblade'],
  prefix: ['hellblade', "senua's saga"],
  guide: {
    about: "Ninja Theory's journeys with Senua, a Pict warrior who hears voices; made with people who live with psychosis.",
    start: 'Start with the first: the second follows from it.',
  },
  look: ['#1f2f3a', '#c98a5a'],
  entries: [
    [2017, "Hellblade: Senua's Sacrifice"],
    [2018, "Hellblade: Senua's Sacrifice VR Edition", 'rerelease', { of: "Hellblade: Senua's Sacrifice" }],
    [2024, "Senua's Saga: Hellblade II", 'main', { aka: ['Hellblade II', "Hellblade II: Senua's Saga"] }],
  ],
};
