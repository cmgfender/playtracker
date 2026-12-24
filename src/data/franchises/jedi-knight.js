// Star Wars: Jedi Knight. The format is described in ../franchises.js.
export default {
  id: 'jedi-knight', name: 'Star Wars: Jedi Knight', aliases: ['Star Wars: Jedi Knight', 'Jedi Knight', 'Dark Forces'],
  prefix: ['star wars jedi knight', 'star wars: jedi knight', 'star wars: dark forces', 'star wars dark forces', 'jedi knight'],
  guide: {
    about: 'Kyle Katarn starts as a soldier for hire with a blaster and ends as a Jedi Master with students of his own.',
    start: 'Many start with Jedi Outcast. The first, Dark Forces, was remastered in 2024.',
  },
  look: ['#2a2350', '#6fd0f0'],
  entries: [
    [1995, 'Star Wars: Dark Forces'],
    [1997, 'Star Wars Jedi Knight: Dark Forces II'],
    [1998, 'Star Wars Jedi Knight: Mysteries of the Sith', 'spinoff'],
    [2002, 'Star Wars Jedi Knight II: Jedi Outcast'],
    [2003, 'Star Wars Jedi Knight: Jedi Academy'],
    [2024, 'Star Wars: Dark Forces Remaster', 'remaster', { of: 'Star Wars: Dark Forces' }],
  ],
};
