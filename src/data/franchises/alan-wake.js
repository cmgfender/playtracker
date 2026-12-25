// Alan Wake. Remedy's Control shares its universe but is a series of its own. The format is described in ../franchises.js.
export default {
  id: 'alan-wake', name: 'Alan Wake', aliases: ['Alan Wake'], prefix: ['alan wake'],
  guide: {
    about: "Remedy's thrillers about a writer whose horror story comes true, fought with light as much as with bullets. They share a world with Control.",
    start: 'Alan Wake, then American Nightmare if you like, then Alan Wake 2, in which he has been trapped for thirteen years.',
  },
  entries: [
    [2010, 'Alan Wake'],
    [2012, "Alan Wake's American Nightmare", 'spinoff'],
    [2021, 'Alan Wake Remastered', 'remaster', { of: 'Alan Wake' }],
    [2023, 'Alan Wake 2'],
  ],
};
