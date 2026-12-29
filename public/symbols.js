// The iPhone app's icons are iOS's own (SF Symbols). The app draws them as pictures and hands them over
// (vestigoApp.symbols); the page keeps its layout and colours and uses each as a mask over its own icon.
// The pictures come from the phone and stay on it: none is part of this server. An app without
// `symbols`, a name iOS doesn't know, and every browser keep the page's icons (app.js, icon()).

/** Page icon -> SF Symbol. An icon that isn't here (the brand's trail) keeps the page's drawing. */
export const SYMBOLS = {
  home: 'house', library: 'square.grid.2x2', sessions: 'stopwatch', history: 'clock.arrow.circlepath', stats: 'chart.bar',
  more: 'ellipsis', captures: 'photo', accounts: 'person', system: 'waveform.path.ecg', settings: 'gearshape', dupes: 'square.on.square',
  sync: 'arrow.triangle.2.circlepath', plus: 'plus', search: 'magnifyingglass', x: 'xmark', star: 'star.fill', heart: 'heart', heartFill: 'heart.fill',
  arrowR: 'arrow.right', up: 'arrow.up', down: 'arrow.down', eye: 'eye', eyeoff: 'eye.slash', edit: 'pencil', trash: 'trash',
  merge: 'arrow.triangle.merge', split: 'arrow.triangle.branch', grid: 'square.grid.2x2', list: 'list.bullet', upload: 'square.and.arrow.up',
  share: 'square.and.arrow.up', download: 'square.and.arrow.down', key: 'key', code: 'chevron.left.forwardslash.chevron.right',
  external: 'arrow.up.right', flame: 'flame', check: 'checkmark', undo: 'arrow.uturn.backward', redo: 'arrow.uturn.forward', back: 'chevron.left',
  logout: 'rectangle.portrait.and.arrow.right', clock: 'clock', bolt: 'bolt', info: 'info.circle', chevR: 'chevron.right', chevD: 'chevron.down',
  offline: 'wifi.slash', insights: 'chart.line.uptrend.xyaxis', book: 'book.closed', user: 'person.crop.circle', trophy: 'trophy', lock: 'lock',
  keyboard: 'keyboard', filter: 'line.3.horizontal.decrease', theme: 'circle.lefthalf.filled', compass: 'safari', play: 'play', pause: 'pause',
  shuffle: 'shuffle', moon: 'moon', mail: 'envelope', bell: 'bell', sliders: 'slider.horizontal.3', ban: 'nosign',
};
const KEPT = 'vestigo.symbols';
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

/** The rules that put `pictures` ({ symbol: PNG data URL }) in place of the page's icons. */
export function symbolRules(pictures) {
  const rules = Object.entries(SYMBOLS).filter(([, s]) => PNG.test(pictures?.[s] || ''))
    .map(([name, s]) => `svg[data-ic="${name}"]{background:currentColor;-webkit-mask:url("${pictures[s]}") center/contain no-repeat;mask:url("${pictures[s]}") center/contain no-repeat}svg[data-ic="${name}"]>*{display:none}`);
  // (a mask is paint, not ink: on paper and in forced colours the drawn icon is the one that shows)
  return rules.length ? `@media screen and (forced-colors: none){${rules.join('')}}` : '';
}

/** Asks the app for its symbols; the last ones it gave are used until it has answered. */
export async function nativeSymbols(app) {
  const use = (pictures) => {
    const css = symbolRules(pictures);
    if (!css) return false;
    let el = document.getElementById('sf-symbols');
    if (!el) { el = document.createElement('style'); el.id = 'sf-symbols'; document.head.append(el); }
    if (el.textContent !== css) el.textContent = css;
    return true;
  };
  let kept = '';
  try { kept = localStorage.getItem(KEPT) || ''; if (kept) use(JSON.parse(kept)); } catch { /* none kept, or not readable */ }
  let pictures = null;
  try { pictures = await app.symbols([...new Set(Object.values(SYMBOLS))]); } catch { /* the page's icons stay */ }
  if (!use(pictures)) return;
  const text = JSON.stringify(pictures);
  if (text !== kept) try { localStorage.setItem(KEPT, text); } catch { /* no room: asked for again next time */ }
}
