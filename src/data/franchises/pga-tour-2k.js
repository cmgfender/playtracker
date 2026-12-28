// PGA Tour 2K, called The Golf Club until 2020. EA's PGA Tour games are in pga-tour.js. The format is described in ../franchises.js.
export default {
  id: 'pga-tour-2k', name: 'PGA Tour 2K', aliases: ['PGA Tour 2K', 'The Golf Club'], prefix: ['pga tour 2k', 'the golf club'],
  guide: {
    about: "HB Studios' golf games: The Golf Club from 2014, then PGA Tour 2K from 2020. You can design a course and play the ones others made.",
    start: 'The newest one.',
  },
  look: ['#1f6b3a', '#e8e2c8'],
  annual: true,
  entries: [
    [2014, 'The Golf Club'],
    [2017, 'The Golf Club 2'],
    [2018, 'The Golf Club 2019 featuring PGA Tour', 'main', { aka: ['The Golf Club 2019'] }],
    [2020, 'PGA Tour 2K21'],
    [2022, 'PGA Tour 2K23'],
    [2025, 'PGA Tour 2K25'],
  ],
};
