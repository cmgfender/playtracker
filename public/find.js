// Keep navigation search separate from title search. An owned game still
// leads the results, and a new title can still be added by its full name.
const consoles = {
  n64:'n64', nintendo64:'n64', gamecube:'gamecube', nintendogamecube:'gamecube', gc:'gamecube',
  ps1:'ps1', psx:'ps1', playstation1:'ps1', ps2:'ps2', playstation2:'ps2',
  ps3:'ps3', playstation3:'ps3', ps4:'ps4', playstation4:'ps4', ps5:'ps5', playstation5:'ps5',
  xbox360:'x360', x360:'x360', originalxbox:'xbox_og', xboxone:'xone',
  nes:'nes', snes:'snes', supernintendo:'snes', wii:'wii', wiiu:'wiiu',
  gameboy:'gb', gameboycolor:'gbc', gameboyadvance:'gba', gba:'gba',
  nds:'nds', nintendods:'nds', '3ds':'3ds', nintendo3ds:'3ds', psp:'psp',
  psvita:'vita', dreamcast:'dreamcast', genesis:'genesis', megadrive:'genesis',
};

export function consoleQuery(query) {
  const name = query.toLowerCase().trim().replace(/[?!]+$/, '').trim()
    .replace(/^(?:i (?:had|owned|used to (?:have|own)) (?:an? )?|what (?:games )?did i play on (?:an? )?)/, '')
    .replace(/^my (.+) collection$/, '$1')
    .replace(/\bgame[\s-]+(boy|cube)\b/g,'game$1')
    .replace(/\b(?:my|old|remember|games?|played|for|on|the|from|i)\b/g,'').replace(/[\s-]/g,'');
  return Object.hasOwn(consoles, name) ? consoles[name] : null;
}

const terms = s => s.toLowerCase().replace(/['’]/g,'').replace(/[^\p{Letter}\p{Number}%]+/gu,' ').trim();
const filler = new Set(['i','the','my','a','an','how','do','can','to','is','where','are','of','on','for',
  'what','why','does','it','this','you','me','in','want','need','please','change','turn','set','get']);
function find(items, query) {
  const normalized = terms(query);
  const words = normalized.split(' ').filter(Boolean);
  if (!words.length) return [];
  const meaningful = words.filter(w => !filler.has(w));
  const named = [], related = [];
  for (const item of items) {
    const label = terms(item.label);
    const name = item.href ? terms(item.label + ' ' + (item.sub || '')) : label;
    if (label === normalized) named.unshift(item);
    else if (words.every(w => name.includes(w))) named.push(item);
    else if (meaningful.length && item.kw) {
      const description = name + ' ' + terms(item.kw);
      if (meaningful.every(w => description.includes(w))) related.push(item);
    }
  }
  return named.concat(related);
}

export function searchDestinations(query, pages, actions) {
  const pagesHit = find(pages,query);
  const system = consoleQuery(query);
  if (system) {
    const remember = pages.find(p => p.href === '/librarian/remember');
    if (remember) {
      const index = pagesHit.indexOf(remember);
      if (index !== -1) pagesHit.splice(index,1);
      pagesHit.unshift({...remember, href:remember.href + '?system=' + system});
    }
  }
  return {pagesHit:pagesHit.slice(0,6), actionsHit:find(actions,query)};
}
