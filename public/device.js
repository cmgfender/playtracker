// What the app's pages call the device they run on. No imports: Settings names its sections while
// app.js is still loading. iPadOS may call itself a Mac, one with a touch screen.
const { userAgent, maxTouchPoints } = navigator;
export const DEVICE = /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 0) ? 'iPad' : 'iPhone';
