// Valkyrie Profile. The format is described in ../franchises.js.
export default {
  id: 'valkyrie-profile', name: 'Valkyrie Profile', aliases: ['Valkyrie Profile'],
  prefix: ['valkyrie profile', 'valkyrie elysium'],
  guide: {
    about: "tri-Ace's role-playing games out of Norse myth: a valkyrie gathers the souls of the fallen for the war at the end of the world.",
    start: 'Start with Lenneth, the later version of the first.',
  },
  look: ['#22345c', '#d9c08a'],
  entries: [
    [1999, 'Valkyrie Profile'],
    [2006, 'Valkyrie Profile: Lenneth', 'rerelease', { of: 'Valkyrie Profile' }],
    [2006, 'Valkyrie Profile 2: Silmeria'],
    [2008, 'Valkyrie Profile: Covenant of the Plume', 'spinoff'],
    [2022, 'Valkyrie Elysium'],
  ],
};
