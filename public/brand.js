// The app's identity in the web UI: its name, words, mark and colours. Every page reads them from
// here, so a sister app built from this code (Specto, for films and TV) replaces only this file,
// brand.css, index.html's title lines and the icons. The server's own is src/brand.js.
//
// No imports: the share card, the iPhone app's engine and the tests load it as it is.

export const BRAND = Object.freeze({
  /** The name everywhere in the UI ("Vestigo", never "the app"). */
  name: 'Vestigo',
  /** The sidebar's line under the wordmark. */
  sub: 'Game tracker',
  /** Login and first run. */
  tagline: 'Every session leaves a trace.',
  /** The mark: a V walked in steps that meet at a dot; the oldest steps fade. Not an icon(): it has its own stroke. */
  mark: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='4.2' stroke-linecap='round' aria-hidden='true'><path d='M4.06 4.16 5.53 7.01' opacity='.55'/><path d='M7.96 11.72 9.43 14.56' opacity='.8'/><path d='M14.57 14.56 16.04 11.72M18.47 7.01 19.94 4.16'/><circle cx='12' cy='19.54' r='2.4' fill='currentColor' stroke='none'/></svg>",
  /** The default interface accent (white text on it: 4.62:1); brand.css paints it before any script. */
  accent: '#7656ff',
  /** Accent presets in Settings › Appearance, the default first. */
  accents: Object.freeze([['#7656ff', 'Violet (default)'], ['#22d3ee', 'Cyan'], ['#34d399', 'Mint'], ['#f472b6', 'Rose'], ['#fb923c', 'Ember'], ['#facc15', 'Gold'], ['#ef4444', 'Red'], ['#60a5fa', 'Sky']]),
});
