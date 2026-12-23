// Super Smash Bros. The format is described in ../franchises.js.
export default {
  id: 'super-smash-bros', name: 'Super Smash Bros.', aliases: ['Super Smash Bros.', 'Smash Bros.'], prefix: ['super smash bros'],
  eras: [
    ['Super Smash Bros.', 'HAL Laboratory', 'The N64 original and Melee'],
    ['Super Smash Bros. Brawl', 'Sora Ltd.', 'Brawl with Game Arts, then 3DS, Wii U and Ultimate with Bandai Namco'],
  ],
  guide: {
    about: "Masahiro Sakurai's platform fighters with Nintendo's characters and, since Brawl, guests from other companies: knock fighters off the stage instead of draining a health bar.",
    start: 'Ultimate brings back every fighter from every earlier game, so it is the one to start with.',
  },
  look: ['#5a3fa8', '#f0803c'],
  map: {
    kind: 'rail', title: 'The roster grows',
    note: 'Fighters in each game, with the ones added later counted in.',
    rows: [
      ['Everyone is here', 'Fighters by game', [['Super Smash Bros.', '12 fighters'], ['Super Smash Bros. Melee', '26 fighters'], ['Super Smash Bros. Brawl', '39 fighters'], ['Super Smash Bros. for Nintendo 3DS', '58 fighters'], ['Super Smash Bros. for Wii U', '58 fighters'], ['Super Smash Bros. Ultimate', '89 fighters']]],
    ],
  },
  entries: [
    [1999, 'Super Smash Bros.'],
    [2001, 'Super Smash Bros. Melee'],
    [2008, 'Super Smash Bros. Brawl'],
    [2014, 'Super Smash Bros. for Nintendo 3DS'],
    [2014, 'Super Smash Bros. for Wii U'],
    [2018, 'Super Smash Bros. Ultimate'],
  ],
};
