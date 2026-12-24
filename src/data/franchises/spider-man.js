// Marvel's Spider-Man. The format is described in ../franchises.js.
export default {
  id: 'spider-man', name: "Marvel's Spider-Man", aliases: ["Marvel's Spider-Man"], prefix: ["marvel's spider-man"],
  guide: {
    about: "Insomniac's Spider-Man for PlayStation: Peter Parker and Miles Morales swinging over New York.",
    start: "Marvel's Spider-Man, then Miles Morales, then 2.",
  },
  look: ['#b01e28', '#2b4a9b'],
  map: {
    kind: 'grid', title: 'Whose city it is',
    note: 'Peter starts it, Miles carries it on, and 2 is both of them.',
    cols: [["Marvel's Spider-Man", 'Spider-Man'], ["Marvel's Spider-Man: Miles Morales", 'Miles Morales'], ["Marvel's Spider-Man 2", 'Spider-Man 2']],
    rows: [
      ['Peter Parker', 'The first Spider-Man', ["Marvel's Spider-Man", "Marvel's Spider-Man 2"]],
      ['Miles Morales', 'The second', ["Marvel's Spider-Man: Miles Morales", "Marvel's Spider-Man 2"]],
    ],
  },
  entries: [
    [2018, "Marvel's Spider-Man"],
    [2020, "Marvel's Spider-Man: Miles Morales", 'spinoff'],
    [2020, "Marvel's Spider-Man Remastered", 'remaster', { of: "Marvel's Spider-Man" }],
    [2023, "Marvel's Spider-Man 2"],
  ],
};
