// XCOM. The format is described in ../franchises.js.
export default {
  id: 'xcom', name: 'XCOM', aliases: ['XCOM', 'X-COM'], prefix: ['xcom', 'x-com'],
  eras: [
    ['X-COM: UFO Defense', 'MicroProse', 'The original X-COM games'],
    ['XCOM: Enemy Unknown', 'Firaxis', "Firaxis' reboot and its sequels, and 2K Marin's The Bureau"],
  ],
  guide: {
    about: 'A secret organisation against an alien invasion, in turn-based missions. Firaxis started the series over in 2012.',
    start: 'XCOM: Enemy Unknown, then XCOM 2, which is set after the war was lost.',
  },
  look: ['#1f4f66', '#8fbf4a'],
  map: {
    kind: 'lanes', title: 'Two invasions',
    note: 'Firaxis started the story again in 2012. XCOM 2 imagines that you lost.',
    rows: [
      ['X-COM', 'The first games', ['X-COM: UFO Defense', 'X-COM: Terror from the Deep', 'X-COM: Apocalypse', 'X-COM: Interceptor', 'X-COM: Enforcer']],
      ['XCOM', 'Firaxis starts again', ['XCOM: Enemy Unknown', 'XCOM 2', 'XCOM: Chimera Squad']],
      ['The Bureau', 'The 1960s', ['The Bureau: XCOM Declassified']],
    ],
  },
  entries: [
    [1994, 'X-COM: UFO Defense', 'main', { aka: ['UFO: Enemy Unknown', 'X-COM: Enemy Unknown'] }],
    [1995, 'X-COM: Terror from the Deep'],
    [1997, 'X-COM: Apocalypse'],
    [1998, 'X-COM: Interceptor', 'spinoff'],
    [2001, 'X-COM: Enforcer', 'spinoff'],
    [2012, 'XCOM: Enemy Unknown'],
    [2013, 'The Bureau: XCOM Declassified', 'spinoff'],
    [2013, 'XCOM: Enemy Within', 'rerelease', { of: 'XCOM: Enemy Unknown' }],
    [2016, 'XCOM 2', 'main', { expansions: ['XCOM 2: War of the Chosen'] }],
    [2020, 'XCOM: Chimera Squad', 'spinoff'],
  ],
};
