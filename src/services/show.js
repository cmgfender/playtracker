// What the person chose not to see (Settings › What to show; the `hide_info` setting): a list of
// kinds of information, hidden wherever Vestigo shows them. Nothing is deleted and nothing stops
// being recorded or counted. The web pages leave these out themselves (public/show.js names the same
// kinds); the widgets and the Apple TV draw what one answer holds (/glance, /showcase), so those
// two answers leave them out here. Every other API answer, export and alert stays whole.

export const INFO_KINDS = ['achievements', 'rarity', 'streaks', 'comparisons', 'devices', 'ratings', 'notes', 'lengths', 'genres', 'captures', 'tidy', 'addons', 'have', 'cost', 'gamestats'];

/** Vestigo's own trophies that count achievements, and those that count days in a row (services/milestones.js). */
const ACHIEVEMENT_TROPHIES = new Set(['achievements', 'ach_games', 'ach_day', 'rare', 'ultra_rare', 'gamerscore', 'completions', 'platinums', 'year_completions', 'ach_streak', 'ach_days']);
const STREAK_TROPHIES = new Set(['streak', 'weeks', 'ach_streak']);

/** 'notes, streaks' as a Set of the kinds hidden (names of a newer version are ignored). Rarity goes with achievements. */
export function hiddenKinds(value) {
  const out = new Set(String(value || '').split(',').map((x) => x.trim()).filter((x) => INFO_KINDS.includes(x)));
  if (out.has('achievements')) out.add('rarity');
  return out;
}

/** Whether a trophy, reached or coming, may be shown. */
export const showsTrophy = (hide) => (x) => !(hide.has('achievements') && ACHIEVEMENT_TROPHIES.has(x.kind))
  && !(hide.has('rarity') && (x.kind === 'rare' || x.kind === 'ultra_rare')) && !(hide.has('streaks') && STREAK_TROPHIES.has(x.kind))
  && !(hide.has('genres') && ['genres', 'genre_games', 'genre_hours'].includes(x.kind));
/** Whether a fact, of today or of this day in earlier years, may be shown. */
export const showsFact = (hide) => (x) => !(hide.has('achievements') && x.event === 'unlocked') && !(hide.has('streaks') && x.kind === 'streak');

/** GET /glance without what is hidden. */
export function trimGlance(g, hide) {
  if (!hide.size) return g;
  const out = { ...g, milestones: g.milestones.filter(showsTrophy(hide)), on_this_day: g.on_this_day.filter(showsFact(hide)) };
  if (hide.has('streaks')) out.streak = null;
  if (hide.has('comparisons')) out.week = { ...g.week, usual_minutes: null, compare: null };
  if (hide.has('achievements')) out.games = out.games.map((x) => ({ ...x, achievements: null }));
  if (hide.has('lengths')) {
    out.games = out.games.map((x) => ({ ...x, forecast: null }));
    if (g.playing) out.playing = { ...g.playing, forecast: null };
  }
  return out;
}

/** GET /showcase without what is hidden: the TV skips a frame whose part is missing. */
export function trimShowcase(s, hide) {
  if (!hide.size) return s;
  const out = { ...s, hide: [...hide], milestones: { ...s.milestones, reached: s.milestones.reached.filter(showsTrophy(hide)), coming: s.milestones.coming.filter(showsTrophy(hide)) } };
  if (hide.has('genres') && s.legends) out.legends = s.legends.filter(x => x.kind !== 'genre' && x.kind !== 'maker');
  const fact = showsFact(hide);
  out.facts = { ...s.facts, facts: s.facts.facts.filter(fact), on_this_day: s.facts.on_this_day.filter(fact) };
  out.played_on_this_day = s.played_on_this_day.filter(fact);
  if (hide.has('streaks')) {
    out.week = { ...s.week, streaks: null };
    out.year_stats = { ...s.year_stats, streaks: null };
    out.records = { ...s.records, longest_streak: null, current_streak: null, highlights: (s.records.highlights || []).filter((h) => h.id !== 'longest_streak') };
  }
  if (hide.has('achievements')) {
    out.achievements = null;
    out.unlocks = null;
    // (the TV reads achievements as a number that is always there)
    out.trophy_case = { ...s.trophy_case, achievements: 0, gamerscore: null, platinums: 0, completed: 0, shelf: [] };
  }
  if (hide.has('rarity')) {
    out.rarity = null;
    out.trophy_case = { ...out.trophy_case, rarest: null, rarest_list: [] };
    if (out.achievements) out.achievements = { ...out.achievements, rarest: [] };
    if (out.unlocks) out.unlocks = out.unlocks.map((u) => ({ ...u, rarity: null }));
  }
  return out;
}
