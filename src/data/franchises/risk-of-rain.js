// Risk of Rain. The format is described in ../franchises.js.
export default {
  id: 'risk-of-rain', name: 'Risk of Rain', aliases: ['Risk of Rain'],
  prefix: ['risk of rain'],
  guide: {
    about: 'Runs across a hostile planet that gets harder every minute you stay. The first is flat, the second is in 3D.',
    start: 'Risk of Rain 2 is the usual start; Returns is the first game made anew.',
  },
  look: ['#3b2f5e', '#8fd3e8'],
  entries: [
    [2013, 'Risk of Rain'],
    [2020, 'Risk of Rain 2'],
    [2023, 'Risk of Rain Returns', 'remake', { of: 'Risk of Rain' }],
  ],
};
