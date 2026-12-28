// Grand Theft Auto. The format is described in ../franchises.js.
export default {
  id: 'grand-theft-auto', name: 'Grand Theft Auto', aliases: ['Grand Theft Auto', 'GTA'], prefix: ['grand theft auto'],
  eras: [
    ['Grand Theft Auto', 'The 2D universe', "DMA Design's top-down games"],
    ['Grand Theft Auto III', 'The 3D universe', 'Liberty City, Vice City and San Andreas in 3D, and the Stories prequels'],
    ['Grand Theft Auto IV', 'The HD universe', 'A new continuity: Liberty City again, Los Santos, Online and Leonida'],
  ],
  guide: {
    about: "Rockstar's open-world crime series, told in three separate universes: the top-down 2D games, the 3D games from III to San Andreas, and the HD games from IV on. Each main game is its own story in a send-up of an American place.",
    start: 'Stories do not carry over, so start with any main game. GTA V comes with GTA Online, its online world, which Rockstar kept adding to for over a decade.',
    lines: [
      ['The 3D universe', 'Liberty City, Vice City and San Andreas on the PlayStation 2 and PSP', ['Grand Theft Auto III', 'Grand Theft Auto: Vice City', 'Grand Theft Auto: San Andreas', 'Grand Theft Auto: Liberty City Stories', 'Grand Theft Auto: Vice City Stories']],
      ['The HD universe', 'Liberty City again in IV, Los Santos in V, Leonida in VI', ['Grand Theft Auto IV', 'Grand Theft Auto: Episodes from Liberty City', 'Grand Theft Auto V', 'Grand Theft Auto Online', 'Grand Theft Auto VI']],
      ['Top-down', 'The first games, and two later ones for handhelds', ['Grand Theft Auto', 'Grand Theft Auto 2', 'Grand Theft Auto Advance', 'Grand Theft Auto: Chinatown Wars']],
    ],
  },
  look: ['#c2417f', '#f2a24b'],
  map: {
    kind: 'grid', title: 'Three cities, again and again',
    note: 'The first game had all three. Each universe since has built its own.',
    cols: [['Grand Theft Auto', '1997'], ['Grand Theft Auto III', '2001'], ['Grand Theft Auto: Vice City', '2002'], ['Grand Theft Auto: San Andreas', '2004'], ['Grand Theft Auto Advance', '2004'], ['Grand Theft Auto: Liberty City Stories', '2005'], ['Grand Theft Auto: Vice City Stories', '2006'], ['Grand Theft Auto IV', '2008'], ['Grand Theft Auto: Chinatown Wars', '2009'], ['Grand Theft Auto: Episodes from Liberty City', '2009'], ['Grand Theft Auto V', '2013'], ['Grand Theft Auto Online', '2013'], ['Grand Theft Auto VI', '2026']],
    rows: [
      ['Liberty City', 'New York', ['Grand Theft Auto', 'Grand Theft Auto III', 'Grand Theft Auto Advance', 'Grand Theft Auto: Liberty City Stories', 'Grand Theft Auto IV', 'Grand Theft Auto: Chinatown Wars', 'Grand Theft Auto: Episodes from Liberty City']],
      ['Vice City', 'Miami', ['Grand Theft Auto', 'Grand Theft Auto: Vice City', 'Grand Theft Auto: Vice City Stories', 'Grand Theft Auto VI']],
      ['San Andreas', 'California and Las Vegas', ['Grand Theft Auto', 'Grand Theft Auto: San Andreas', 'Grand Theft Auto V', 'Grand Theft Auto Online']],
    ],
  },
  entries: [
    [1997, 'Grand Theft Auto'],
    [1999, 'Grand Theft Auto 2'],
    [2001, 'Grand Theft Auto III'],
    [2002, 'Grand Theft Auto: Vice City'],
    [2004, 'Grand Theft Auto: San Andreas'],
    [2004, 'Grand Theft Auto Advance', 'spinoff'],
    [2005, 'Grand Theft Auto: Liberty City Stories', 'spinoff'],
    [2006, 'Grand Theft Auto: Vice City Stories', 'spinoff'],
    [2008, 'Grand Theft Auto IV', 'main', { complete: ['Grand Theft Auto: Episodes from Liberty City'] }],
    [2009, 'Grand Theft Auto: Chinatown Wars', 'spinoff'],
    [2009, 'Grand Theft Auto: Episodes from Liberty City', 'spinoff'],
    [2013, 'Grand Theft Auto V'],
    [2013, 'Grand Theft Auto Online', 'spinoff', { play: 'online' }],
    [2021, 'Grand Theft Auto: The Trilogy – The Definitive Edition', 'collection', { includes: ['Grand Theft Auto III', 'Grand Theft Auto: Vice City', 'Grand Theft Auto: San Andreas'], aka: ['Grand Theft Auto: The Trilogy'], era: 'The 3D universe' }],
    [2026, 'Grand Theft Auto VI'],
  ],
};
