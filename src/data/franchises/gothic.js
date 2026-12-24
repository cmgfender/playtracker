// Gothic. The format is described in ../franchises.js.
export default {
  id: 'gothic', name: 'Gothic', aliases: ['Gothic'],
  prefix: ['gothic 1', 'gothic 2', 'gothic 3', 'gothic ii', 'arcania'],
  guide: {
    about: "Piranha Bytes' role-playing games, begun inside a prison colony under a magic dome. Known for a world that does not wait for you.",
    start: 'Start with the first, or its 2026 remake, then Gothic II.',
  },
  look: ['#2b2d26', '#c2803a'],
  entries: [
    [2001, 'Gothic'],
    [2002, 'Gothic II'],
    [2006, 'Gothic 3'],
    [2010, 'Arcania: Gothic 4', 'spinoff', { aka: ['Arcania', 'Arcania: The Complete Tale'] }],
    [2026, 'Gothic 1 Remake', 'remake', { of: 'Gothic', aka: ['Gothic Remake'] }],
  ],
};
