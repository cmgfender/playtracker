// Read completion clues locally. No API keys, usernames, files or achievement
// dates are sent to Vestigo. A modern award doesn't date an original play.
const key = s => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');

export function retroClues(input, games, labels = null) {
  const results = Array.isArray(input) ? input : input?.Results;
  if (!Array.isArray(results) || results.length > 10000 ||
      (results.length && !results.some(row => typeof row?.ConsoleName === 'string' && typeof row.Title === 'string'))) {
    throw new Error('Choose a RetroAchievements User Completion Progress JSON file.');
  }
  const consoles = new Map(Object.entries(labels || {}).flatMap(([k,v])=>[[key(v),k],[key(k),k]]));
  Object.entries({ nintendo64:'n64', nintendogamecube:'gamecube', gamecube:'gamecube', n64:'n64', playstation:'ps1', playstationportable:'psp', megadrive:'genesis', segagenesis:'genesis', genesismegadrive:'genesis', mastersystem:'sms', 'supernintendoentertainmentsystem':'snes', nintendoentertainmentsystem:'nes', xbox:'xbox_og' }).forEach(([k,v]) => consoles.set(k,v));
  const names = new Map();
  for (const g of games) for (const name of [g.title, ...g.aliases]) names.set(g.platform + key(name), labels ? g.platform + ':' + g.title : g.title);
  const matches = new Map();
  for (const r of results) {
    if (typeof r?.Title !== 'string' || typeof r.ConsoleName !== 'string') continue;
    const consoleName = key(r.ConsoleName);
    const platform = consoles.get(consoleName);
    if (!platform) continue;
    const title = names.get(platform + key(r.Title));
    if (!title) continue;
    const beaten = ['beaten', 'beaten-softcore', 'beaten-hardcore', 'mastered', 'completed'].includes(r.HighestAwardKind);
    if (beaten) matches.set(title, 'Beaten on RetroAchievements');
    else if (r.NumAwarded > 0 && !matches.has(title)) matches.set(title, 'RetroAchievements progress');
  }
  return matches;
}

export function memoryRows(picks) {
  return Array.from(picks.values(), ({ game, status, year, hours, invalid }) => {
    const minutes = hours === '' ? null : Math.round(Number(hours) * 60);
    if (invalid || (minutes !== null && (!Number.isFinite(minutes) || minutes < 1 || minutes > 10000000))) {
      throw new Error('Check your hours for ' + game.title + ' or leave them blank.');
    }
    return { title: game.title, ...(game.igdb_id ? {igdb_id:game.igdb_id} : {}), platform: game.platform, status, year: year ? Number(year) : null, minutes };
  });
}
