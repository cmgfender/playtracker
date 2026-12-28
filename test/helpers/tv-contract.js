// What Vestigo on Apple TV decodes from GET /api/v1/showcase (vestigo-ios TV/App/VestigoAPI.swift),
// written out as a schema. Swift's JSONDecoder is strict: a required field that is missing or null,
// a fraction where an Int is declared, or a number sent as a string fails the WHOLE showcase and
// the TV shows an error instead of your stats. Keys are snake_case (convertFromSnakeCase).
//
// Types: 'int' (whole number), 'num' (any finite number), 'str', 'bool', [T] (array of T),
// { k: T } (object), { '*': T } (dictionary). A trailing '?' on a key = optional (Swift `T?`).
// Keep it in step with the Swift structs when either side changes.

const pick = { game_id: 'int', 'title?': 'str', minutes: 'num', 'cover?': 'str' };
const platformMinutes = { 'platform?': 'str', minutes: 'num', 'games?': 'int' };
const busiest = { day: 'str', minutes: 'num' };
const fact = { text: 'str', 'bold?': 'str', 'kind?': 'str', 'game_id?': 'int', 'title?': 'str', 'years_ago?': 'int', 'year?': 'int', 'minutes?': 'num', 'event?': 'str' };
pick['game_id?'] = pick.game_id; delete pick.game_id;
const period = {
  total_minutes: 'num', sessions: 'int', games_played: 'int', 'days_played?': 'int',
  'series?': [{ key: 'str', minutes: 'num', 'estimated?': 'num' }],
  'top_games?': [{ title: 'str', 'cover_url?': 'str', 'game_id?': 'int', minutes: 'num', 'sessions?': 'int' }],
  'platforms?': [platformMinutes],
  'streaks?': { current: 'int', longest: 'int', 'longest_end?': 'str' },
  'busiest_day?': busiest,
  'longest_session?': { minutes: 'num', 'title?': 'str', 'game_id?': 'int' },
};

export const SHOWCASE = {
  'generated_at?': 'num', 'year?': 'int',
  lifetime: { total_minutes: 'num', sessions: 'int', games: 'int', games_played: 'int', platforms: [platformMinutes] },
  today: { total_minutes: 'num', sessions: 'int', games_played: 'int', 'hours?': ['num'] },
  week: period,
  year_stats: period,
  heatmap: { year: 'int', days: { '*': 'num' }, 'estimated_days?': { '*': 'num' } },
  playing_now: [{ 'platform?': 'str', title: 'str', 'cover_url?': 'str', 'minutes?': 'num', 'device?': 'str', 'game_id?': 'int' }],
  recent_games: [{ id: 'int', title: 'str', 'cover_url?': 'str', 'minutes?': 'num', 'recent_minutes?': 'num', 'platforms?': ['str'], 'last_played_at?': 'num' }],
  'achievements?': { 'unlocked?': 'int', 'totals?': { unlocked: 'int', total: 'int', 'percent?': 'num', 'completed?': 'int' } },
  'facts?': { facts: [fact], 'on_this_day?': [fact] },
  'played_on_this_day?': [fact],
  'week_days?': [{ day: 'str', minutes: 'num', platform: 'str' }],
  'time_machine?': { games: [{ game_id: 'int', title: 'str', released: 'str', first_day: 'str', minutes: 'num', platform: 'str' }], 'late?': 'int' },
  'milestones?': {
    'total?': 'int', 'grades?': { 'bronze?': 'int', 'silver?': 'int', 'gold?': 'int', 'platinum?': 'int' },
    reached: [{ text: 'str', 'day?': 'str', 'category?': 'str', 'game_id?': 'int', 'grade?': 'str', 'precision?': 'str' }],
    'best?': [{ text: 'str', 'day?': 'str', 'category?': 'str', 'game_id?': 'int', 'grade?': 'str', 'precision?': 'str' }],
    coming: [{ text: 'str', 'percent?': 'num', 'grade?': 'str' }],
  },
  'secret_trophies?': {
    found: 'int', total: 'int', themes: [{
      name: 'str', found: 'int', total: 'int',
      'finds?': [{ id: 'str', name: 'str', 'rarity?': 'str', day: 'str', 'note?': 'str', 'game_id?': 'int', 'title?': 'str' }],
      'riddle?': { theme: 'str', 'rarity?': 'str', hint: 'str', 'close?': 'bool' },
    }],
    rarities: [{ name: 'str', found: 'int', total: 'int' }],
    recent: [{ id: 'str', name: 'str', theme: 'str', 'rarity?': 'str', day: 'str', 'note?': 'str', 'games?': [{ game_id: 'int', title: 'str', 'cover_url?': 'str' }] }],
    'riddles?': [{ theme: 'str', 'rarity?': 'str', hint: 'str', 'close?': 'bool' }],
  },
  'trophy_case?': {
    minutes: 'num', games: 'int', achievements: 'int', 'gamerscore?': 'int', 'platinums?': 'int', 'completed?': 'int',
    'rarest?': { 'name?': 'str', 'description?': 'str', 'icon_url?': 'str', 'rarity?': 'num', 'unlocked_at?': 'num', 'game_id?': 'int', 'title?': 'str', 'platform?': 'str' },
    'top_game?': { game_id: 'int', title: 'str', 'cover_url?': 'str', minutes: 'num', 'share?': 'num' },
  },
  'records?': {
    'longest_session?': { minutes: 'num', 'game_id?': 'int', 'title?': 'str', 'cover_url?': 'str', 'platform?': 'str', 'day?': 'str' },
    'biggest_day?': busiest,
    'best_week?': { from: 'str', 'to?': 'str', minutes: 'num' },
    'highlights?': [{ id: 'str', text: 'str', 'value?': 'num' }],
  },
  'series?': [{ id: 'str', name: 'str', games: 'int', 'played?': 'int', 'finished?': 'int', minutes: 'num', 'first_year?': 'int', 'last_year?': 'int', 'covers?': ['str'] }],
  'comparisons?': [{ id: 'str', text: 'str', value: 'num' }],
  'art?': { '*': { 'hero?': 'str', 'hero_alt?': 'str', 'logo?': 'str', 'cover?': 'str' } },
  'clock?': {
    hours: ['num'], 'weekday?': ['num'], 'grid?': [['num']], 'platforms?': [{ platform: 'str', hours: ['num'] }],
    'total_minutes?': 'num', 'tracked_minutes?': 'num', 'untimed_minutes?': 'num',
  },
  'year_race?': { year: 'int', months: ['str'], games: [{ game_id: 'int', title: 'str', 'cover?': 'str', minutes: ['num'] }], 'leaders?': [{ month: 'str', game_id: 'int', title: 'str', minutes: 'num' }] },
  'platform_years?': [{ year: 'int', platforms: [{ platform: 'str', minutes: 'num' }] }],
  'rarity?': { total: 'int', steps: [{ from: 'num', to: 'num', count: 'int' }] },
  'unlocks?': [{ 'name?': 'str', 'icon_url?': 'str', 'rarity?': 'num', 'unlocked_at?': 'num', 'grade?': 'str', 'points?': 'num', 'platform?': 'str', 'game_id?': 'int', 'title?': 'str' }],
  'lookback?': {
    'month?': { name: 'str', years: [{ year: 'int', 'label?': 'str', years_ago: 'int', minutes: 'num', games: 'int', top: [pick] }] },
    'season?': { name: 'str', years: [{ year: 'int', 'label?': 'str', years_ago: 'int', minutes: 'num', games: 'int', top: [pick] }] },
  },
  'eras?': [{ id: 'str', name: 'str', 'from_day?': 'str', 'to_day?': 'str', minutes: 'num', 'games?': 'int', 'top?': 'str', 'covers?': ['str'], 'why?': 'str', 'suggested?': 'bool' }],
  'legends?': [{ kind: 'str', id: 'str', name: 'str', 'tagline?': 'str', minutes: 'num', 'games?': 'int', 'from?': 'int', 'to?': 'int', 'top?': 'str', 'covers?': ['str'], 'share?': 'num' }],
  'chapters?': [{ kind: 'str', 'game_id?': 'int', 'title?': 'str', 'cover?': 'str', from: 'str', to: 'str', months: 'int', minutes: 'num', 'share?': 'num', 'ordinal?': 'int', 'games?': [pick] }],
};

/** Every way `value` would fail to decode as `type`, as 'path: problem' lines (empty = it decodes). */
export function violations(value, type = SHOWCASE, at = '$') {
  const out = [];
  const bad = (m) => out.push(`${at}: ${m} (got ${JSON.stringify(value)?.slice(0, 80)})`);
  if (typeof type === 'string') {
    if (type === 'int') { if (!(typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= 2 ** 53)) bad('expected a whole number'); }
    else if (type === 'num') { if (!(typeof value === 'number' && Number.isFinite(value))) bad('expected a number'); }
    else if (type === 'str') { if (typeof value !== 'string') bad('expected a string'); }
    else if (type === 'bool') { if (typeof value !== 'boolean') bad('expected true/false'); }
    return out;
  }
  if (Array.isArray(type)) {
    if (!Array.isArray(value)) { bad('expected a list'); return out; }
    value.forEach((v, i) => out.push(...violations(v, type[0], `${at}[${i}]`)));
    return out;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) { bad('expected an object'); return out; }
  if (type['*']) {
    for (const [k, v] of Object.entries(value)) out.push(...violations(v, type['*'], `${at}.${k}`));
    return out;
  }
  for (const [rawKey, t] of Object.entries(type)) {
    const optional = rawKey.endsWith('?');
    const key = optional ? rawKey.slice(0, -1) : rawKey;
    const v = value[key];
    if (v === undefined || v === null) { if (!optional) out.push(`${at}.${key}: required, missing or null`); continue; }
    out.push(...violations(v, t, `${at}.${key}`));
  }
  return out;
}
