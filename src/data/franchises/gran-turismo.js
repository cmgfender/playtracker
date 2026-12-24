// Gran Turismo. The format is described in ../franchises.js.
export default {
  id: 'gran-turismo', name: 'Gran Turismo', aliases: ['Gran Turismo'], prefix: ['gran turismo'],
  eras: [
    ['Gran Turismo', 'PlayStation and PlayStation 2', 'The real driving simulator, from the first to 4'],
    ['Gran Turismo 5 Prologue', 'HD and online', 'From 5 Prologue to 7: online racing and Sport'],
  ],
  guide: {
    about: "Polyphony Digital's driving series for PlayStation: buy a car, earn licences and work your way up, with hundreds of real cars.",
    start: 'The newest one, Gran Turismo 7. There is no story to follow.',
  },
  look: ['#123a73', '#c9ced6'],
  entries: [
    [1997, 'Gran Turismo'],
    [1999, 'Gran Turismo 2'],
    [2001, 'Gran Turismo 3: A-Spec'],
    [2004, 'Gran Turismo 4'],
    [2007, 'Gran Turismo 5 Prologue', 'spinoff'],
    [2009, 'Gran Turismo (2009)', 'spinoff', { aka: ['Gran Turismo PSP'] }],
    [2010, 'Gran Turismo 5'],
    [2013, 'Gran Turismo 6'],
    [2017, 'Gran Turismo Sport'],
    [2022, 'Gran Turismo 7'],
  ],
};
