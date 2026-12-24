// SOCOM. The format is described in ../franchises.js.
export default {
  id: 'socom', name: 'SOCOM', aliases: ['SOCOM', 'SOCOM: U.S. Navy SEALs'],
  prefix: ['socom'],
  guide: {
    about: "Sony's tactical shooters, led by voice through a headset; the second had one of the biggest online crowds on PlayStation 2.",
    start: 'Their online servers are long gone, so what is left is the campaigns. SOCOM 4 is the last.',
  },
  look: ['#2c3a3a', '#c9b36b'],
  entries: [
    [2002, 'SOCOM: U.S. Navy SEALs'],
    [2003, 'SOCOM II: U.S. Navy SEALs'],
    [2005, 'SOCOM 3: U.S. Navy SEALs'],
    [2005, 'SOCOM: U.S. Navy SEALs – Fireteam Bravo', 'spinoff'],
    [2006, 'SOCOM: U.S. Navy SEALs – Combined Assault'],
    [2006, 'SOCOM: U.S. Navy SEALs – Fireteam Bravo 2', 'spinoff'],
    [2008, 'SOCOM: U.S. Navy SEALs – Confrontation', 'spinoff', { play: 'online' }],
    [2010, 'SOCOM: U.S. Navy SEALs – Fireteam Bravo 3', 'spinoff'],
    [2011, 'SOCOM 4: U.S. Navy SEALs'],
  ],
};
