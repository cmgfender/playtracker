// Like a Dragon. The format is described in ../franchises.js.
export default {
  id: 'like-a-dragon', name: 'Like a Dragon', aliases: ['Like a Dragon', 'Yakuza', 'Yakuza: Like a Dragon'], prefix: ['yakuza', 'like a dragon'],
  eras: [
    ['Yakuza', 'The Kiryu saga', "Kazuma Kiryu's story, from the first game to 6, its prequel 0 and the Kiwami remakes"],
    ['Yakuza: Like a Dragon', 'The Ichiban era', "Ichiban Kasuga and turn-based battles, with Kiryu's last chapters"],
  ],
  guide: {
    about: "RGG Studio's crime dramas in Japan's nightlife districts, mostly Tokyo's Kamurocho: a serious story beside endless side stories and minigames. Kazuma Kiryu leads 0 to 6; Ichiban Kasuga takes over in Yakuza: Like a Dragon, which made it a turn-based RPG.",
    start: 'The story runs in order. Yakuza 0, a prequel, is the usual first game, then the Kiwami remakes of 1 and 2.',
    lines: [
      ['Kiryu', 'The Dragon of Dojima, from 1988 to his last job', ['Yakuza', 'Yakuza 2', 'Yakuza 3', 'Yakuza 4', 'Yakuza 5', 'Yakuza 0', 'Yakuza 6: The Song of Life', 'Like a Dragon Gaiden: The Man Who Erased His Name']],
      ['Ichiban', 'Ichiban Kasuga and turn-based fights', ['Yakuza: Like a Dragon', 'Like a Dragon: Infinite Wealth']],
    ],
  },
  look: ['#8f1730', '#d6a93f'],
  map: {
    kind: 'rail', title: "Kiryu's years",
    note: 'In story order. Yakuza 0 is the usual first game; Like a Dragon starts afresh with a new hero.',
    rows: [
      ['Kazuma Kiryu', 'The Dragon of Dojima', [['Yakuza 0', '1988'], ['Yakuza', '2005'], ['Yakuza 2', '2006'], ['Yakuza 3', '2009'], ['Yakuza 4', '2010'], ['Yakuza 5', '2012'], ['Yakuza 6: The Song of Life', '2016'], ['Like a Dragon Gaiden: The Man Who Erased His Name', 'While Ichiban begins']]],
      ['Ichiban Kasuga', 'Turn-based from here', [['Yakuza: Like a Dragon', '2019'], ['Like a Dragon: Infinite Wealth', 'Hawaii, 2023']]],
      ['On the side', 'Same faces, other tales', [['Like a Dragon: Pirate Yakuza in Hawaii', 'Majima at sea'], ['Yakuza: Dead Souls', 'Zombies in Kamurocho'], ['Like a Dragon: Ishin!', 'Kyoto, the 1860s']]],
    ],
  },
  entries: [
    [2005, 'Yakuza'],
    [2006, 'Yakuza 2'],
    [2009, 'Yakuza 3'],
    [2010, 'Yakuza 4'],
    [2011, 'Yakuza: Dead Souls', 'spinoff'],
    [2012, 'Yakuza 5'],
    [2015, 'Yakuza 0'],
    [2016, 'Yakuza Kiwami', 'remake', { of: 'Yakuza' }],
    [2016, 'Yakuza 6: The Song of Life'],
    [2017, 'Yakuza Kiwami 2', 'remake', { of: 'Yakuza 2' }],
    [2019, 'The Yakuza Remastered Collection', 'collection', { includes: ['Yakuza 3', 'Yakuza 4', 'Yakuza 5'] }],
    [2020, 'Yakuza: Like a Dragon'],
    [2023, 'Like a Dragon: Ishin!', 'spinoff'],
    [2023, 'Like a Dragon Gaiden: The Man Who Erased His Name', 'spinoff'],
    [2024, 'Like a Dragon: Infinite Wealth'],
    [2025, 'Like a Dragon: Pirate Yakuza in Hawaii', 'spinoff'],
    [2026, 'Yakuza Kiwami 3 & Dark Ties', 'remake', { of: 'Yakuza 3' }],
  ],
};
