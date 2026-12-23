// What the app's pages call the device they run on. No imports: Settings names its sections while
// app.js is still loading. iPadOS may call itself a Mac, one with a touch screen.
const { userAgent, maxTouchPoints } = navigator;
export const DEVICE = /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 0) ? 'iPad' : 'iPhone';

/** Where the tab bar stands instead of the sidebar: a narrow window, and any phone on its side (the
 *  wider ones are past 860px). The same words as app.css, which test/tab-bar-layout.test.js checks. */
export const PHONE_LAYOUT = '(max-width: 860px), (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)';
