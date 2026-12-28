// Reading the tables a World of Warcraft add-on saves (WTF/…/SavedVariables/*.lua). They are Lua, but only
// ever `Name = value`: numbers, text, true, false, nil and tables of them. That much is read here and
// nothing is ever run, so a file with anything else in it (an add-on's own code) is refused.
import { HttpError } from '../util.js';

const DEEPEST = 100;
export const MOST_TABLES = 300_000;
export const MOST_VALUES = 2_000_000;
const LONG_COMMENT = /--\[(=*)\[/y;
const NAME = /[A-Za-z_]\w*/y;
const NUMBER = /-?(?:0x[\da-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?![\w.#])/iy;
// (a sum gone wrong is written as inf, nan or -1.#IND)
const NO_NUMBER = /-?(?:inf|nan(?:\([^)]*\))?|1\.#\w+)(?!\w)/iy;
const ESCAPES = { n: '\n', r: '\r', t: '\t', a: '\x07', b: '\b', f: '\f', v: '\v' };
const unescape = (s) => (s.includes('\\') ? s.replace(/\\(\d{1,3}|[\s\S])/g, (_, e) => (/^\d/.test(e) ? String.fromCharCode(Number(e) & 255) : ESCAPES[e] ?? e)) : s);

/** The variables of a saved file: a Map of name to value, a table being a Map too (its keys as text). `file` is what a message calls it, `room` what may still be read of all files together. */
export function readLua(source, file = 'This add-on file', room = { tables: MOST_TABLES, values: MOST_VALUES }) {
  const s = String(source).replace(/^\uFEFF/, '');
  let at = 0;
  const damaged = () => new HttpError(400, `${file} is damaged or cut short. Close World of Warcraft, then choose it again.`);
  const take = (re) => { re.lastIndex = at; const m = re.exec(s); if (m) at = re.lastIndex; return m; };
  /** The next character that says something: spaces and comments are passed over. */
  const next = () => {
    for (;;) {
      const c = s.charCodeAt(at);
      if (c === 32 || (c >= 9 && c <= 13)) { at++; continue; }
      if (c !== 45 || s.charCodeAt(at + 1) !== 45) return s[at];
      const long = take(LONG_COMMENT);
      const end = s.indexOf(long ? `]${long[1]}]` : '\n', at);
      if (end < 0 && long) throw damaged();
      at = end < 0 ? s.length : end + (long ? long[1].length + 2 : 1);
    }
  };
  const text = (quote) => {
    const start = at + 1;
    for (let from = start; ;) {
      const end = s.indexOf(quote, from);
      if (end < 0) throw damaged();
      let slashes = 0;
      while (s[end - 1 - slashes] === '\\' && end - 1 - slashes >= start) slashes++;
      from = end + 1;
      if (slashes % 2) continue; // (a quote in the text)
      at = from;
      return unescape(s.slice(start, end));
    }
  };
  const expect = (c) => { if (next() !== c) throw damaged(); at++; };
  const value = (deep) => {
    const c = next();
    if (c === '{') return table(deep + 1);
    if (c === '"' || c === "'") return text(c);
    const n = take(NUMBER);
    if (n) return n[0][0] === '-' ? -Number(n[0].slice(1)) : Number(n[0]);
    if (take(NO_NUMBER)) return null;
    const word = take(NAME)?.[0];
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'nil') return null;
    throw damaged();
  };
  const table = (deep) => {
    if (deep > DEEPEST) throw damaged();
    if (--room.tables < 0) throw new HttpError(413, `${file} is too large to import.`);
    const out = new Map(); let place = 1;
    at++;
    for (;;) {
      const c = next();
      if (c === '}') { at++; return out; }
      if (c === undefined) throw damaged();
      if (--room.values < 0) throw new HttpError(413, `${file} is too large to import.`);
      const start = at;
      let key;
      if (c === '[') { at++; key = value(deep); expect(']'); expect('='); } else {
        key = take(NAME)?.[0];
        if (key === undefined || next() !== '=') { at = start; key = place++; } else at++;
      }
      if (key === null || typeof key === 'object') throw damaged();
      out.set(String(key), value(deep));
      const after = next();
      if (after === ',' || after === ';') at++; else if (after !== '}') throw damaged();
    }
  };
  const all = new Map();
  while (next() !== undefined) {
    if (s[at] === ';') { at++; continue; }
    const name = take(NAME)?.[0];
    if (!name) throw damaged();
    expect('=');
    all.set(name, value(0));
  }
  return all;
}
