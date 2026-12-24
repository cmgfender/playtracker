// Minecraft. The format is described in ../franchises.js.
export default {
  id: 'minecraft', name: 'Minecraft', aliases: ['Minecraft'], prefix: ['minecraft'],
  eras: [
    ['Minecraft', 'Mojang', 'The sandbox game, released before Microsoft bought Mojang'],
    ['Minecraft: Story Mode', 'Microsoft', 'Spin-offs made after Microsoft bought Mojang in 2014'],
  ],
  guide: {
    about: 'A world of blocks to mine, build and survive in, first made by Markus Persson and then by Mojang. The spin-offs take the same world into stories, dungeons and strategy.',
    start: 'Minecraft. None of the spin-offs needs another one.',
  },
  look: ['#3b6b26', '#8a5a34'],
  entries: [
    [2011, 'Minecraft', 'main', { aka: ['Minecraft: Java Edition', 'Minecraft: Bedrock Edition', 'Minecraft: Java & Bedrock Edition', 'Minecraft: Pocket Edition', 'Minecraft: Xbox 360 Edition'] }],
    [2015, 'Minecraft: Story Mode', 'spinoff'],
    [2017, 'Minecraft: Story Mode - Season Two', 'spinoff'],
    [2019, 'Minecraft Earth', 'spinoff'],
    [2020, 'Minecraft Dungeons', 'spinoff'],
    [2023, 'Minecraft Legends', 'spinoff'],
    [2026, 'Minecraft Dungeons II', 'spinoff'],
  ],
};
