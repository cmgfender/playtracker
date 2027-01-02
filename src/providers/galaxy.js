// GOG and Epic, through what the player's own PC already keeps. Neither store lets another program ask it for
// play time, but the launchers write it down: GOG Galaxy on Windows in a database (Epic's too, once Epic is
// connected there), Heroic and Lutris on Linux in files of theirs. A small script on the PC
// (public/helper/windows.ps1, launchers.py) reads that and sends the names, minutes and last play of these two
// stores' games to POST /api/v1/galaxy/report. It never signs in anywhere, and the launchers' own sign-ins
// stay on the PC. On Windows it also notices which game is running, which covers every other store: "PC games".
const store = (id, label, about, first) => ({
  id,
  label,
  group: 'store',
  fields: [],
  need: 'GOG Galaxy on Windows, or Heroic or Lutris on Linux or a Steam Deck',
  minutes: 2,
  about,
  notes: `${first}Vestigo PC Game Tool can sync GOG and Epic together every ten minutes. You choose what to share before setup. It doesn’t need your ${label} password or check running games by default.`,
  push: true,
  helper: 'galaxy',
  profile: {
    history: {
      // (one total a game, written when it closes: a whole evening can arrive in one report)
      update: 'on-exit',
      last_played: 'end',
      complete_library: false, // (only played games are sent)
    },
  },
  capabilities: {
    lifetime: 'minutes your launcher counted for each game',
    recent: null,
    last_played: 'the last play your launcher noted',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'None (your own PC)',
    limitations: [
      'Reads GOG Galaxy on Windows, and Heroic and Lutris on Linux. Not on a Mac.',
      'Counts what your launcher counts. Play that it didn’t see is missing here too.',
      ...(id === 'epic' ? ['On Windows, Epic has to be connected inside GOG Galaxy: Settings, then Integrations.'] : []),
    ],
  },
  async fetchLibrary() {
    return { items: null };
  },
});

export const gog = store('gog', 'GOG', 'How long you played each GOG game, and when you last did.', '');
export const epic = store('epic', 'Epic Games', 'How long you played each Epic game, and when you last did, as your launcher counted it.', 'On Windows, connect Epic inside GOG Galaxy first. ');

export const pcgames = {
  id: 'pcgames',
  label: 'PC games',
  group: 'store',
  exact: true, // every session comes with its own start and end
  fields: [],
  need: 'Windows, or Lutris, Heroic or Prism Launcher on Linux or a Steam Deck',
  minutes: 2,
  about: 'Games from Battle.net, EA, Ubisoft, Riot, Amazon, Rockstar, Minecraft: Java Edition, other launchers, and games from no store. On Windows you can also time Steam and Xbox games.',
  notes: 'On Windows, Vestigo PC Game Tool checks running programs locally to time recognized games. You choose whether to show live play. On Linux and Steam Deck it reads launcher records. No store password needed.',
  push: true,
  helper: 'galaxy',
  profile: {
    history: {
      update: 'on-exit',
      last_played: 'end',
      complete_library: false,
    },
  },
  capabilities: {
    lifetime: 'the sum of your play sessions (on Linux, your launcher’s total)',
    recent: null,
    last_played: 'the end of the latest session',
    first_played: 'the start of the first session',
    play_count: null,
    per_device: 'the store each session was played from',
    presence: 'on Windows, within half a minute',
    history_anchors: null,
    achievements: null,
    rate_limit: 'None (your own PC)',
    limitations: [
      'On Windows it counts from the day you set it up. These stores let nobody read older hours.',
      'A game left open counts as played, as it does on Steam.',
      'Steam and Xbox games are left to your Steam and Xbox accounts.',
    ],
  },
  async fetchLibrary() {
    return { items: null };
  },
};
