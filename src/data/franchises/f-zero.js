// F-Zero. The format is described in ../franchises.js.
export default {
  id: 'f-zero', name: 'F-Zero', aliases: ['F-Zero'], prefix: ['f-zero'],
  eras: [
    ['F-Zero', 'Super NES and N64', 'The Super NES original and F-Zero X'],
    ['F-Zero: Maximum Velocity', 'Advance and GX', 'The Game Boy Advance games, and F-Zero GX made with Sega'],
    ['F-Zero 99', 'F-Zero 99', 'The Super NES game rebuilt as a 99-player online race'],
  ],
  guide: {
    about: "Nintendo's futuristic racing at impossible speed, with Captain Falcon and the Blue Falcon.",
    start: 'F-Zero GX for a challenge, or F-Zero 99 for a quick online race.',
  },
  look: ['#1b3f8a', '#e8b52c'],
  entries: [
    [1990, 'F-Zero'],
    [1998, 'F-Zero X'],
    [2001, 'F-Zero: Maximum Velocity'],
    [2003, 'F-Zero GX'],
    [2003, 'F-Zero: GP Legend'],
    [2023, 'F-Zero 99', 'spinoff'],
  ],
};
