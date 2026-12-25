// Panzer Dragoon. The format is described in ../franchises.js.
export default {
  id: 'panzer-dragoon', name: 'Panzer Dragoon', aliases: ['Panzer Dragoon'],
  prefix: ['panzer dragoon'],
  guide: {
    about: "Sega's flights on the back of a dragon over a ruined world, shooting all around you. Saga, the third, is a role-playing game.",
    start: 'Start with the first, in its 2020 remake.',
  },
  look: ['#2f3f5a', '#d9a066'],
  entries: [
    [1995, 'Panzer Dragoon'],
    [1996, 'Panzer Dragoon II Zwei', 'main', { aka: ['Panzer Dragoon Zwei'] }],
    [1998, 'Panzer Dragoon Saga'],
    [2002, 'Panzer Dragoon Orta'],
    [2020, 'Panzer Dragoon: Remake', 'remake', { of: 'Panzer Dragoon' }],
  ],
};
