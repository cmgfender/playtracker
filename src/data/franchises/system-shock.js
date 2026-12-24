// System Shock. The format is described in ../franchises.js.
export default {
  id: 'system-shock', name: 'System Shock', aliases: ['System Shock'], prefix: ['system shock'],
  guide: {
    about: 'Science-fiction horror with the malicious computer SHODAN, and the forerunner of BioShock.',
    start: 'The 2023 remake of System Shock, then System Shock 2.',
  },
  look: ['#1c4a4a', '#6fc44a'],
  entries: [
    [1994, 'System Shock', 'main', { aka: ['System Shock: Classic'] }],
    [1999, 'System Shock 2'],
    [2015, 'System Shock: Enhanced Edition', 'remaster', { of: 'System Shock' }],
    [2023, 'System Shock (2023)', 'remake', { of: 'System Shock', aka: ['System Shock'] }],
    [2025, 'System Shock 2: 25th Anniversary Remaster', 'remaster', { of: 'System Shock 2' }],
  ],
};
