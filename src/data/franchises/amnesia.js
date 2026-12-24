// Amnesia. The format is described in ../franchises.js.
export default {
  id: 'amnesia', name: 'Amnesia', aliases: ['Amnesia'],
  prefix: ['amnesia: the dark descent', 'amnesia: rebirth', 'amnesia: the bunker', 'amnesia: a machine for pigs', 'amnesia: collection'],
  guide: {
    about: "Frictional's horror games about people who have forgotten what they did, and what is following them in the dark.",
    start: 'Every story stands on its own. The Dark Descent comes first, and Rebirth looks back to it.',
  },
  look: ['#3a2a1c', '#d99a4e'],
  entries: [
    [2010, 'Amnesia: The Dark Descent'],
    [2013, 'Amnesia: A Machine for Pigs'],
    [2016, 'Amnesia: Collection', 'collection', { includes: ['Amnesia: The Dark Descent', 'Amnesia: A Machine for Pigs'] }],
    [2020, 'Amnesia: Rebirth'],
    [2023, 'Amnesia: The Bunker'],
  ],
};
