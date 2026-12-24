// Payday. The format is described in ../franchises.js.
export default {
  id: 'payday', name: 'Payday', aliases: ['Payday', 'PAYDAY'], prefix: ['payday: the heist', 'payday 2', 'payday 3', 'payday: aces high'],
  guide: {
    about: 'Four people in clown masks and one bank: heists for a team, loud or silent.',
    start: 'Payday 2, the one with the most heists.',
  },
  entries: [
    [2011, 'Payday: The Heist'],
    [2013, 'Payday 2'],
    [2015, 'Payday 2: Crimewave Edition', 'rerelease', { of: 'Payday 2' }],
    [2023, 'Payday 3'],
    [2026, 'Payday: Aces High', 'spinoff'],
  ],
};
