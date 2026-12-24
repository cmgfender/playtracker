// Dying Light. The format is described in ../franchises.js.
export default {
  id: 'dying-light', name: 'Dying Light', aliases: ['Dying Light'], prefix: ['dying light'],
  guide: {
    about: "Techland's open-world zombie games: run over the rooftops by day and away from everything by night.",
    start: 'Dying Light, then its follow-up The Beast, both about Kyle Crane. Dying Light 2 has a new hero.',
  },
  look: ['#8a4a12', '#e8c23c'],
  entries: [
    [2015, 'Dying Light'],
    [2016, 'Dying Light: The Following – Enhanced Edition', 'rerelease', { of: 'Dying Light' }],
    [2022, 'Dying Light 2 Stay Human', 'main', { aka: ['Dying Light 2'] }],
    [2022, 'Dying Light: Definitive Edition', 'rerelease', { of: 'Dying Light' }],
    [2025, 'Dying Light: The Beast', 'spinoff'],
  ],
};
