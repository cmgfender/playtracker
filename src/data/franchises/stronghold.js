// Stronghold. The format is described in ../franchises.js.
export default {
  id: 'stronghold', name: 'Stronghold', aliases: ['Stronghold'],
  prefix: ['stronghold crusader', 'stronghold 2', 'stronghold 3', 'stronghold legends', 'stronghold: crusader', 'stronghold: warlords', 'stronghold: definitive', 'stronghold hd', 'stronghold kingdoms'],
  guide: {
    about: "Firefly's castle games: feed your people and tax them, then hold the walls or break someone else's.",
    start: 'The Definitive Editions of the first game and of Crusader are the ones to start with.',
  },
  look: ['#4a3a22', '#d6b56b'],
  entries: [
    [2001, 'Stronghold', 'main', { aka: ['Stronghold HD'] }],
    [2002, 'Stronghold Crusader', 'main', { aka: ['Stronghold Crusader HD'] }],
    [2005, 'Stronghold 2'],
    [2006, 'Stronghold Legends'],
    [2011, 'Stronghold 3'],
    [2012, 'Stronghold Kingdoms', 'spinoff', { play: 'free' }],
    [2014, 'Stronghold Crusader II'],
    [2021, 'Stronghold: Warlords'],
    [2023, 'Stronghold: Definitive Edition', 'remaster', { of: 'Stronghold' }],
    [2025, 'Stronghold Crusader: Definitive Edition', 'remaster', { of: 'Stronghold Crusader' }],
  ],
};
