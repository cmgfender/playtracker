// Truck Simulator. The format is described in ../franchises.js.
export default {
  id: 'truck-simulator', name: 'Truck Simulator', aliases: ['Truck Simulator', 'Euro Truck Simulator', 'American Truck Simulator'],
  prefix: ['euro truck simulator', 'american truck simulator'],
  guide: {
    about: "SCS Software's long drives: deliver cargo, build up a company, and watch the map grow with each expansion.",
    start: 'Choose the roads you would like to see: Europe or America.',
  },
  look: ['#1f3f63', '#f29a38'],
  endless: true,
  entries: [
    [2008, 'Euro Truck Simulator'],
    [2012, 'Euro Truck Simulator 2'],
    [2016, 'American Truck Simulator'],
  ],
};
