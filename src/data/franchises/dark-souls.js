// Souls. The format is described in ../franchises.js.
export default {
  id: 'dark-souls', name: 'Souls', aliases: ['Dark Souls', "Demon's Souls", 'Souls'], prefix: ['dark souls'],
  guide: {
    about: "FromSoftware's hard, sparse action RPGs: learn from each death, find your own way, and piece the story together from item descriptions. Demon's Souls began it; Bloodborne, Sekiro and Elden Ring carried the idea on in worlds of their own.",
    start: "Dark Souls III closes the trilogy's story, so play it last; any of the others is a fine first game.",
    lines: [
      ['The Dark Souls trilogy', 'Lordran, Drangleic and Lothric: one cycle of fire and dark', ['Dark Souls', 'Dark Souls II', 'Dark Souls III']],
    ],
  },
  look: ['#5c4326', '#e08a3a'],
  map: {
    kind: 'rail', title: 'Kingdoms at their end',
    note: "Demon's Souls came first and stands apart; the three Dark Souls share a world, ages apart.",
    rows: [
      ['Before it', 'Where the idea began', [["Demon's Souls", 'Boletaria']]],
      ['The age of fire', 'Three kingdoms, ages apart', [['Dark Souls', 'Lordran'], ['Dark Souls II', 'Drangleic'], ['Dark Souls III', 'Lothric']]],
    ],
  },
  entries: [
    [2009, "Demon's Souls"],
    [2011, 'Dark Souls'],
    [2012, 'Dark Souls: Prepare to Die Edition', 'rerelease', { of: 'Dark Souls' }],
    [2014, 'Dark Souls II'],
    [2015, 'Dark Souls II: Scholar of the First Sin', 'rerelease', { of: 'Dark Souls II' }],
    [2016, 'Dark Souls III'],
    [2018, 'Dark Souls: Remastered', 'remaster', { of: 'Dark Souls' }],
    [2018, 'Dark Souls Trilogy', 'collection', { includes: ['Dark Souls: Remastered', 'Dark Souls II: Scholar of the First Sin', 'Dark Souls III'] }],
    [2020, "Demon's Souls (2020)", 'remake', { of: "Demon's Souls" }],
  ],
};
