// A button's menu, drawn by iOS where the app can (window.vestigoApp.menu); elsewhere the caller shows its own.

/**
 * Show `items` as iOS's menu from `btn`. An item: { id, title, sub, symbol (an SF Symbol), on (ticked;
 * undefined: not a tick), danger, group (items of one group sit together; `title` heads it) }.
 * `pick(id)` runs the choice; the new items it returns keep the menu open, ticks and all.
 * Resolves true once it has been shown and closed, false when iOS couldn't show it.
 */
export async function nativeMenu(btn, items, pick) {
  const app = window.vestigoApp;
  if (typeof app?.menu !== 'function') return false;
  const r = btn.getBoundingClientRect();
  btn.setAttribute('aria-expanded', 'true');
  try {
    const shown = await app.menu({ rect: { x: r.left, y: r.top, width: r.width, height: r.height }, items: clean(items) },
      async (id) => { const next = await pick(id); return Array.isArray(next) ? clean(next) : null; });
    return shown === true;
  } catch { return false; } finally { btn.setAttribute('aria-expanded', 'false'); }
}
// (only what the app reads, as plain values: what crosses to it must be cloneable)
const clean = (items) => items.map(({ id, title, sub = '', symbol = '', on, danger = false, group = '', stay = false }) => ({ id: String(id), title: String(title), sub, symbol, ...(on === undefined ? {} : { on: !!on }), danger, group, stay }));
