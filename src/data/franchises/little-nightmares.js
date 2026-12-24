// Little Nightmares. The format is described in ../franchises.js.
export default {
  id: 'little-nightmares', name: 'Little Nightmares', aliases: ['Little Nightmares'],
  prefix: ['little nightmares'],
  guide: {
    about: 'Small children creep through a world of huge, hungry grown-ups. Each game has children and a place of its own, told without words.',
    start: 'Start with the first one. The second is set before it, and the third can be played on its own.',
  },
  look: ['#263a3f', '#f1c232'],
  entries: [
    [2017, 'Little Nightmares'],
    [2019, 'Very Little Nightmares', 'spinoff'],
    [2021, 'Little Nightmares II'],
    [2025, 'Little Nightmares: Enhanced Edition', 'remaster', { of: 'Little Nightmares' }],
    [2025, 'Little Nightmares III'],
  ],
};
