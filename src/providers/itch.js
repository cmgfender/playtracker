import { minutesValue } from '../util.js';
import { ProviderError, spacer } from './http.js';
import { newPerson, serverUser } from './serveruser.js';
import { text } from '../services/achievements.js';

// itch.io, through the API its own app uses (github.com/itchio/go-itchio). The app reports how long a
// game ran and the site keeps one total per game, but no list of them: each game is asked about by
// itself. So the ones played lately are asked every time, and the rest of a library takes turns.
const API = 'https://api.itch.io';
const GAP_MS = 200;       // (the app itself keeps to eight requests a second)
const PER_SYNC = 240;
const PER_SYNC_PHONE = 40;
const PER_TEST = 12;
const LATELY = 100;       // played games asked about in every sync (at most half of what it may ask)
const TURNS = 60;         // the others asked again in one sync, the longest unasked first
const TRIES = 3;          // syncs a game that gives no answer is waited for before it takes turns too
const IN_A_ROW = 5;       // games without an answer: the site is down, not the games
const MOST_PAGES = 200;
const MOST_COLLECTIONS = 20;
const MOST_COLLECTED = 1000;
const NOT_GAMES = new Set(['tool', 'assets', 'physical_game', 'soundtrack', 'comic', 'book']);

const cleanKey = (v) => String(v ?? '').trim().replace(/^Bearer\s+/i, '');
const time = (v) => {
  const m = typeof v === 'string' ? /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d(?:\.\d+)?)(Z|[+-]\d\d:?\d\d)?$/.exec(v.trim()) : null;
  const t = m ? Date.parse(`${m[1]}T${m[2]}${m[3] || 'Z'}`) : NaN;
  return t > Date.UTC(2013, 0, 1) ? t : null; // (itch.io opened in March 2013)
};
const picture = (v) => (typeof v === 'string' && v.length < 1000 && /^https:\/\//.test(v) ? v : null);
const numbered = (id) => Number.isSafeInteger(id) && id > 0;
// (an empty list is written {} by the site's own language)
const listOf = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' && !Object.keys(v).length ? [] : null);

export const itch = {
  id: 'itch',
  identity: ['itch_user', 'itch_read'],
  label: 'itch.io',
  group: 'store',
  fields: [
    { key: 'api_key', label: 'API key', type: 'password', required: true, help: 'Sign in at itch.io/user/settings/api-keys, press “Generate new API key” and copy it. Treat it like a password: it acts for your account. Vestigo only reads with it, and you can revoke it on that page.' },
  ],
  need: 'A free API key from your itch.io settings',
  minutes: 2,
  about: 'Games started from the itch app: how long you played each one, and when you last did.',
  notes: 'Time played through the itch app. Free games you never paid for or claimed are found when they are in one of your itch.io collections.',
  profile: {
    history: {
      update: 'periodic', // (the app reports once a minute while a game runs)
      lag_min: 1,
      last_played: 'end',
      single_title: true,
      complete_library: false, // (free games in no collection are not listed)
    },
  },
  capabilities: {
    lifetime: 'GET /profile/game-sessions/summaries/{game}: seconds_run',
    recent: null,
    last_played: 'last_run_at, the end of the last session',
    first_played: null,
    play_count: null,
    per_device: null,
    presence: null,
    history_anchors: null,
    achievements: null,
    rate_limit: 'not published; Vestigo asks at most five times a second',
    limitations: [
      'Only play started from the itch app. A game you downloaded from the website and ran yourself, or played in the browser, is not timed.',
      'itch.io lists games you bought or claimed. A free game is found only when it is in one of your collections (the first 20, and 1,000 games in them), and a bundle’s game may be missing until you claim it.',
      'One request a game: in a library of thousands, a game you play for the first time can take a day or two to appear. Its play still gets the right date.',
    ],
  },

  cleanConfig: (config) => (config.api_key == null ? config : { ...config, api_key: cleanKey(config.api_key) }),
  checkConfig: (config) => (/^[\w-]{16,200}$/.test(cleanKey(config.api_key)) ? null : { field: 'api_key', message: 'That is not an itch.io API key. It is a long run of letters and numbers.' }),

  async fetchLibrary(account, ctx) {
    const key = cleanKey(account.config.api_key);
    if (!key) throw new ProviderError('An itch.io API key is required', { auth: true, field: 'api_key' });
    const refused = (status) => new ProviderError('itch.io turned down the API key. Create a new one in your itch.io settings and paste it here.', { status, auth: true, field: 'api_key' });
    const gap = spacer(GAP_MS);
    const ask = async (path, how) => {
      await gap();
      let r;
      try {
        r = await ctx.http(`${API}${path}`, { headers: { Authorization: key, Accept: 'application/vnd.itch.v2', 'User-Agent': 'Vestigo' }, redirect: 'manual' }, { timeoutMs: 20_000, leftMs: ctx.leftMs, ...how });
      } catch (err) {
        if (err.status === 401 || /authentication required|invalid (api )?key/i.test(err.message)) throw refused(err.status);
        throw err;
      }
      // (it can also say no inside a normal answer)
      if (Array.isArray(r?.errors) && r.errors.length) {
        const said = text(r.errors.filter((e) => typeof e === 'string').join(', ').replaceAll(key, '…'), 200) ?? 'an error';
        if (/authentication|api key|invalid key/i.test(said)) throw refused(401);
        throw new ProviderError(`itch.io said: ${said}`, { status: 400 });
      }
      return r;
    };
    const unknown = () => new ProviderError('itch.io gave an answer Vestigo does not know. Your saved games are unchanged. Try syncing again later.');

    const me = (await ask('/profile'))?.user;
    if (!numbered(me?.id)) throw unknown();
    const now = Date.now();
    const state = { ...account.state };
    const { who, fresh } = serverUser(state.itch_user, me.id, null);
    if (fresh) newPerson(state, state.itch_user, who);
    Object.assign(state, { itch_user: who, persona: text(me.display_name, 80) ?? text(me.username, 80) });
    // What was read for this person: at (the last sync), asked (game -> when it last gave an answer), tried (when it last
    // gave none), failed (how often), and waiting: a game not read yet -> the sync its play counts from (null: the first import)
    const mine = state.itch_read?.[who] ?? {};
    const [asked, tried, failed, waiting] = ['asked', 'tried', 'failed', 'waiting'].map((k) => ({ ...mine[k] }));
    const before = mine.at ?? null;
    const ext = (id) => (state.epoch ? `${state.epoch}-${id}` : String(id));

    // what is in the library: bought or claimed, then what the person's collections hold
    const games = new Map();
    const add = (g) => { if (numbered(g?.id) && !NOT_GAMES.has(g.classification) && !games.has(g.id)) games.set(g.id, { title: text(g.title, 300), cover: picture(g.still_cover_url) ?? picture(g.cover_url) }); };
    const seen = new Set();
    for (let page = 1; page <= MOST_PAGES; page++) {
      const keys = listOf((await ask(`/profile/owned-keys?page=${page}&per_page=500`))?.owned_keys);
      if (!keys) throw unknown();
      const news = keys.filter((k) => numbered(k?.id) && !seen.has(k.id));
      for (const k of news) { seen.add(k.id); add(k.game); }
      if (!news.length) break;
    }
    let whole = true; // every collection was read to its end
    const listed = (v) => { const l = listOf(v); if (!l) throw unknown(); return l; };
    try {
      const every = listed((await ask('/profile/collections'))?.collections).filter((c) => numbered(c?.id));
      const collections = every.slice(0, account.id ? MOST_COLLECTIONS : 2);
      whole = every.length === collections.length;
      let left = MOST_COLLECTED;
      for (const c of collections) {
        const had = new Set();
        for (let page = 1; left > 0 && page <= MOST_PAGES; page++) {
          const list = listed((await ask(`/collections/${c.id}/collection-games?page=${page}`))?.collection_games).map((g) => g?.game).filter((g) => numbered(g?.id) && !had.has(g.id));
          for (const g of list) { had.add(g.id); if (!games.has(g.id)) left--; add(g); }
          if (!list.length || !account.id) break;
        }
      }
      if (left <= 0) whole = false;
    } catch (err) {
      if (err.status === 401 || err.outOfTime) throw err;
      whole = false;
      ctx.warn?.(`Your itch.io collections could not be read: ${err.message}`);
    }

    // (a game no longer listed keeps being read while its play is here)
    for (const id of new Set([...Object.keys(asked), ...Object.keys(waiting)])) {
      if (games.has(Number(id))) continue;
      const e = ctx.getEntry(ext(id));
      if (e) games.set(Number(id), { title: e.title, cover: e.cover_url ?? null });
      else if (whole) for (const k of [asked, tried, failed, waiting]) delete k[id];
    }
    const all = [...games].map(([id, g]) => ({ id, ...g, entry: ctx.getEntry(ext(id)), at: asked[id] ?? null }));
    const played = all.filter((g) => g.entry).sort((a, b) => (b.entry.last_played_at || 0) - (a.entry.last_played_at || 0));
    let budget = !account.id ? PER_TEST : ctx.onDevice?.() ? PER_SYNC_PHONE : PER_SYNC;
    const lately = new Set(played.filter((g) => !failed[g.id]).slice(0, Math.min(LATELY, budget / 2)));
    const turn = (g) => Math.max(g.at ?? 0, tried[g.id] ?? 0);
    const rest = all.filter((g) => !lately.has(g)).sort((a, b) => turn(a) - turn(b));
    const isNew = (g) => g.at == null && !(failed[g.id] >= TRIES);
    const first = rest.filter(isNew);
    const turns = rest.filter((g) => !isNew(g)).slice(0, TURNS);

    let trouble = null; let silent = 0; let down = false; let answered = 0; let blank = 0;
    const got = new Map();
    for (const g of [...lately, ...first, ...turns]) {
      if (budget-- <= 0 || ctx.stopped?.() || (ctx.leftMs?.() ?? Infinity) < 4000) break;
      try {
        const r = await ask(`/profile/game-sessions/summaries/${g.id}`, { retries: 1 });
        const s = r?.summary; const seconds = s?.seconds_run;
        // (nothing at all is a game never started; an entry here keeps what it has)
        const none = r && typeof r === 'object' && 'summary' in r && (s === null || (typeof s === 'object' && seconds == null));
        const minutes = none ? 0 : /^\d+(\.\d+)?$/.test(String(seconds)) ? minutesValue(Math.floor(Number(seconds) / 60)) : null;
        silent = 0;
        if (minutes === null || Number.isNaN(minutes)) { blank++; tried[g.id] = now; failed[g.id] = (failed[g.id] || 0) + 1; continue; }
        got.set(g.id, { minutes, last: time(s?.last_run_at), none }); answered++;
      } catch (err) {
        if (err.status === 401) throw err;
        if (err.outOfTime) break;
        tried[g.id] = now;
        const gone = err.status === 404 || err.status === 400; // (a game taken off the site, for one)
        if (gone) { blank++; silent = 0; failed[g.id] = TRIES; continue; }
        trouble = err; failed[g.id] = (failed[g.id] || 0) + 1;
        if (err.rateLimited || ++silent >= (err.status === 403 && !err.blocked ? 2 * IN_A_ROW : IN_A_ROW)) { down = true; break; }
      }
    }
    if (trouble && !answered) {
      // (which games gave none is kept, so that the next sync begins with others)
      ctx.keepState?.({ itch_user: who, itch_read: { [who]: { tried, failed } } });
      if (trouble.status === 403 && !trouble.blocked) throw new ProviderError('itch.io did not let this API key read your play time. Your saved games are unchanged.', { status: 403, auth: true, field: 'api_key' });
      throw trouble;
    }

    const items = [];
    for (const g of all) {
      const r = got.get(g.id);
      const since = g.id in waiting ? waiting[g.id] : g.at ?? before;
      if (r) { asked[g.id] = now; for (const k of [tried, failed, waiting]) delete k[g.id]; } else if (g.at == null) waiting[g.id] = since;
      const known = r && !(g.entry && r.none);
      if (!g.entry && !r?.minutes) continue; // (never played through the app, or not asked yet)
      items.push({
        extId: ext(g.id), title: g.title ?? g.entry?.title ?? 'Untitled game', coverUrl: g.cover, iconUrl: null, meta: {},
        lastPlayedAt: (known ? r.last : null) ?? g.entry?.last_played_at ?? null,
        ...(known ? { playtimeMin: r.minutes } : { playtimeMin: g.entry.playtime_min, incompletePlaytime: true }),
        // left over from the first import: history, not new play
        ...(!g.entry ? (since == null ? { backfill: true } : { windowFrom: since }) : {}),
      });
    }
    const deferred = first.filter((g) => !got.has(g.id) && isNew(g)).map((g) => String(g.id));
    Object.assign(state, {
      itch_read: { ...state.itch_read, [who]: { at: now, asked, tried, failed, waiting } },
      deferred_titles: deferred, deferred_by: deferred.length && !down ? 'device' : null,
    });
    const read = games.size - deferred.length;
    const warning = trouble ? `itch.io ${down ? 'stopped answering' : 'gave no answer for a few games'}, so not everything was read: ${trouble.message}`
      : deferred.length ? `${read} of ${games.size} games read. The rest follow in the next syncs.`
        : blank && !answered ? 'itch.io did not say how long you played any game. Your saved games are unchanged.'
          : !items.length && before == null ? 'itch.io has no play time for you yet. It only times games started from the itch app.' : null;
    return { items, state, warning, complete: !deferred.length && !trouble && whole, info: { titles: games.size, ...(deferred.length ? { deferred: deferred.length } : {}) } };
  },
};
