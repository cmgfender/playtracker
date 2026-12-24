// Legacy of Kain. The format is described in ../franchises.js.
export default {
  id: 'legacy-of-kain', name: 'Legacy of Kain', aliases: ['Legacy of Kain', 'Soul Reaver', 'Blood Omen'],
  prefix: ['legacy of kain', 'soul reaver', 'blood omen'],
  guide: {
    about: 'Two vampires, Kain and Raziel, against fate and each other in the land of Nosgoth, over centuries and with time travel.',
    start: 'Blood Omen tells how it began, but most people start with Soul Reaver, which is remastered with its sequel.',
    lines: [
      ['Blood Omen', "Kain's own games", ['Blood Omen: Legacy of Kain', 'Blood Omen 2']],
      ['Soul Reaver', "Raziel's games", ['Legacy of Kain: Soul Reaver', 'Soul Reaver 2']],
    ],
  },
  look: ['#3a1220', '#7fb0c9'],
  map: {
    kind: 'lanes', title: 'Kain, Raziel and both',
    note: 'Whose hands you are in.',
    rows: [
      ['Kain', 'A nobleman who became a vampire', ['Blood Omen: Legacy of Kain', 'Blood Omen 2']],
      ['Raziel', 'His lieutenant, killed and raised again', ['Legacy of Kain: Soul Reaver', 'Soul Reaver 2']],
      ['Both', 'The two stories meet', ['Legacy of Kain: Defiance']],
    ],
  },
  entries: [
    [1996, 'Blood Omen: Legacy of Kain'],
    [1999, 'Legacy of Kain: Soul Reaver'],
    [2001, 'Soul Reaver 2', 'main', { aka: ['Legacy of Kain: Soul Reaver 2'] }],
    [2002, 'Blood Omen 2', 'main', { aka: ['Legacy of Kain: Blood Omen 2'] }],
    [2003, 'Legacy of Kain: Defiance'],
    [2024, 'Legacy of Kain: Soul Reaver 1 & 2 Remastered', 'collection', { includes: ['Legacy of Kain: Soul Reaver', 'Soul Reaver 2'] }],
    [2026, 'Legacy of Kain: Defiance Remastered', 'remaster', { of: 'Legacy of Kain: Defiance' }],
    [2026, 'Legacy of Kain: Ascendance', 'spinoff'],
  ],
};
