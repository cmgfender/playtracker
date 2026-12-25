// Epic Mickey. The format is described in ../franchises.js.
export default {
  id: 'epic-mickey', name: 'Epic Mickey', aliases: ['Epic Mickey', 'Disney Epic Mickey'],
  prefix: ['epic mickey', 'disney epic mickey'],
  guide: {
    about: "Warren Spector's platformers: Mickey, with a brush of paint and thinner, in a land of forgotten Disney characters.",
    start: 'Rebrushed is the first game made anew.',
  },
  look: ['#1f2f4a', '#4ac0e0'],
  entries: [
    [2010, 'Epic Mickey', 'main', { aka: ['Disney Epic Mickey'] }],
    [2012, 'Epic Mickey 2: The Power of Two', 'main', { aka: ['Disney Epic Mickey 2: The Power of Two'] }],
    [2012, 'Epic Mickey: Power of Illusion', 'spinoff'],
    [2024, 'Disney Epic Mickey: Rebrushed', 'remake', { of: 'Epic Mickey' }],
  ],
};
