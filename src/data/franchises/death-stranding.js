// Death Stranding. The format is described in ../franchises.js.
export default {
  id: 'death-stranding', name: 'Death Stranding', aliases: ['Death Stranding'],
  prefix: ['death stranding'],
  guide: {
    about: "Kojima Productions' games about Sam Porter Bridges, who carries cargo on foot across a broken land to join its people up again.",
    start: 'Start with the first one: On the Beach goes on with the same story eleven months later.',
  },
  look: ['#20404f', '#e0a24a'],
  entries: [
    [2019, 'Death Stranding'],
    [2021, "Death Stranding Director's Cut", 'rerelease', { of: 'Death Stranding' }],
    [2025, 'Death Stranding 2: On the Beach', 'main', { aka: ['Death Stranding 2'] }],
  ],
};
