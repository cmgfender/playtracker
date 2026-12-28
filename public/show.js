// What to show: the kinds of information a person can turn off (Settings › What to show), kept as one
// setting, `hide_info`, with the kinds that are off. applyTheme() puts them on <html data-hide>, and
// index.html does so before the first paint.
//   In markup:  data-info="notes" on an element hides it with its kind (app.css).
//   In a page:  shows('streaks') where something else takes the place, or a request can be spared.
// The server trims the widgets' and the TV's answers by the same names (src/services/show.js).

/** The switches, in the groups Settings shows them: [kind, name, what it covers, where it needs a server]. */
export const SHOW_GROUPS = [
  ['Achievements', [
    ['achievements', 'Achievements', 'Platform achievements and trophies, on every page and in Vestigo’s own trophies'],
    ['rarity', 'How rare they are', 'The share of players who have an achievement, and your rarest'],
    ['addons', 'Add-ons', 'What you unlocked in each add-on, and about how long it took'],
  ]],
  ['Your play', [
    ['streaks', 'Streaks', 'Days in a row with play'],
    ['comparisons', 'Comparisons', 'More or less than last week, last month or your usual'],
    ['devices', 'Devices', 'The console or Steam Deck a session was played on'],
  ]],
  ['Games', [
    ['ratings', 'Your ratings', 'The stars on a game, and sorting by them'],
    ['notes', 'Notes', 'Your notes on games and sessions'],
    ['lengths', 'Game lengths', 'Time to beat, the finish forecast and how you compare'],
    ['genres', 'Genres and details', 'Genres, makers, engines and the rest of About'],
    ['have', 'How you have it', 'Bought, a subscription, borrowed or a disc: on a game’s menu and in Library'],
    ['cost', 'What an hour cost', 'On a game and in Insights, from the prices you typed'],
    ['gamestats', 'What the game counted', 'Matches won, enemies beaten and the like, as Xbox and Steam keep them'],
  ]],
  ['Around Vestigo', [
    ['captures', 'Captures', 'Screenshots and clips, in the menu and on games', 'server'],
    ['tidy', 'Suggestions to tidy up', 'Today’s prompts about duplicates, dates and statuses. Account problems always show'],
  ]],
];
export const INFO_KINDS = SHOW_GROUPS.flatMap(([, rows]) => rows.map(([kind]) => kind));

const hidden = () => (globalThis.document?.documentElement?.dataset?.hide || '').split(' ');
/** Is this kind of information shown? (Rarity goes with achievements.) */
export const shows = (kind) => { const h = hidden(); return !h.includes(kind) && !(kind === 'rarity' && h.includes('achievements')); };

// Vestigo's own trophies that count achievements (as in src/services/show.js)
const ACHIEVEMENT_TROPHIES = ['achievements', 'ach_games', 'ach_day', 'rare', 'ultra_rare', 'gamerscore', 'completions', 'platinums', 'year_completions', 'ach_streak', 'ach_days'];
const STREAK_TROPHIES = ['streak', 'weeks', 'ach_streak'];
export const showsTrophy = (x) => (shows('achievements') || !ACHIEVEMENT_TROPHIES.includes(x.kind))
  && (shows('rarity') || !['rare', 'ultra_rare'].includes(x.kind)) && (shows('streaks') || !STREAK_TROPHIES.includes(x.kind))
  && (shows('genres') || !['genres', 'genre_games', 'genre_hours'].includes(x.kind));
export const allTrophies = () => shows('rarity') && shows('streaks') && shows('genres');
export const showsFact = (x) => (shows('achievements') || x.event !== 'unlocked') && (shows('streaks') || x.kind !== 'streak');

/** GET /stats/milestones without the trophies that are hidden, its counts made anew. */
export function shownTrophies(m) {
  if (!m || allTrophies()) return m;
  const reached = m.reached.filter(showsTrophy);
  const count = (key) => reached.reduce((n, x) => ({ ...n, [x[key]]: (n[x[key]] || 0) + 1 }), {});
  return { ...m, reached, coming: m.coming.filter(showsTrophy), total: reached.length, grades: count('grade'), categories: count('category') };
}

const words = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.b ?? p.t ?? '')).join('');
/** Findings and story chapters ({ id, parts }) without the ones about something hidden. */
export function shownStories(list) {
  // ("22 achievements came with it." closes a series' or an era's chapter: the rest of it stays)
  const rest = (x) => (!shows('achievements') && x.parts.at(-1) === ' came with it.' ? { ...x, parts: x.parts.slice(0, -3) } : x);
  return (list || []).map(rest).filter((x) => !(!shows('achievements') && /achievement|unlock/i.test(words(x.parts)))
    && !(!shows('rarity') && x.id === 'rare') && !(!shows('genres') && x.id === 'engine') && !(!shows('comparisons') && x.id === 'changed'))
    .map((x) => {
      // ("The rarest: ..." closes a game's own chapter about its achievements)
      const at = shows('rarity') ? -1 : x.parts.indexOf(' The rarest: ');
      return at < 0 ? x : { ...x, parts: x.parts.slice(0, at) };
    });
}

// (a pick's reasons that say something about one of the kinds, by the ids GET /suggest gives them)
const REASON_KIND = { finish: 'achievements', rating: 'ratings', forecast: 'ratings', length: 'lengths', busy: 'lengths', busy_long: 'lengths', time_to_beat: 'lengths', like_liked: 'ratings', taste: 'genres' };
/** Why a game is suggested ([{ id, text }]), without the reasons about something hidden. */
export const shownReasons = (list) => list.filter((r) => !REASON_KIND[r.id] || shows(REASON_KIND[r.id]));
