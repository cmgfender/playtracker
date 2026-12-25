// Zero Escape. The format is described in ../franchises.js.
export default {
  id: 'zero-escape', name: 'Zero Escape', aliases: ['Zero Escape', 'Kyokugen Dasshutsu'], prefix: ['zero escape', '999 nine hours', 'kyokugen dasshutsu'],
  guide: {
    about: "Kotaro Uchikoshi's visual novels with escape rooms: nine people, a deadly game and many endings that matter.",
    start: "Nine Hours, Nine Persons, Nine Doors, then Virtue's Last Reward and Zero Time Dilemma, in that order.",
  },
  look: ['#2a2f4a', '#c4473a'],
  entries: [
    [2009, 'Nine Hours, Nine Persons, Nine Doors', 'main', { aka: ['999: Nine Hours, Nine Persons, Nine Doors', 'Zero Escape: Nine Hours, Nine Persons, Nine Doors'] }],
    [2012, "Zero Escape: Virtue's Last Reward", 'main', { aka: ["Virtue's Last Reward"] }],
    [2016, 'Zero Escape: Zero Time Dilemma', 'main', { aka: ['Zero Time Dilemma'] }],
    [2017, 'Zero Escape: The Nonary Games', 'collection', { includes: ['Nine Hours, Nine Persons, Nine Doors', "Zero Escape: Virtue's Last Reward"] }],
  ],
};
