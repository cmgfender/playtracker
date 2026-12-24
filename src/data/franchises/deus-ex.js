// Deus Ex. The format is described in ../franchises.js.
export default {
  id: 'deus-ex', name: 'Deus Ex', aliases: ['Deus Ex'], prefix: ['deus ex'],
  eras: [
    ['Deus Ex', 'Ion Storm', "JC Denton's conspiracy and its sequel, made by Ion Storm"],
    ['Deus Ex: Human Revolution', 'Eidos-Montréal', "Adam Jensen's story, set decades before the first game"],
  ],
  guide: {
    about: 'Games about conspiracy and human augmentation where fighting, sneaking, hacking and talking are all ways through. Ion Storm made the first two, and Eidos-Montréal the later ones.',
    start: 'Human Revolution and then Mankind Divided, which are set before the 2000 original, or the original itself.',
  },
  look: ['#8a6a1c', '#2c3a4a'],
  map: {
    kind: 'rail', title: 'The conspiracy, year by year',
    note: "In story order: Adam Jensen's games come decades before the first.",
    rows: [
      ['Adam Jensen', 'The prequels', [['Deus Ex: Human Revolution', '2027'], ['Deus Ex: The Fall', '2027'], ['Deus Ex: Mankind Divided', '2029']]],
      ['The Dentons', 'Where it began', [['Deus Ex', '2052'], ['Deus Ex: Invisible War', '2072']]],
    ],
  },
  entries: [
    [2000, 'Deus Ex'],
    [2002, 'Deus Ex: The Conspiracy', 'rerelease', { of: 'Deus Ex' }],
    [2003, 'Deus Ex: Invisible War'],
    [2011, 'Deus Ex: Human Revolution'],
    [2013, 'Deus Ex: The Fall', 'spinoff'],
    [2013, "Deus Ex: Human Revolution – Director's Cut", 'rerelease', { of: 'Deus Ex: Human Revolution' }],
    [2016, 'Deus Ex: Mankind Divided'],
  ],
  story: ['Deus Ex: Human Revolution', 'Deus Ex: The Fall', 'Deus Ex: Mankind Divided', 'Deus Ex', 'Deus Ex: Invisible War'],
};
