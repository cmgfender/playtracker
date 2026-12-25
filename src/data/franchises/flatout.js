// FlatOut. The format is described in ../franchises.js.
export default {
  id: 'flatout', name: 'FlatOut', aliases: ['FlatOut'],
  prefix: ['flatout'],
  guide: {
    about: 'Racing games full of wrecks and silly physics. Bugbear made the first two, and went on to make Wreckfest.',
    start: 'FlatOut 2, or Ultimate Carnage, its remake.',
  },
  look: ['#5a3a1a', '#ff8a2a'],
  entries: [
    [2004, 'FlatOut'],
    [2006, 'FlatOut 2'],
    [2007, 'FlatOut: Ultimate Carnage', 'remaster', { of: 'FlatOut 2' }],
    [2011, 'FlatOut 3: Chaos & Destruction'],
    [2017, 'FlatOut 4: Total Insanity'],
  ],
};
