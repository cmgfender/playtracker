// Wikidata (wikidata.org, CC0), asked about the games IGDB's own search found no match for: it lists a
// game's names in every language and its id in each store, IGDB's among them. Off unless turned on
// (`igdb_wikidata`): a title goes to one more service with it.
import { httpJson, spacer } from '../providers/http.js';

const API = 'https://www.wikidata.org/w/api.php';
// Wikimedia asks every client to say what it is and where to read about it.
const HEADERS = { Accept: 'application/json', 'User-Agent': 'Vestigo (https://charleschuckcharlie.com/vestigo)' };
const IGDB_ID = 'P5794'; // (the slug in a game's IGDB address)
const STEAM_ID = 'P1733';

/** A name as it is compared: letters and digits of any script, no accents, case or signs. */
export const plainName = (s) => String(s || '').replace(/[™®©℠]/g, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** An item's values for a property, the preferred ones alone where there are any. */
function valuesOf(item, property) {
  const all = (item?.claims?.[property] || []).filter((c) => c?.rank !== 'deprecated' && typeof c?.mainsnak?.datavalue?.value === 'string');
  const best = all.filter((c) => c.rank === 'preferred');
  return [...new Set((best.length ? best : all).map((c) => c.mainsnak.datavalue.value.trim()))].filter((v) => /^[a-z0-9-]{1,200}$/i.test(v));
}
const namesOf = (item) => [...Object.values(item?.labels || {}), ...Object.values(item?.aliases || {}).flat()].map((x) => plainName(x?.value));

export class Wikidata {
  constructor({ api = API, spacing = 1000 } = {}) { this.api = api; this.gap = spacer(spacing); }

  async get(params) {
    await this.gap();
    const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params });
    const r = await httpJson(`${this.api}?${q}`, { headers: HEADERS }, { retries: 3, timeoutMs: 15_000, maxRetryWaitS: 30 });
    if (r?.error) throw new Error(`Wikidata: ${r.error.code || 'error'}`);
    return r;
  }

  /** The items a search finds, whole. */
  async find(search, limit) {
    const r = await this.get({ list: 'search', srsearch: search, srlimit: String(limit), srprop: '', srnamespace: '0' });
    const ids = (r?.query?.search || []).map((x) => x?.title).filter((t) => /^Q\d+$/.test(t));
    if (!ids.length) return [];
    const got = await this.get({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|claims' });
    return Object.values(got?.entities || {});
  }

  /** The IGDB slugs of the game with this Steam app id, [] when Wikidata has none. */
  async bySteam(appid) {
    if (!/^\d{1,12}$/.test(String(appid))) return [];
    const items = (await this.find(`haswbstatement:${STEAM_ID}=${appid} haswbstatement:${IGDB_ID}`, 3)).filter((i) => valuesOf(i, STEAM_ID).includes(String(appid)));
    return items.length === 1 ? valuesOf(items[0], IGDB_ID) : [];
  }

  /** The IGDB slugs of each game that has exactly this name in some language: one list a game. */
  async byName(title) {
    const name = plainName(title);
    if (name.length < 3) return [];
    const items = await this.find(`"${name}" haswbstatement:${IGDB_ID}`, 10);
    return items.filter((i) => namesOf(i).includes(name)).map((i) => valuesOf(i, IGDB_ID)).filter((l) => l.length);
  }
}
