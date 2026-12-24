// Tom Clancy's Rainbow Six. The format is described in ../franchises.js.
export default {
  id: 'rainbow-six', name: "Tom Clancy's Rainbow Six", aliases: ["Tom Clancy's Rainbow Six", 'Rainbow Six'], prefix: ["tom clancy's rainbow six", 'rainbow six'],
  eras: [
    ["Tom Clancy's Rainbow Six", 'Plan and execute', 'Plan the raid, then run it: the PC games from Rainbow Six to Raven Shield'],
    ["Tom Clancy's Rainbow Six: Lockdown", 'Console action', 'Faster action with cover: Lockdown and the two Vegas games'],
    ["Tom Clancy's Rainbow Six Siege", 'Siege', 'Five against five with walls to breach, and the Extraction spin-off'],
  ],
  guide: {
    about: "Tom Clancy's counter-terrorist team: slow, planned raids in the first games, and in Siege five attackers against five defenders.",
    start: 'Rainbow Six Siege to play with others, or Vegas for a story.',
  },
  look: ['#27405e', '#e2b23c'],
  map: {
    kind: 'lanes', title: 'How the team works',
    note: 'Extraction is a spin-off of Siege.',
    rows: [
      ['Plan, then go in', 'Every move drawn on the map first', ["Tom Clancy's Rainbow Six", "Tom Clancy's Rainbow Six: Rogue Spear", "Tom Clancy's Rainbow Six 3: Raven Shield"]],
      ['Console action', 'Faster, with cover', ["Tom Clancy's Rainbow Six: Lockdown", "Tom Clancy's Rainbow Six: Vegas", "Tom Clancy's Rainbow Six: Vegas 2"]],
      ['Siege', 'Five against five, and walls to breach', ["Tom Clancy's Rainbow Six Siege", "Tom Clancy's Rainbow Six Extraction"]],
    ],
  },
  entries: [
    [1998, "Tom Clancy's Rainbow Six", 'main', { aka: ['Rainbow Six'] }],
    [1999, "Tom Clancy's Rainbow Six: Rogue Spear", 'main', { aka: ['Rainbow Six: Rogue Spear'] }],
    [2003, "Tom Clancy's Rainbow Six 3: Raven Shield", 'main', { aka: ['Rainbow Six 3: Raven Shield', "Tom Clancy's Rainbow Six 3", 'Rainbow Six 3'] }],
    [2005, "Tom Clancy's Rainbow Six: Lockdown", 'main', { aka: ['Rainbow Six: Lockdown'] }],
    [2006, "Tom Clancy's Rainbow Six: Vegas", 'main', { aka: ['Rainbow Six: Vegas'] }],
    [2008, "Tom Clancy's Rainbow Six: Vegas 2", 'main', { aka: ['Rainbow Six: Vegas 2'] }],
    [2015, "Tom Clancy's Rainbow Six Siege", 'main', { aka: ['Rainbow Six Siege', "Tom Clancy's Rainbow Six Siege X", 'Rainbow Six Siege X'] }],
    [2022, "Tom Clancy's Rainbow Six Extraction", 'spinoff', { aka: ['Rainbow Six Extraction'] }],
  ],
};
