// Assassin's Creed. The format is described in ../franchises.js.
export default {
  id: 'assassins-creed', name: "Assassin's Creed", aliases: ["Assassin's Creed"], prefix: ["assassin's creed"],
  eras: [
    ["Assassin's Creed", 'The Desmond saga', "Altaïr, Ezio and Connor, framed by Desmond Miles's story"],
    ["Assassin's Creed IV: Black Flag", 'After Desmond', 'Pirates, the French Revolution and Victorian London, with Abstergo in the present'],
    ["Assassin's Creed Origins", 'The RPG era', "Open-world role-playing in Egypt, Greece and England, Mirage's stealth in Baghdad, Japan, and the Black Flag remake"],
  ],
  guide: {
    about: "Ubisoft's historical adventures: in the present day, the Animus lets you relive an ancestor's memories, so each game is a new place and time. Since Origins most of them are open-world RPGs.",
    start: "Start anywhere, but some games are one story: Ezio's three (II, Brotherhood, Revelations), and the Kenway games (Black Flag, Rogue, III).",
    lines: [
      ['Ezio', 'Ezio Auditore, from Florence to Constantinople', ["Assassin's Creed II", "Assassin's Creed Brotherhood", "Assassin's Creed Revelations"]],
      ['The Kenway saga', 'The Kenways and Shay Cormac, from the Caribbean to the American Revolution', ["Assassin's Creed III", "Assassin's Creed IV: Black Flag", "Assassin's Creed Rogue"]],
      ['Desmond', "Desmond Miles' present-day story, which ends in III", ["Assassin's Creed", "Assassin's Creed II", "Assassin's Creed Brotherhood", "Assassin's Creed Revelations", "Assassin's Creed III"]],
      ['The RPGs', 'Big open worlds with levels and loot: Egypt, Greece, the Vikings, feudal Japan', ["Assassin's Creed Origins", "Assassin's Creed Odyssey", "Assassin's Creed Valhalla", "Assassin's Creed Shadows"]],
      ['Chronicles', 'Side-scrolling stealth in China, India and Russia', ["Assassin's Creed Chronicles: China", "Assassin's Creed Chronicles: India", "Assassin's Creed Chronicles: Russia"]],
    ],
  },
  look: ['#9b1c2c', '#e6e2da'],
  map: {
    kind: 'rail', title: 'Two thousand years of history',
    note: 'Every place and year you can visit, in the order they happened.',
    rows: [
      ['The ancient world', 'Before the Assassins had a name', [["Assassin's Creed Odyssey", '431 BC · Greece'], ["Assassin's Creed Origins", '49 BC · Egypt']]],
      ['The Middle Ages', 'Baghdad, England, the Holy Land', [["Assassin's Creed Mirage", '861 · Baghdad'], ["Assassin's Creed Valhalla", '872 · England'], ["Assassin's Creed", '1191 · Holy Land']]],
      ['Renaissance to samurai', 'Ezio, then Naoe and Yasuke', [["Assassin's Creed II", '1476 · Italy'], ["Assassin's Creed Brotherhood", '1499 · Rome'], ["Assassin's Creed Revelations", '1511 · Constantinople'], ["Assassin's Creed Shadows", '1579 · Japan']]],
      ['Age of revolutions', 'The Kenways, Paris and London', [["Assassin's Creed IV: Black Flag", '1715 · Caribbean'], ["Assassin's Creed Rogue", '1752 · North Atlantic'], ["Assassin's Creed III", '1754 · Colonial America'], ["Assassin's Creed III: Liberation", '1765 · New Orleans'], ["Assassin's Creed Unity", '1789 · Paris'], ["Assassin's Creed Syndicate", '1868 · London']]],
    ],
  },
  entries: [
    [2007, "Assassin's Creed"],
    [2009, "Assassin's Creed II"],
    [2009, "Assassin's Creed: Bloodlines", 'spinoff'],
    [2010, "Assassin's Creed Brotherhood"],
    [2011, "Assassin's Creed Revelations"],
    [2012, "Assassin's Creed III"],
    [2012, "Assassin's Creed III: Liberation", 'spinoff'],
    [2013, "Assassin's Creed IV: Black Flag"],
    [2014, "Assassin's Creed Liberation HD", 'remaster', { of: "Assassin's Creed III: Liberation" }],
    [2014, "Assassin's Creed Unity"],
    [2014, "Assassin's Creed Rogue"],
    [2015, "Assassin's Creed Chronicles: China", 'spinoff'],
    [2015, "Assassin's Creed Syndicate"],
    [2016, "Assassin's Creed Chronicles: India", 'spinoff'],
    [2016, "Assassin's Creed Chronicles: Russia", 'spinoff'],
    [2016, "Assassin's Creed: The Ezio Collection", 'collection', { includes: ["Assassin's Creed II", "Assassin's Creed Brotherhood", "Assassin's Creed Revelations"] }],
    [2017, "Assassin's Creed Origins", 'main', { expansions: ["Assassin's Creed Origins: The Hidden Ones", "Assassin's Creed Origins: The Curse of the Pharaohs"] }],
    [2018, "Assassin's Creed Rogue Remastered", 'remaster', { of: "Assassin's Creed Rogue" }],
    [2018, "Assassin's Creed Odyssey", 'main', { expansions: ["Assassin's Creed Odyssey: Legacy of the First Blade", "Assassin's Creed Odyssey: The Fate of Atlantis"] }],
    [2019, "Assassin's Creed III Remastered", 'remaster', { of: ["Assassin's Creed III", "Assassin's Creed III: Liberation"] }],
    [2019, "Assassin's Creed: The Rebel Collection", 'collection', { includes: ["Assassin's Creed IV: Black Flag", "Assassin's Creed Rogue"] }],
    [2020, "Assassin's Creed Valhalla", 'main', { expansions: ["Assassin's Creed Valhalla: Wrath of the Druids", "Assassin's Creed Valhalla: The Siege of Paris", "Assassin's Creed Valhalla: Dawn of Ragnarök"] }],
    [2023, "Assassin's Creed Mirage"],
    [2023, "Assassin's Creed Nexus VR", 'spinoff'],
    [2025, "Assassin's Creed Shadows", 'main', { expansions: ["Assassin's Creed Shadows: Claws of Awaji"] }],
    [2026, "Assassin's Creed Black Flag Resynced", 'remake', { of: "Assassin's Creed IV: Black Flag" }],
  ],
  // by when each is set: Odyssey (431 BC), Origins (49 BC), Mirage (861), Valhalla (872), Assassin's
  // Creed (1191), II (1476), Brotherhood (1499), Revelations (1511), Shadows (1579), Black Flag
  // (1715), Rogue (1752), III (1754), Liberation (1765), Unity (1789), Syndicate (1868)
  story: ["Assassin's Creed Odyssey", "Assassin's Creed Origins", "Assassin's Creed Mirage", "Assassin's Creed Valhalla", "Assassin's Creed", "Assassin's Creed II", "Assassin's Creed Brotherhood",
    "Assassin's Creed Revelations", "Assassin's Creed Shadows", "Assassin's Creed IV: Black Flag", "Assassin's Creed Rogue", "Assassin's Creed III", "Assassin's Creed III: Liberation", "Assassin's Creed Unity", "Assassin's Creed Syndicate"],
};
