// Elden Ring. The format is described in ../franchises.js.
export default {
  id: 'elden-ring', name: 'Elden Ring', aliases: ['Elden Ring'], prefix: ['elden ring'],
  guide: {
    about: "FromSoftware's action role-playing game, with a backstory written by George R. R. Martin.",
    start: 'Elden Ring. Nightreign is a spin-off meant for teams of three.',
  },
  entries: [
    [2022, 'Elden Ring', 'main', { expansions: ['Elden Ring: Shadow of the Erdtree'] }],
    [2025, 'Elden Ring Nightreign', 'spinoff'],
    [2026, 'Elden Ring Tarnished Edition', 'rerelease', { of: 'Elden Ring' }],
  ],
};
