import { lilaAccount } from './lichess.js';

// Lishogi (lishogi.org), shogi on a fork of Lichess' software: its API gives the same public answers.
export const lishogi = {
  id: 'lishogi',
  label: 'Lishogi',
  group: 'game',
  fields: [
    { key: 'username', label: 'Your Lishogi username', type: 'text', required: true, placeholder: 'yourname', help: 'The name on your profile page. Its link works too. No password or key is needed.' },
    { key: 'presence', label: 'See when you start and stop playing', type: 'select', options: ['on', 'off'], required: false, help: 'Asks Lishogi whether you are in a game every 2 minutes, so sessions get close start and end times.' },
  ],
  need: 'Your Lishogi username',
  minutes: 1,
  about: 'Shogi (Japanese chess) on lishogi.org: the time you have spent playing, and when you last played.',
  notes: 'All your shogi on Lishogi as one game: total time playing, the last game, and live "currently playing". Vestigo is not affiliated with Lishogi.',
  profile: {
    history: {
      update: 'on-exit', // the time of a game is added when it ends
      lag_min: 1,
      last_played: 'end',
      single_title: true,
      complete_library: true,
    },
    presence: { interval_sec: 120, sync_after_sec: 300 },
  },
  capabilities: {
    lifetime: 'GET /api/user/{name}: playTime.total (seconds)',
    recent: null,
    last_played: 'the last move of your latest game',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: 'GET /api/users/status',
    history_anchors: 'the day you joined Lishogi',
    achievements: null,
    rate_limit: 'one request at a time; Vestigo makes 2 a sync',
    limitations: [
      'All variants and speeds count together, as one game.',
      'Puzzles, studies and analysis are not in the time Lishogi reports.',
    ],
  },

  ...lilaAccount({ id: 'lishogi', label: 'Lishogi', host: 'lishogi.org' }),
};
