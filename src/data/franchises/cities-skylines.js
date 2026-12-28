// Cities: Skylines. The format is described in ../franchises.js.
export default {
  id: 'cities-skylines', name: 'Cities: Skylines', aliases: ['Cities: Skylines'], prefix: ['cities: skylines'],
  guide: {
    about: 'City builders published by Paradox: lay roads, zone land and keep the traffic moving. Colossal Order made both games, and Iceflake Studios took over the second in 2026.',
    start: 'Either one.',
  },
  endless: true,
  entries: [
    [2015, 'Cities: Skylines'],
    [2022, 'Cities: VR', 'spinoff'],
    [2023, 'Cities: Skylines – Remastered', 'remaster', { of: 'Cities: Skylines' }],
    [2023, 'Cities: Skylines II'],
    [2026, 'Cities: Skylines – Expanded Edition', 'rerelease', { of: 'Cities: Skylines' }],
  ],
};
