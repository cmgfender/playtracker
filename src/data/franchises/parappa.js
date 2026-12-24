// PaRappa the Rapper. The format is described in ../franchises.js.
export default {
  id: 'parappa', name: 'PaRappa the Rapper', aliases: ['PaRappa the Rapper', 'PaRappa'],
  prefix: ['parappa the rapper', 'um jammer lammy'],
  guide: {
    about: 'A paper-thin dog raps his way through life, answering his teachers line by line. The first is often called the first true rhythm game.',
    start: 'The first one, remastered in 2017.',
  },
  look: ['#8a4a12', '#f7d24a'],
  entries: [
    [1996, 'PaRappa the Rapper'],
    [1999, 'Um Jammer Lammy', 'spinoff'],
    [2001, 'PaRappa the Rapper 2'],
    [2017, 'PaRappa the Rapper Remastered', 'remaster', { of: 'PaRappa the Rapper' }],
  ],
};
