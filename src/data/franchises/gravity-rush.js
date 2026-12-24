// Gravity Rush. The format is described in ../franchises.js.
export default {
  id: 'gravity-rush', name: 'Gravity Rush', aliases: ['Gravity Rush'],
  prefix: ['gravity rush'],
  guide: {
    about: 'Kat can choose which way is down, and falls across a floating city. By Keiichiro Toyama, who made the first Silent Hill.',
    start: 'Start with Gravity Rush Remastered: the second goes on from it.',
  },
  look: ['#4a1f3f', '#f2a24a'],
  entries: [
    [2012, 'Gravity Rush'],
    [2015, 'Gravity Rush Remastered', 'remaster', { of: 'Gravity Rush' }],
    [2017, 'Gravity Rush 2'],
  ],
};
