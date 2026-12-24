// Red Faction. The format is described in ../franchises.js.
export default {
  id: 'red-faction', name: 'Red Faction', aliases: ['Red Faction'],
  prefix: ['red faction'],
  guide: {
    about: "Volition's shooters about an uprising of miners on Mars, known for walls and buildings you can knock down.",
    start: 'Guerrilla, the open-world one, stands on its own and is the one most people know.',
  },
  look: ['#7a2d14', '#f0b04c'],
  entries: [
    [2001, 'Red Faction'],
    [2002, 'Red Faction II'],
    [2009, 'Red Faction: Guerrilla'],
    [2011, 'Red Faction: Battlegrounds', 'spinoff'],
    [2011, 'Red Faction: Armageddon'],
    [2018, 'Red Faction Guerrilla Re-Mars-tered', 'remaster', { of: 'Red Faction: Guerrilla' }],
  ],
};
