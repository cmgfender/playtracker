// Kinect Sports. The format is described in ../franchises.js.
export default {
  id: 'kinect-sports', name: 'Kinect Sports', aliases: ['Kinect Sports'], prefix: ['kinect sports'],
  guide: {
    about: 'Sports played with your whole body in front of a Kinect, by Rare, with BigPark on Season Two. The first has bowling, boxing and football among its six; Rivals, on Xbox One, adds climbing and jet skis.',
    start: 'Any of them, with a Kinect.',
  },
  look: ['#1d5b2c', '#8fd14a'],
  endless: true,
  entries: [
    [2010, 'Kinect Sports'],
    [2011, 'Kinect Sports: Season Two', 'main', { aka: ['Kinect Sports 2'] }],
    [2012, 'Kinect Sports Ultimate Collection', 'collection', { includes: ['Kinect Sports', 'Kinect Sports: Season Two'] }],
    [2014, 'Kinect Sports Rivals'],
  ],
};
