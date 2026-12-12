// Counter-Strike. The format is described in ../franchises.js.
export default {
  id: 'counter-strike', name: 'Counter-Strike', aliases: ['Counter-Strike'], prefix: ['counter strike'],
  eras: [
    ['Counter-Strike', 'GoldSrc', 'The Half-Life mod made a retail game, and Condition Zero'],
    ['Counter-Strike: Source', 'Source', 'Counter-Strike rebuilt in Source, then Global Offensive'],
    ['Counter-Strike 2', 'Source 2', 'Global Offensive moved to Source 2'],
  ],
  guide: {
    about: "Valve's team shooter, begun as a Half-Life mod: terrorists against counter-terrorists, one life a round, money for guns between rounds. Counter-Strike 2 replaced Global Offensive in 2023 and is free to play.",
    start: 'Counter-Strike 2 is where everyone plays now.',
  },
  entries: [
    [2000, 'Counter-Strike'],
    [2004, 'Counter-Strike: Condition Zero'],
    [2004, 'Counter-Strike: Condition Zero Deleted Scenes', 'spinoff'],
    [2004, 'Counter-Strike: Source', 'remake', { of: 'Counter-Strike' }],
    [2012, 'Counter-Strike: Global Offensive', 'main', { play: 'free' }],
    [2023, 'Counter-Strike 2', 'main', { play: 'free' }],
  ],
};
