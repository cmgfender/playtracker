// FlatOut. The format is described in ../franchises.js.
export default {
  id: 'flatout', name: 'FlatOut', aliases: ['FlatOut'],
  prefix: ['flatout'],
  guide: {
    about: 'Dirty racing where the driver goes through the windscreen. The first ones are by Bugbear, who went on to make Wreckfest.',
    start: 'Ultimate Carnage, a fuller FlatOut 2, is the favourite.',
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
