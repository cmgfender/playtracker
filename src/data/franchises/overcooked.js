// Overcooked. The format is described in ../franchises.js.
export default {
  id: 'overcooked', name: 'Overcooked', aliases: ['Overcooked', 'Overcooked!'],
  prefix: ['overcooked'],
  guide: {
    about: 'Up to four cooks in kitchens that will not stay still. Best with friends in the same room.',
    start: 'All You Can Eat holds both games and their extra kitchens.',
  },
  look: ['#8a3a12', '#ffd35c'],
  entries: [
    [2016, 'Overcooked'],
    [2018, 'Overcooked 2'],
    [2020, 'Overcooked! All You Can Eat', 'collection', { includes: ['Overcooked', 'Overcooked 2'] }],
  ],
};
