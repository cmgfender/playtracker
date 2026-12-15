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
    for (const key of ['title','notes','status','rating','cover_url','hidden','favorite','merge_locked','dates','updated_at']) {
      if (key in data && key in game) next[key] = data[key];
    }
    return next;
  }
  return {
    matches(key) {
      const p = key.split('?')[0];
      return p === '/games' || p === route || (remove && p.startsWith(route + '/'));
    },
    // A null answer removes the saved response. Returning the original
    // object avoids rewriting pages that don't contain the affected game.
    update(key, value) {
      const [p, params] = key.split('?');
      if (p !== '/games') return remove || value?.id !== id ? null : patch(value);
      if (!Array.isArray(value?.items)) return value;
      const index = value.items.findIndex(g => g.id === id);
      if (index === -1) return value;
      // A saved search or a later page may have different membership now.
      const url = new URLSearchParams(params);
      if (url.get('q') || Number(url.get('offset'))) return null;
      const items = [...value.items];
      const next = remove ? null : patch(items[index]);
      const visibility = url.get('hidden');
      const visible = next && (visibility === 'only' ? next.hidden :
        visibility === 'all' || visibility === 'true' || !next.hidden);
      const favorites = ['true','1'].includes(url.get('favorite'));
      const status = url.get('status');
      if (!visible || (favorites && !next.favorite) || (status && !status.split(',').includes(next.status))) {
        items.splice(index, 1);
        return {...value, items, total:Math.max(0, (value.total ?? value.items.length) - 1)};
      }
      items[index] = next;
      return {...value, items};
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
