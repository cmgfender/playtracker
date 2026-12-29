// Search in the iPhone app: the searches made before, what it can be narrowed to, and iOS's own search
// screen where the app has one. What is found, and what a result does, is app.js's (findEverything).

/** What a search looks through. */
export const SCOPES = [['all', 'All'], ['games', 'Games'], ['series', 'Series'], ['pages', 'Pages']];

// ---- recent searches, on this device only
export const RECENT_KEY = 'vestigo-searches';
const RECENT_MAX = 8;
export function recentSearches() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q.trim()).slice(0, RECENT_MAX) : [];
  } catch { return []; }
}
/** A search that found something: first in the list, and "zel" gives way to the "zelda" it became. */
export function keepSearch(text) {
  const q = String(text).trim().replace(/\s+/g, ' ').slice(0, 80);
  if (q.length < 2) return;
  const low = q.toLowerCase();
  const list = [q, ...recentSearches().filter((x, i) => x.toLowerCase() !== low && !(i === 0 && low.startsWith(x.toLowerCase())))];
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX))); } catch { /* storage disabled */ }
}
export function forgetSearches() {
  try { localStorage.removeItem(RECENT_KEY); } catch { /* storage disabled */ }
}

// ---- the page's icons as SF Symbols (NativeBars.swift draws the tabs with the same ones)
const SYMBOLS = {
  home: 'house', library: 'square.grid.2x2', trophy: 'trophy', stats: 'chart.bar', user: 'person.crop.circle', captures: 'photo.on.rectangle',
  accounts: 'person.2', settings: 'gearshape', system: 'waveform.path.ecg', code: 'chevron.left.forwardslash.chevron.right', plus: 'plus', clock: 'clock',
  compass: 'safari', sync: 'arrow.triangle.2.circlepath', sliders: 'slider.horizontal.3', theme: 'circle.lefthalf.filled', download: 'square.and.arrow.down',
  keyboard: 'keyboard', logout: 'rectangle.portrait.and.arrow.right', book: 'book', dupes: 'square.on.square', history: 'clock.arrow.circlepath',
  check: 'checkmark.circle', undo: 'arrow.uturn.backward', sessions: 'list.bullet', insights: 'lightbulb', trail: 'calendar', info: 'info.circle',
  grid: 'square.stack', mail: 'envelope', search: 'magnifyingglass',
};
export const symbolOf = (icon) => SYMBOLS[icon] || 'magnifyingglass';

/**
 * iOS's search screen (Search/SearchScreen.swift): it asks for results as the words change and hands back
 * the one tapped. `find(q, scope)` answers { groups }, `run(option, { q, play })` does what a result does;
 * `cover(game)` is a small picture's address, `look()` its colours and whether play can be added. Returns `open(text)`: true once iOS shows the screen.
 */
export function nativeSearch(app, { find, run, cover, look }) {
  let shown = new Map(); // the results on the screen, by the ids it was given
  let turn = 0;
  const answer = async ({ action, q = '', scope = 'all', id = '' } = {}) => {
    if (action === 'find') {
      const my = ++turn;
      const text = String(q).trim();
      const { groups } = await find(text, SCOPES.some(([k]) => k === scope) ? scope : 'all');
      if (my !== turn) return null; // (words typed since: theirs are on the way)
      shown = new Map();
      return { groups: groups.filter((g) => g.items.length).map((g) => ({ id: g.id, title: g.title, items: g.items.map((o, i) => {
        const key = `${my}.${g.id}.${i}`;
        shown.set(key, { o, q: text });
        const art = o.game ? cover(o.game) : '';
        return { id: key, title: String(o.label), sub: String(o.sub || ''), symbol: o.game ? '' : symbolOf(o.icon), game: !!o.game, goes: !!(o.game || o.href),
          ...(art ? { cover: art } : {}), ...(o.recent ? { again: o.recent } : {}) };
      }) })) };
    }
    if (action === 'forget') { forgetSearches(); return true; }
    const hit = shown.get(id);
    if (!hit || (action !== 'open' && action !== 'play')) return false;
    if (action === 'play' && !hit.o.game) return false;
    run(hit.o, { q: hit.q, play: action === 'play' });
    return true;
  };
  return async (text = '') => {
    try { return await app.search({ text, scopes: SCOPES.map(([id, title]) => ({ id, title })), ...look() }, answer) === true; } catch { return false; }
  };
}
