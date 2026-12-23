/**
 * The app's words are English, so its dates and numbers are too. In a browser set to another language they
 * came out mixed, and some read wrong: "ธันวาคม 2569 in review" for December 2026, a Persian month that
 * begins on another day, "٩٦٠h 58m", and in German "2.118 hours" (2,118) beside "1.6×". What the reader
 * is used to stays: the month or the day first, and a 12 or 24 hour clock.
 * undefined for English that is written this way already: the browser's own is used as before.
 */
export const LOCALE = (() => {
  try {
    const own = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
    if (/^en\b/.test(own.locale) && own.calendar === 'gregory' && (1234.5).toLocaleString() === '1,234.5') return undefined;
    const { region } = new Intl.Locale(own.locale).maximize();
    return `en-${['US', 'PH'].includes(region) ? 'US' : 'GB'}-u-hc-${own.hourCycle || 'h23'}`;
  } catch { return 'en-US'; }
})();
// every page says its dates and numbers with these, most of them without naming a language
if (LOCALE) {
  for (const [type, names] of [[Number, ['toLocaleString']], [Date, ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']]]) {
    for (const name of names) {
      const inOwnWords = type.prototype[name];
      type.prototype[name] = function (locale = LOCALE, options) { return inOwnWords.call(this, locale, options); };
    }
  }
}

// What the app's pages call the device they run on. No imports: Settings names its sections while
// app.js is still loading. iPadOS may call itself a Mac, one with a touch screen.
const { userAgent, maxTouchPoints } = navigator;
export const DEVICE = /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 0) ? 'iPad' : 'iPhone';

/** Where the tab bar stands instead of the sidebar: a narrow window, and any phone on its side (the
 *  wider ones are past 860px). The same words as app.css, which test/tab-bar-layout.test.js checks. */
export const PHONE_LAYOUT = '(max-width: 860px), (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)';
