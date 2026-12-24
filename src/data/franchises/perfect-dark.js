// Perfect Dark. The format is described in ../franchises.js.
export default {
  id: 'perfect-dark', name: 'Perfect Dark', aliases: ['Perfect Dark'], prefix: ['perfect dark'],
  guide: {
    about: "Rare's shooters about agent Joanna Dark, made after its GoldenEye 007.",
    start: 'Perfect Dark. Perfect Dark Zero is set before it.',
  },
  entries: [
    [2000, 'Perfect Dark'],
    [2005, 'Perfect Dark Zero'],
  ],
  // Zero is a prequel, set three years before Perfect Dark
  story: ['Perfect Dark Zero', 'Perfect Dark'],
};
