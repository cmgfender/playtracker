// Crash Bandicoot. The format is described in ../franchises.js.
export default {
  id: 'crash-bandicoot', name: 'Crash Bandicoot', aliases: ['Crash Bandicoot'], prefix: ['crash bandicoot', 'crash team'],
  eras: [
    ['Crash Bandicoot', 'Naughty Dog', 'The PlayStation trilogy and Crash Team Racing'],
    ['Crash Bash', 'After Naughty Dog', "Eurocom, Traveller's Tales, Vicarious Visions and Radical take the wheel"],
    ['Crash Bandicoot N. Sane Trilogy', 'The revival', 'The trilogy and Crash Team Racing remade, and a fourth game'],
  ],
  guide: {
    about: "Naughty Dog's platformers for the first PlayStation, then other studios' after 1999. Activision brought Crash back with the N. Sane Trilogy in 2017 and Crash Bandicoot 4 in 2020.",
    start: 'The N. Sane Trilogy holds the first three; Crash Bandicoot 4 follows on from Warped.',
    lines: [
      ['Naughty Dog', 'The PlayStation trilogy', ['Crash Bandicoot', 'Crash Bandicoot 2: Cortex Strikes Back', 'Crash Bandicoot: Warped']],
      ['Karts', 'Racing', ['Crash Team Racing', 'Crash Nitro Kart', 'Crash Tag Team Racing']],
    ],
  },
  look: ['#d2691e', '#2f7f8f'],
  map: {
    kind: 'lanes', title: 'What happened to Crash',
    note: '4 picks up right after the first three. The N. Sane Trilogy is those three, rebuilt.',
    rows: [
      ['The trilogy, and 4', 'The story most people know', ['Crash Bandicoot', 'Crash Bandicoot 2: Cortex Strikes Back', 'Crash Bandicoot: Warped', "Crash Bandicoot 4: It's About Time"]],
      ['The years between', 'Other studios, other ideas', ['Crash Bandicoot: The Wrath of Cortex', 'Crash Twinsanity', 'Crash of the Titans', 'Crash: Mind over Mutant']],
      ['At the wheel', 'Racing', ['Crash Team Racing', 'Crash Nitro Kart', 'Crash Tag Team Racing']],
    ],
  },
  entries: [
    [1996, 'Crash Bandicoot'],
    [1997, 'Crash Bandicoot 2: Cortex Strikes Back'],
    [1998, 'Crash Bandicoot: Warped'],
    [1999, 'Crash Team Racing', 'spinoff'],
    [2000, 'Crash Bash', 'spinoff'],
    [2001, 'Crash Bandicoot: The Wrath of Cortex'],
    [2002, 'Crash Bandicoot: The Huge Adventure', 'spinoff', { aka: ['Crash Bandicoot XS'] }],
    [2003, 'Crash Nitro Kart', 'spinoff'],
    [2004, 'Crash Twinsanity'],
    [2005, 'Crash Tag Team Racing', 'spinoff'],
    [2007, 'Crash of the Titans'],
    [2008, 'Crash: Mind over Mutant'],
    [2017, 'Crash Bandicoot N. Sane Trilogy', 'collection', { includes: ['Crash Bandicoot', 'Crash Bandicoot 2: Cortex Strikes Back', 'Crash Bandicoot: Warped'] }],
    [2019, 'Crash Team Racing Nitro-Fueled', 'remake', { of: 'Crash Team Racing' }],
    [2020, "Crash Bandicoot 4: It's About Time"],
    [2021, 'Crash Bandicoot: On the Run!', 'spinoff', { play: 'free' }],
    [2023, 'Crash Team Rumble', 'spinoff', { play: 'online' }],
  ],
};
