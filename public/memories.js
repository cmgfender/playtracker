// Read completion clues locally. No API keys, usernames, files or achievement
// dates are sent to Vestigo. A modern award doesn't date an original play.
// Preserve scripts and their marks. Ignore Latin accents for title search,
// but never turn unrelated non-Latin titles into the same empty string.
export const memoryKey = s => s.replace(/[™®©℠]/gu,'').normalize('NFKC').toLowerCase()
  .replace(/\p{Script=Latin}/gu, c => c.normalize('NFD').replace(/\p{Mark}/gu,''))
  .replace(/[^\p{Letter}\p{Number}\p{Mark}]/gu,'');

// Both entry points accept partial names and the same regional aliases.
export const memoryMatch = (g,k) => !!k && [g.title,...g.aliases].some(s => memoryKey(s).includes(k));

// RetroAchievements files a leading article at the end ("Legend of Zelda, The - Ocarina of Time")
// and joins regional names with " | ". Read each name with the article back in front.
// Tagged sets (~Hack~, ~Homebrew~, [Subset - ...]) are other games and never match.
function retroTitles(title) {
  if (/^~|\[subset/i.test(title)) return [title];
  return [title, ...title.split(' | ')].map(t => t.replace(/^(.+?), (The|A|An)\b(?=\s*(?:[:\-–]|$))/i, '$2 $1'));
}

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
    // RetroAchievements names some consoles by two names ("SNES/Super Famicom", "NES/Famicom").
    const platform = [r.ConsoleName, ...r.ConsoleName.split('/')].map(memoryKey).map(c => consoles.get(c)).find(Boolean);
    if (!platform) continue;
    // A name shared by two games (null) withholds the badge, whichever spelling found it.
    const found = retroTitles(r.Title).map(t => names.get(platform + ':' + memoryKey(t))).filter(x => x !== undefined);
    const game = found.includes(null) ? null : found[0];
    if (!game) continue;
    const title = labels ? platform + ':' + game.title : game.title;
    const beaten = ['beaten', 'beaten-softcore', 'beaten-hardcore', 'mastered', 'completed'].includes(r.HighestAwardKind);
    if (beaten) matches.set(title, 'Beaten on RetroAchievements');
    else if (r.NumAwarded > 0 && !matches.has(title)) matches.set(title, 'RetroAchievements progress');
  }
  return matches;
}

// The year someone played and the year they finished can be different.
const milestone = {beaten:'beat it',completed:'got 100%',dropped:'stopped playing'};
export function yearQuestion(status,year) {
  return year && Object.hasOwn(milestone,status) ? 'I '+milestone[status]+' in '+Number(year) : '';
}
export function yearAnswer(status,year,confirmed) {
  return yearQuestion(status,year) ? {status_year:confirmed ? Number(year) : null} : {};
}
export function yearSummary(row) {
  if (row.status_year === undefined) return '';
  if (row.status_year !== null) return 'You '+milestone[row.status]+' in '+row.status_year+'.';
  return row.status==='dropped' ? 'Stop date unknown.' : 'Finish date unknown.';
}

export function memoryRows(picks) {
  return Array.from(picks.values(), ({ game, status, kept, year, confirmed, hours, invalid }, pickIndex) => {
    const minutes = hours === '' ? null : Math.round(Number(hours) * 60);
    if (invalid || (minutes !== null && (!Number.isFinite(minutes) || minutes < 1 || minutes > 10000000))) {
      throw Object.assign(new Error('Check your hours for ' + game.title + ' or leave them blank.'),{pickIndex});
    }
    return { title: game.title, ...('release_on' in game ? {release_on:game.release_on,also_on:game.also_on || []} : {}), ...(game.igdb_id ? {igdb_id:game.igdb_id} : {}), platform: game.platform, status, ...yearAnswer(status,year,confirmed), ...(kept && ['beaten','completed'].includes(status) ? {kept_playing:true} : {}), year: year ? Number(year) : null, minutes };
  });
}
