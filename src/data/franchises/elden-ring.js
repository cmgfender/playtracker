// Elden Ring. The format is described in ../franchises.js.
export default {
  id: 'elden-ring', name: 'Elden Ring', aliases: ['Elden Ring'], prefix: ['elden ring'],
  guide: {
    about: "FromSoftware's open-world action role-playing game set in the Lands Between, with a history written by George R. R. Martin.",
    start: 'Elden Ring. Nightreign is a separate game, made for teams of three.',
  },
  entries: [
    [2022, 'Elden Ring'],
    [2025, 'Elden Ring Nightreign', 'spinoff'],
    [2026, 'Elden Ring Tarnished Edition', 'rerelease', { of: 'Elden Ring' }],
  ],
};
