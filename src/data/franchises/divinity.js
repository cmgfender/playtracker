// Divinity. The format is described in ../franchises.js.
export default {
  id: 'divinity', name: 'Divinity', aliases: ['Divinity'], prefix: ['divine divinity', 'beyond divinity', 'divinity ii', 'divinity: dragon commander', 'divinity: original sin'],
  eras: [
    ['Divine Divinity', 'Real-time Rivellon', 'Real-time action RPGs, and the Dragon Commander strategy spin-off'],
    ['Divinity: Original Sin', 'Original Sin', "Larian's turn-based co-op RPGs"],
  ],
  guide: {
    about: "Larian Studios' role-playing games set in the world of Rivellon.",
    start: 'Divinity: Original Sin, or its sequel.',
  },
  entries: [
    [2002, 'Divine Divinity'],
    [2004, 'Beyond Divinity'],
    [2009, 'Divinity II: Ego Draconis'],
    [2010, 'Divinity II: The Dragon Knight Saga', 'rerelease', { of: 'Divinity II: Ego Draconis' }],
    [2012, "Divinity II: Developer's Cut", 'rerelease', { of: 'Divinity II: Ego Draconis' }],
    [2013, 'Divinity: Dragon Commander', 'spinoff'],
    [2014, 'Divinity: Original Sin'],
    [2015, 'Divinity: Original Sin – Enhanced Edition', 'rerelease', { of: 'Divinity: Original Sin' }],
    [2017, 'Divinity: Original Sin II'],
    [2018, 'Divinity: Original Sin II – Definitive Edition', 'rerelease', { of: 'Divinity: Original Sin II' }],
  ],
};
