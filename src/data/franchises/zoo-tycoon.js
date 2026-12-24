// Zoo Tycoon. The format is described in ../franchises.js.
export default {
  id: 'zoo-tycoon', name: 'Zoo Tycoon', aliases: ['Zoo Tycoon'],
  prefix: ['zoo tycoon'],
  guide: {
    about: 'Build a zoo and keep its animals, visitors and money well. On PC first, then on Xbox with animals you can feed by hand.',
    start: 'No story to follow. The Ultimate Animal Collection is the newest.',
  },
  look: ['#2d5a34', '#f0c05a'],
  entries: [
    [2001, 'Zoo Tycoon'],
    [2004, 'Zoo Tycoon 2'],
    [2013, 'Zoo Tycoon (2013)'],
    [2017, 'Zoo Tycoon: Ultimate Animal Collection', 'remaster', { of: 'Zoo Tycoon (2013)' }],
  ],
};
