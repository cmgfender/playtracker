// Secret trophies for the Apple TV: how full the sky is, the newest finds, and a few riddles.
// The TV is seen by the whole room and has no buttons to answer with, so it gets the riddles of
// cards still face down but never their exact clues, and their names stay on the server.
import { RARITIES } from './secret-rarity.js';
import { secretTrophies } from './secret-trophies.js';
import { bigCover } from './showcase.js';

// Themes read from achievements, and cards about days in a row: gone when those are not to be shown.
const ACHIEVEMENT_THEMES = new Set(['Sagas', 'Unlocks', 'Crossovers']);
const STREAK_CARDS = new Set(['unbroken', 'moon', 'uWeek', 'uFortnight', 'vHoneymoon', 'vTwoLoves', 'vFortnight', 'vCenturion']);

const tally = (cards, field) => {
  const out = new Map();
  for (const { card, found } of cards) {
    const row = out.get(card[field]) || { name: card[field], found: 0, total: 0 };
    row.total++;
    if (found) row.found++;
    out.set(card[field], row);
  }
  return out;
};

/** `hide` holds the kinds of information turned off in Settings (show.js). */
export function secretShowcase(db, { now = Date.now(), hide = new Set() } = {}) {
  const deck = secretTrophies(db, now);
  const shown = card => !(hide.has('achievements') && ACHIEVEMENT_THEMES.has(card.theme)) && !(hide.has('streaks') && STREAK_CARDS.has(card.id));
  const found = deck.found.filter(shown), hints = deck.hints.filter(shown);
  const cards = [...found.map(card => ({ card, found: true })), ...hints.map(card => ({ card, found: false }))];
  const rarities = tally(cards, 'rarity');
  return {
    found: found.length, total: cards.length,
    // the fullest first: those are the ones with a shape to look at
    themes: [...tally(cards, 'theme').values()].sort((a, b) => b.found - a.found || a.name.localeCompare(b.name)),
    rarities: RARITIES.map(name => rarities.get(name)).filter(Boolean),
    recent: found.slice(0, 12).map(({ id, name, theme, rarity, day, note, games }) => ({
      id, name, theme, rarity, day, note, games: games.slice(0, 6).map(g => ({ game_id: g.id, title: g.title, cover_url: bigCover(g.cover_url) })),
    })),
    riddles: hints.slice(0, 6).map(({ theme, rarity, hint, close }) => ({ theme, rarity, hint, close: !!close })),
  };
}
