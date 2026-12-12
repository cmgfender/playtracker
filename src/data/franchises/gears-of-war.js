// Gears of War. The format is described in ../franchises.js.
export default {
  id: 'gears-of-war', name: 'Gears of War', aliases: ['Gears of War', 'Gears'], prefix: ['gears of war'],
  eras: [
    ['Gears of War', 'Epic Games', "Epic's trilogy of Marcus Fenix's war, and People Can Fly's prequel Judgment"],
    ['Gears of War: Ultimate Edition', 'The Coalition', "The Coalition's games: the remasters, JD and Kait's saga, Tactics and E-Day"],
  ],
  guide: {
    about: "Epic Games' cover shooters, made by The Coalition since Gears of War 4: Marcus Fenix, then his son JD and Kait Diaz, fight the Locust and the Swarm on the planet Sera. Horde mode began in Gears of War 2.",
    start: 'Play the numbered games in order. Judgment and E-Day go back in time, before the first game.',
    lines: [
      ['Marcus Fenix', 'The Locust war', ['Gears of War', 'Gears of War 2', 'Gears of War 3']],
      ['The next generation', 'JD Fenix and Kait Diaz against the Swarm', ['Gears of War 4', 'Gears 5']],
    ],
  },
  entries: [
    [2006, 'Gears of War'],
    [2008, 'Gears of War 2'],
    [2011, 'Gears of War 3'],
    [2013, 'Gears of War: Judgment'],
    [2015, 'Gears of War: Ultimate Edition', 'remaster', { of: 'Gears of War' }],
    [2016, 'Gears of War 4'],
    [2019, 'Gears 5'],
    [2020, 'Gears Tactics', 'spinoff'],
    [2025, 'Gears of War: Reloaded', 'remaster', { of: 'Gears of War' }],
    [2026, 'Gears of War: E-Day'],
  ],
};
