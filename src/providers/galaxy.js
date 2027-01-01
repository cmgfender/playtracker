// GOG and Epic, through GOG Galaxy on the player's own PC. Neither store lets another program ask it for
// play time, but Galaxy keeps every game's minutes in a database of its own, Epic's too once Epic is
// connected there. A small script on the PC (public/helper/galaxy.ps1) reads that database and sends the
// names, minutes and last play of these two stores' games to POST /api/v1/galaxy/report. It never signs
// in anywhere, and Galaxy's own sign-ins stay on the PC.
const store = (id, label, about, first) => ({
  id,
  label,
  group: 'store',
  fields: [],
  need: 'GOG Galaxy on your Windows PC',
  minutes: 2,
  about,
  notes: `${first}A small helper on the PC reads GOG Galaxy’s own record every ten minutes while the PC is on, and sends only each game’s name, minutes and last play. It never signs in to ${label}.`,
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
    lifetime: 'minutes Galaxy counted for each game',
    recent: null,
    last_played: 'the last play Galaxy noted',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'None (your own PC)',
    limitations: [
      'Windows only.',
      'Counts what GOG Galaxy counts. Play that Galaxy didn’t see is missing here too.',
      ...(id === 'epic' ? ['Epic has to be connected inside GOG Galaxy: Settings, then Integrations.'] : []),
    ],
  },
  async fetchLibrary() {
    return { items: null };
  },
});

export const gog = store('gog', 'GOG', 'How long you played each GOG game, and when you last did.', '');
export const epic = store('epic', 'Epic Games', 'How long you played each Epic game, and when you last did, as GOG Galaxy counted it.', 'Connect Epic inside GOG Galaxy first. ');
