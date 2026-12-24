// Valkyria Chronicles. The format is described in ../franchises.js.
export default {
  id: 'valkyria-chronicles', name: 'Valkyria Chronicles', aliases: ['Valkyria Chronicles', 'Valkyria', 'Senjou no Valkyria'],
  prefix: ['valkyria chronicles', 'valkyria revolution', 'senjou no valkyria', 'senjō no valkyria'],
  eras: [
    ['Valkyria Chronicles', 'PS3 and PSP', 'The first game on PS3, its two PSP sequels, and its remaster'],
    ['Valkyria Revolution', 'PS4 and after', 'The spin-off Valkyria Revolution and Valkyria Chronicles 4'],
  ],
  guide: {
    about: "Sega's tactical war games in a Europe much like ours, drawn like pencil sketches.",
    start: 'Valkyria Chronicles, or 4, which takes place during the same war.',
  },
  look: ['#3a4f6a', '#c98a4a'],
  entries: [
    [2008, 'Valkyria Chronicles', 'main', { aka: ['Senjou no Valkyria: Gallian Chronicles'] }],
    [2010, 'Valkyria Chronicles II', 'main', { aka: ['Senjou no Valkyria 2'] }],
    [2011, 'Valkyria Chronicles III', 'main', { aka: ['Valkyria Chronicles III: Unrecorded Chronicles', 'Senjou no Valkyria 3'] }],
    [2016, 'Valkyria Chronicles Remastered', 'remaster', { of: 'Valkyria Chronicles' }],
    [2017, 'Valkyria Revolution', 'spinoff', { aka: ['Valkyria: Azure Revolution'] }],
    [2018, 'Valkyria Chronicles 4'],
  ],
};
