// Sly Cooper. The format is described in ../franchises.js.
export default {
  id: 'sly-cooper', name: 'Sly Cooper', aliases: ['Sly Cooper'], prefix: ['sly cooper', 'sly 2', 'sly 3', 'sly raccoon'],
  guide: {
    about: "Sucker Punch's games about a thieving raccoon and his gang. Sanzaru made the fourth.",
    start: 'Thievius Raccoonus, then 2, 3 and Thieves in Time: one story.',
  },
  look: ['#1c3f7a', '#e0b03a'],
  entries: [
    [2002, 'Sly Cooper and the Thievius Raccoonus', 'main', { aka: ['Sly Raccoon'] }],
    [2004, 'Sly 2: Band of Thieves'],
    [2005, 'Sly 3: Honor Among Thieves'],
    [2010, 'The Sly Collection', 'collection', { aka: ['Sly Trilogy'], includes: ['Sly Cooper and the Thievius Raccoonus', 'Sly 2: Band of Thieves', 'Sly 3: Honor Among Thieves'] }],
    [2013, 'Sly Cooper: Thieves in Time'],
  ],
};
