// Read completion clues locally. No API keys, usernames, files or achievement
// dates are sent to Vestigo. A modern award doesn't date an original play.
// Preserve scripts and their marks. Ignore Latin accents for title search,
// but never turn unrelated non-Latin titles into the same empty string.
export const memoryKey = s => s.replace(/[™®©℠]/gu,'').normalize('NFKC').toLowerCase()
  .replace(/\p{Script=Latin}/gu, c => c.normalize('NFD').replace(/\p{Mark}/gu,''))
  .replace(/[^\p{Letter}\p{Number}\p{Mark}]/gu,'');

export function retroClues(input, games, labels = null) {
  const results = Array.isArray(input) ? input : input?.Results;
  if (!Array.isArray(results) || results.length > 10000 ||
      (results.length && !results.some(row => typeof row?.ConsoleName === 'string' && typeof row.Title === 'string'))) {
    throw new Error('Choose a RetroAchievements User Completion Progress JSON file.');
  }
  const consoles = new Map(Object.entries(labels || {}).flatMap(([k,v])=>[[memoryKey(v),k],[memoryKey(k),k]]));
  Object.entries({ nintendo64:'n64', nintendogamecube:'gamecube', gamecube:'gamecube', n64:'n64', playstation:'ps1', playstationportable:'psp', megadrive:'genesis', segagenesis:'genesis', genesismegadrive:'genesis', mastersystem:'sms', 'supernintendoentertainmentsystem':'snes', nintendoentertainmentsystem:'nes', xbox:'xbox_og' }).forEach(([k,v]) => consoles.set(k,v));
  const names = new Map();
  for (const game of games) for (const name of [game.title, ...game.aliases]) {
    const normalized = memoryKey(name);
    if (!/[\p{Letter}\p{Number}]/u.test(normalized)) continue;
    const id = game.platform + ':' + normalized;
    // Shared aliases cannot identify a release. Keep the ambiguity even
    // if the same alias recurs in a later result.
    names.set(id, names.has(id) && names.get(id) !== game ? null : game);
  }
  const matches = new Map();
  for (const r of results) {
    if (typeof r?.Title !== 'string' || typeof r.ConsoleName !== 'string') continue;
    const consoleName = memoryKey(r.ConsoleName);
    const platform = consoles.get(consoleName);
    if (!platform) continue;
    const game = names.get(platform + ':' + memoryKey(r.Title));
    if (!game) continue;
    const title = labels ? platform + ':' + game.title : game.title;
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
