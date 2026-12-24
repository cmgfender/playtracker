// Batman: Arkham. The format is described in ../franchises.js.
export default {
  id: 'batman-arkham', name: 'Batman: Arkham', aliases: ['Batman: Arkham', 'Batman Arkham'], prefix: ['batman arkham'],
  eras: [
    ['Batman: Arkham Asylum', 'The Arkham games', "Rocksteady's trilogy and WB Montréal's prequel"],
    ['Batman: Arkham VR', 'After Arkham Knight', 'The remasters, virtual reality and the Suicide Squad'],
  ],
  guide: {
    about: "Rocksteady's Batman: free-flowing fights, stalking from the shadows and detective work, first in an asylum and then across Gotham. WB Games Montréal made Origins.",
    start: 'Arkham Asylum, then City and Knight: one story in three parts. Origins is set years before them.',
  },
  look: ['#1f2d44', '#c7a63a'],
  map: {
    kind: 'rail', title: 'Nights in Gotham',
    note: 'In story order: Origins and Shadow come before Asylum.',
    rows: [
      ['Batman', 'In the order it happens', [['Batman: Arkham Origins', 'Christmas Eve, year two'], ['Batman: Arkham Origins Blackgate', 'Months after Origins'], ['Batman: Arkham Shadow', 'Before Asylum'], ['Batman: Arkham Asylum', 'One night on the island'], ['Batman: Arkham City', 'A prison in the city'], ['Batman: Arkham VR', 'Before Knight'], ['Batman: Arkham Knight', 'Halloween night']]],
      ['After Batman', 'Metropolis', [['Suicide Squad: Kill the Justice League', 'Years after Knight']]],
    ],
  },
  entries: [
    [2009, 'Batman: Arkham Asylum'],
    [2011, 'Batman: Arkham City'],
    [2013, 'Batman: Arkham Origins'],
    [2013, 'Batman: Arkham Origins Blackgate', 'spinoff'],
    [2015, 'Batman: Arkham Knight'],
    [2016, 'Batman: Arkham VR', 'spinoff'],
    [2016, 'Batman: Return to Arkham', 'collection', { includes: ['Batman: Arkham Asylum', 'Batman: Arkham City'] }],
    [2018, 'Batman: Arkham Collection', 'collection', { includes: ['Batman: Arkham Asylum', 'Batman: Arkham City', 'Batman: Arkham Knight'] }],
    [2023, 'Batman: Arkham Trilogy', 'collection', { includes: ['Batman: Arkham Asylum', 'Batman: Arkham City', 'Batman: Arkham Knight'] }],
    [2024, 'Suicide Squad: Kill the Justice League', 'spinoff'],
    [2024, 'Batman: Arkham Shadow', 'spinoff'],
  ],
};
