// Every page lives in its own module under pages/; this module gathers them for the router and re-exports
// the helpers app.js, insights.js and suggest.js import from here.
import { insights } from './insights.js';
import { dashboard } from './pages/dashboard.js';
import { librarianHome } from './pages/librarian-home.js';
import { rememberGames } from './pages/remember.js';
import { libraryReview } from './pages/librarian.js';
import { library } from './pages/library.js';
import { game } from './pages/game.js';
import { sessions } from './pages/sessions.js';
import { stats } from './pages/stats.js';
import { wrapped } from './pages/wrapped.js';
import { month } from './pages/month.js';
import { duplicates } from './pages/duplicates.js';
import { accounts } from './pages/accounts.js';
import { settings, SETTINGS_INDEX } from './pages/settings.js';
import { apidocs, system } from './pages/system.js';
import { historyPage } from './pages/history.js';
import { captures } from './pages/captures.js';
import { more } from './pages/more.js';
import { milestonesPage } from './pages/milestones.js';
import { secretsPage } from './pages/secret-trophies.js';
import { achievementsPage } from './pages/achievements.js';
import { franchises } from './pages/franchises.js';
import { legendsPage, legendPage } from './pages/legends.js';
import { paintTimer, refreshTimer, startTimerSheet } from './pages/timer.js';
import { you } from './pages/you.js';
import { fixesPage } from './pages/fixes.js';
import { tidyPage, checkPage, gameCheckupPage } from './pages/tidy.js';

export { hourLabel, seriesLabel, seriesName, kpi, hoursVal, emptyState, RARE, fmtRarity, rarityText, achIcon, logSessionModal, addPlaySheet } from './pages/shared.js';
export { addGameModal } from './pages/when.js';
export { changeToast } from './pages/fix.js';
export { layoutModal } from './pages/dashboard.js';
export const pages = { captures, dashboard, library, librarian: librarianHome, libraryReview, remember: rememberGames, game, sessions, stats, insights, wrapped, month, duplicates, accounts, settings, apidocs, more, system, history: historyPage, milestones: milestonesPage, secrets: secretsPage, achievements: achievementsPage, legends: legendsPage, legend: legendPage, developers: (view, stale) => legendPage(view, 'developers', 'all', stale), franchises, you, fixes: fixesPage,
  tidy: tidyPage, tidycheck: checkPage, tidygame: gameCheckupPage,
  // (before Legends a series had a page of its own: it is its legend now)
  franchise: (view, key, stale) => legendPage(view, 'series', key, stale) };
export { SETTINGS_INDEX, paintTimer, refreshTimer, startTimerSheet };
