// Ghost of Tsushima and Ghost of Yotei. The format is described in ../franchises.js.
export default {
  id: 'ghost-of-tsushima', name: 'Ghost of Tsushima', aliases: ['Ghost of Tsushima'], prefix: ['ghost of tsushima', 'ghost of yotei'],
  look: ['#9c2c22', '#d9a441'],
  map: {
    kind: 'rail', title: 'Two Ghosts',
    note: 'Three centuries apart, so either can be first.',
    rows: [
      ['Japan', 'A new Ghost each time', [['Ghost of Tsushima', 'Jin on Tsushima, 1274'], ['Ghost of Yōtei', 'Atsu in Ezo, 1603']]],
    ],
  },
  entries: [
    [2020, 'Ghost of Tsushima'],
    [2021, "Ghost of Tsushima Director's Cut", 'rerelease', { of: 'Ghost of Tsushima' }],
    [2025, 'Ghost of Yōtei', 'main', { aka: ['Ghost of Yotei'] }],
  ],
};
