// Poker Night. The format is described in ../franchises.js.
export default {
  id: 'poker-night', name: 'Poker Night', aliases: ['Poker Night', 'Poker Night at the Inventory'], prefix: ['poker night at the inventory', 'poker night 2'],
  guide: {
    about: "Telltale's card games, where the other players come from other games: Max, Strong Bad and Team Fortress 2's Heavy in the first, Claptrap and Sam in the second, with GLaDOS dealing.",
    start: 'Either one. The first came back in 2026, remastered by Skunkape Games.',
  },
  look: ['#4a1a1a', '#d8a848'],
  endless: true,
  entries: [
    [2010, 'Poker Night at the Inventory'],
    [2013, 'Poker Night 2'],
    [2026, 'Poker Night at the Inventory (2026)', 'remaster', { of: 'Poker Night at the Inventory' }],
  ],
};
