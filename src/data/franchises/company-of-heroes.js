// Company of Heroes. The format is described in ../franchises.js.
export default {
  id: 'company-of-heroes', name: 'Company of Heroes', aliases: ['Company of Heroes'],
  prefix: ['company of heroes'],
  guide: {
    about: "Relic's strategy games of the Second World War, fought squad by squad for ground and cover: Normandy, the Eastern Front, then Italy and North Africa.",
    start: 'Each war theatre stands on its own.',
  },
  look: ['#3b4328', '#d8b25a'],
  map: {
    kind: 'rail', title: 'Where the war is fought',
    note: 'A different front in every game.',
    rows: [
      ['The fronts', 'Game by game', [['Company of Heroes', 'Normandy'], ['Company of Heroes 2', 'Eastern Front'], ['Company of Heroes 3', 'Italy and North Africa']]],
    ],
  },
  entries: [
    [2006, 'Company of Heroes'],
    [2013, 'Company of Heroes 2'],
    [2023, 'Company of Heroes 3'],
  ],
};
