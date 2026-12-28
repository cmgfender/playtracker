// Horizon. The format is described in ../franchises.js.
export default {
  id: 'horizon', name: 'Horizon', aliases: ['Horizon'], prefix: ['horizon zero dawn', 'horizon forbidden west', 'horizon call of the mountain', 'lego horizon'],
  guide: {
    about: "Guerrilla's open-world games about Aloy, a hunter in a ruined America where machines roam like animals.",
    start: 'Horizon Zero Dawn, then Forbidden West, which is set six months later.',
  },
  look: ['#8a3a1c', '#3fa7a3'],
  entries: [
    [2017, 'Horizon Zero Dawn', 'main', { expansions: ['Horizon Zero Dawn: The Frozen Wilds'] }],
    [2022, 'Horizon Forbidden West', 'main', { expansions: ['Horizon Forbidden West: Burning Shores'] }],
    [2023, 'Horizon Call of the Mountain', 'spinoff'],
    [2024, 'Horizon Zero Dawn Remastered', 'remaster', { of: 'Horizon Zero Dawn' }],
    [2024, 'Lego Horizon Adventures', 'spinoff'],
  ],
};
