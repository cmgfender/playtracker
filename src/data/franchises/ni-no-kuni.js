// Ni no Kuni. The format is described in ../franchises.js.
export default {
  id: 'ni-no-kuni', name: 'Ni no Kuni', aliases: ['Ni no Kuni'], prefix: ['ni no kuni'],
  guide: {
    about: "Level-5's role-playing games that look like an animated film. Studio Ghibli drew the scenes of the first.",
    start: 'Either one: the second is set in the same world, hundreds of years later.',
  },
  look: ['#2a6a4a', '#e0a83a'],
  entries: [
    [2010, 'Ni no Kuni: Dominion of the Dark Djinn'],
    [2011, 'Ni no Kuni: Wrath of the White Witch', 'remake', { of: 'Ni no Kuni: Dominion of the Dark Djinn' }],
    [2018, 'Ni no Kuni II: Revenant Kingdom'],
    [2019, 'Ni no Kuni: Wrath of the White Witch Remastered', 'remaster', { of: 'Ni no Kuni: Wrath of the White Witch' }],
  ],
};
