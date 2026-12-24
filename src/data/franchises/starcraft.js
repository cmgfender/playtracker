// StarCraft. The format is described in ../franchises.js.
export default {
  id: 'starcraft', name: 'StarCraft', aliases: ['StarCraft', 'Starcraft'], prefix: ['starcraft'],
  eras: [
    ['StarCraft', 'The original', 'StarCraft and Brood War, the Nintendo 64 port, and the remasters'],
    ['StarCraft II: Wings of Liberty', 'StarCraft II', "A trilogy told by Raynor, then Kerrigan, then Artanis"],
  ],
  guide: {
    about: "Blizzard's real-time strategy in space, between three unlike peoples: the Terrans, the Zerg and the Protoss.",
    start: 'StarCraft and Brood War, remastered together, then the three parts of StarCraft II.',
    lines: [
      ['StarCraft', 'The first war, and its expansion', ['StarCraft', 'StarCraft: Brood War']],
      ['StarCraft II', 'One part for each people: Terran, Zerg and Protoss', ['StarCraft II: Wings of Liberty', 'StarCraft II: Heart of the Swarm', 'StarCraft II: Legacy of the Void']],
    ],
  },
  look: ['#1c3f73', '#8a4fc4'],
  entries: [
    [1998, 'StarCraft'],
    [1998, 'StarCraft: Brood War'],
    [2000, 'StarCraft 64', 'rerelease', { of: ['StarCraft', 'StarCraft: Brood War'] }],
    [2010, 'StarCraft II: Wings of Liberty'],
    [2013, 'StarCraft II: Heart of the Swarm'],
    [2015, 'StarCraft II: Legacy of the Void'],
    [2017, 'StarCraft: Remastered', 'remaster', { of: ['StarCraft', 'StarCraft: Brood War'], era: 'The original' }],
    [2019, 'StarCraft: Cartooned', 'remaster', { of: 'StarCraft: Remastered', era: 'The original' }],
  ],
};
