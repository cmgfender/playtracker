// Wasteland. The format is described in ../franchises.js.
export default {
  id: 'wasteland', name: 'Wasteland', aliases: ['Wasteland'], prefix: ['wasteland 2', 'wasteland 3', 'wasteland remastered'],
  guide: {
    about: 'Role-playing games after the end of the world, with the Desert Rangers. The first came out in 1988, before Fallout.',
    start: 'Wasteland 3, or 2 before it.',
  },
  entries: [
    [1988, 'Wasteland', 'main', { aka: ['Wasteland 1: The Original Classic'] }],
    [2014, 'Wasteland 2'],
    [2015, "Wasteland 2: Director's Cut", 'rerelease', { of: 'Wasteland 2' }],
    [2020, 'Wasteland Remastered', 'remaster', { of: 'Wasteland' }],
    [2020, 'Wasteland 3'],
  ],
};
