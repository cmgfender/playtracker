// Astro Bot. The format is described in ../franchises.js.
export default {
  id: 'astro-bot', name: 'Astro Bot', aliases: ['Astro Bot', 'ASTRO BOT'],
  prefix: ['astro bot', "astro's playroom"],
  guide: {
    about: "Team Asobi's platformers with a small robot. Astro's Playroom shows off the PS5's controller.",
    start: "Astro's Playroom, which is free on PS5, then Astro Bot. Rescue Mission needs a PS VR.",
  },
  look: ['#0f3f8a', '#6fe0ff'],
  map: {
    kind: 'rail', title: 'What each one shows off',
    note: 'A new piece of PlayStation hardware every time.',
    rows: [
      ['Astro', 'Game by game', [['Astro Bot Rescue Mission', 'PS VR'], ["Astro's Playroom", 'DualSense'], ['Astro Bot', 'PS5']]],
    ],
  },
  entries: [
    [2018, 'Astro Bot Rescue Mission', 'main', { aka: ['Astro Bot: Rescue Mission'] }],
    [2020, "Astro's Playroom"],
    [2024, 'Astro Bot'],
  ],
};
