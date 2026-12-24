// Life Is Strange. The format is described in ../franchises.js.
export default {
  id: 'life-is-strange', name: 'Life Is Strange', aliases: ['Life Is Strange'], prefix: ['life is strange'],
  eras: [
    ['Life Is Strange', 'Max and Chloe', 'Arcadia Bay: the first game and its prequel'],
    ['The Awesome Adventures of Captain Spirit', 'The Diaz brothers', "Sean and Daniel's road trip, and the Captain Spirit spin-off"],
    ['Life Is Strange: True Colors', 'Later games', "Alex Chen in Haven Springs, then Max Caulfield's return"],
  ],
  guide: {
    about: 'Story games about young people with an unusual power, where choices matter. Dontnod made the first two main games, and Deck Nine took over from there.',
    start: 'Life Is Strange. Before the Storm is set before it, and Max returns as an adult in Double Exposure.',
  },
  look: ['#3f7f8c', '#d98a4e'],
  map: {
    kind: 'rail', title: 'A power, and a town',
    note: "In story order. Max's story runs through three of them; the others have new leads.",
    rows: [
      ['Max and Chloe', 'Best in this order', [['Life Is Strange: Before the Storm', 'Arcadia Bay, 3 years before'], ['Life Is Strange', 'Arcadia Bay'], ['Life Is Strange: Double Exposure', 'Caledon University'], ['Life Is Strange: Reunion', 'Caledon again']]],
      ['Others', 'New leads', [['The Awesome Adventures of Captain Spirit', 'Before 2'], ['Life Is Strange 2', 'On the road to Mexico'], ['Life Is Strange: True Colors', 'Haven Springs']]],
    ],
  },
  entries: [
    [2015, 'Life Is Strange'],
    [2017, 'Life Is Strange: Before the Storm'],
    [2018, 'The Awesome Adventures of Captain Spirit', 'spinoff'],
    [2018, 'Life Is Strange 2'],
    [2021, 'Life Is Strange: True Colors'],
    [2022, 'Life Is Strange Remastered', 'remaster', { of: 'Life Is Strange', era: 'Max and Chloe' }],
    [2022, 'Life Is Strange: Before the Storm Remastered', 'remaster', { of: 'Life Is Strange: Before the Storm', era: 'Max and Chloe' }],
    [2022, 'Life Is Strange Remastered Collection', 'collection', { includes: ['Life Is Strange Remastered', 'Life Is Strange: Before the Storm Remastered'], era: 'Max and Chloe' }],
    [2022, 'Life Is Strange: Arcadia Bay Collection', 'collection', { includes: ['Life Is Strange Remastered', 'Life Is Strange: Before the Storm Remastered'], era: 'Max and Chloe' }],
    [2024, 'Life Is Strange: Double Exposure'],
    [2026, 'Life Is Strange: Reunion'],
  ],
  story: ['Life Is Strange: Before the Storm', 'Life Is Strange', 'Life Is Strange 2', 'Life Is Strange: True Colors', 'Life Is Strange: Double Exposure', 'Life Is Strange: Reunion'],
};
