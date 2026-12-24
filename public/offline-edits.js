// Use only gameRow fields for a new list item. Edit receipts and details
// (including entries, dates and private change history) stay out of lists.
const listFields = ['id','title','cover_url','status','rating','notes','favorite','hidden','merge_locked',
  'played','is_played','minutes','recent_minutes','manual_system','platforms','entry_count','last_played_at','created_at','updated_at'];

function belongs(game, url) {
  if (!game) return false;
  const hidden = url.get('hidden');
  if (hidden === 'only' ? !game.hidden : !['true','all'].includes(hidden) && game.hidden) return false;
  if (['true','1'].includes(url.get('favorite')) && !game.favorite) return false;
  return !url.get('status') || url.get('status').split(',').includes(game.status);
}

// Match the server's explicit sorts when inserting or repositioning a row.
// Release dates and the user's default sort aren't part of a saved list.
function orderRows(items, sort) {
  const playtime = (a, b) => b.minutes - a.minutes || a.id - b.id;
  const fold = title => title.replace(/[A-Z]/g, c => c.toLowerCase());
  if (sort === 'playtime') items.sort(playtime);
  if (sort === 'added') items.sort((a,b) => b.created_at - a.created_at || a.id - b.id);
  if (sort === 'rating') items.sort((a,b) => (b.rating ?? -1) - (a.rating ?? -1) || playtime(a,b));
  if (sort === 'recent') items.sort((a,b) => b.last_played_at - a.last_played_at || playtime(a,b));
  if (sort === 'trending') items.sort((a,b) => b.recent_minutes - a.recent_minutes || playtime(a,b));
  if (sort === 'title') items.sort((a,b) => {
    const x = fold(a.title), y = fold(b.title);
    return x === y ? a.id - b.id : x < y ? -1 : 1;
  });
}

// Shared by the page (IndexedDB) and the classic service worker (CacheStorage).
// Only a live, confirmed result can change an offline game. The PATCH reply
// lacks the detail page's sessions and charts. Keep those from the GET.
function gameEdit(path, method, status, data) {
  const [route, query] = path.split('?');
  const match = /^\/games\/(\d+)$/.exec(route);
  if (!match || ['1','true'].includes(new URLSearchParams(query).get('dry_run'))) return null;
  const id = Number(match[1]);
  const ok = status >= 200 && status < 300;
  const remove = (method === 'DELETE' && ok && data?.ok === true)
    || (method === 'GET' && status === 404 && data?.error === 'Game not found');
  if (!remove && !(method === 'PATCH' && ok && data?.id === id && typeof data.title === 'string')) return null;
  function patch(game) {
    const next = {...game};
    for (const key of ['title','notes','status','rating','cover_url','hidden','favorite','merge_locked','played','is_played','dates','updated_at']) {
      if (key in data && key in game) next[key] = data[key];
    }
    if (Array.isArray(game.sessions) && game.title !== data.title) {
      next.sessions = game.sessions.map(row => row.game_id === id ? {...row,title:data.title} : row);
    }
    return next;
  }
  return {
    route,
    matches(key) {
      const p = key.split('?')[0];
      return p === '/games' || p === route || (remove && p.startsWith(route + '/'));
    },
    // A null answer removes the saved response. Returning the original
    // object avoids rewriting pages that don't contain the affected game.
    update(key, value, detail) {
      const [p, params] = key.split('?');
      if (p !== '/games') return remove || value?.id !== id ? null : patch(value);
      if (!Array.isArray(value?.items)) return value;
      const index = value.items.findIndex(g => g.id === id);
      const url = new URLSearchParams(params);
      if (url.get('q') || Number(url.get('offset'))) return index < 0 ? value : null;
      const total = value.total ?? value.items.length;
      let before = value.items[index];
      let next;
      if (index < 0) {
        // For an incomplete page we need the previous detail from this
        // session to know whether the totals already included the game.
        if ([...url.keys()].some(k => !['limit','offset','sort','hidden','favorite','status'].includes(k))) return value;
        const hasRow = g => g?.id === id && g.entry_count > 0 && Number.isFinite(g.minutes) && Array.isArray(g.platforms);
        if (total > value.items.length) {
          if (!hasRow(detail)) return value;
          if (belongs(detail,url)) before = detail;
        }
        if (!remove) {
          if (!hasRow(data)) return value;
          if (belongs(data,url)) next = Object.fromEntries(listFields.filter(k => k in data).map(k => [k,data[k]]));
        }
        if (!!before === !!next) return value;
      } else {
        next = remove ? null : patch(before);
        if (!belongs(next,url)) next = null;
      }
      const items = [...value.items];
      if (index < 0) {
        if (next) items.push(next);
      } else if (next) items[index] = next;
      else items.splice(index,1);
      const result = {...value,items};
      if (next && (!before || before.title !== next.title || before.rating !== next.rating)) orderRows(items,url.get('sort'));
      if (!before || !next) {
        result.total = Math.max(0, total + (next ? 1 : -1));
        // Counts cover all pages even when only the first one is saved.
        if ('total_minutes' in value) result.total_minutes = Math.max(0,value.total_minutes + (next?.minutes ?? 0) - (before?.minutes ?? 0));
        if ('max_minutes' in value) {
          if (next) result.max_minutes = Math.max(value.max_minutes,next.minutes);
          else if (before.minutes === value.max_minutes) result.max_minutes = items.reduce((n,g) => Math.max(n,g.minutes),0);
        }
        if (value.limit > 0 && items.length > value.limit) items.length = value.limit;
      }
      return result;
    },
  };
}

// A pending read must not replace a newer edit. Two edits may both
// succeed, including on different games. Only reject the older result
// when a later request for the same game has already been confirmed.
globalThis.vestigoGameRequests = function () {
  const latest = new Map();
  let issued = 0, listRevision = 0;
  return path => {
    const match = /^\/games(?:\/(\d+))?(?:\?|$)/.exec(path);
    if (!match) return null;
    const id = match[1];
    const snapshot = id ? latest.get(id) : listRevision;
    const order = ++issued;
    return {
      current: () => snapshot === (id ? latest.get(id) : listRevision),
      confirm(method, status, data) {
        if (!id || latest.get(id) > order) return null;
        const edit = gameEdit(path, method, status, data);
        if (!edit) return null;
        latest.set(id, order);
        listRevision++;
        return edit;
      },
    };
  };
};

// A reverse proxy answers for a server that is off or restarting, with a page of its own: 502, 503 or 504,
// Cloudflare's 52x and 530, or Traefik's plain 404 while the container is away. The server's own API errors
// are always JSON, so any of these without JSON means that nobody reached it, the same as a lost connection.
globalThis.vestigoServerAway = function (res) {
  const { status } = res;
  const proxy = status === 404 || (status >= 502 && status <= 504) || (status >= 520 && status <= 527) || status === 530;
  return proxy && !/json/i.test(res.headers.get('Content-Type') || '');
};

// A sign-in page in front of the server (Cloudflare Access, Authelia) whose own session ran out: it turns
// every request away, with a redirect to itself or a 401 that isn't the server's JSON.
globalThis.vestigoProxySignIn = function (res) {
  return res.type === 'opaqueredirect' || (res.status === 401 && !/json/i.test(res.headers.get('Content-Type') || ''));
};
