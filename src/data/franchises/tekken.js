// Tekken. The format is described in ../franchises.js.
export default {
  id: 'tekken', name: 'Tekken', aliases: ['Tekken'], prefix: ['tekken'],
  eras: [
    ['Tekken', 'The PlayStation years', "Namco's 3D fighters, from the arcade to PlayStation 3"],
    ['Tekken 7', 'Unreal Engine', 'The Mishima saga ends in 7, and 8 begins anew'],
  ],
  guide: {
    about: "Bandai Namco's 3D fighting games and the Mishima family feud: Heihachi, Kazuya and Jin, fathers and sons fighting over the Mishima Zaibatsu. Each number moves the story on.",
    start: 'Each game stands alone; the newest number is where most people play online.',
    lines: [
      ['Tag Tournament', 'Two-on-two dream matches outside the story', ['Tekken Tag Tournament', 'Tekken Tag Tournament 2']],
    ],
  },
  look: ['#8f1d2c', '#e0a63a'],
  map: {
    kind: 'lanes', title: 'The numbers, and the dream matches',
    note: 'Each number moves the Mishima story on. The Tag Tournaments sit outside it.',
    rows: [
      ['The King of Iron Fist', 'The numbered story', ['Tekken', 'Tekken 2', 'Tekken 3', 'Tekken 4', 'Tekken 5', 'Tekken 6', 'Tekken 7', 'Tekken 8']],
      ['Tag Tournament', 'Two on two, outside the story', ['Tekken Tag Tournament', 'Tekken Tag Tournament 2']],
    ],
  },
  entries: [
    [1994, 'Tekken'],
    [1995, 'Tekken 2'],
    [1997, 'Tekken 3'],
    [1999, 'Tekken Tag Tournament', 'spinoff'],
    [2001, 'Tekken 4'],
    [2004, 'Tekken 5'],
    [2005, 'Tekken 5: Dark Resurrection', 'rerelease', { of: 'Tekken 5' }],
    [2007, 'Tekken 6'],
    [2011, 'Tekken Tag Tournament 2', 'spinoff'],
    [2015, 'Tekken 7'],
    [2024, 'Tekken 8'],
  ],
};
