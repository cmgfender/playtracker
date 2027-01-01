// Reads tables out of a SQLite file held in memory, as another app wrote it. The file comes from an
// upload, so it is never opened by the database itself: nothing in it can run (a view, a trigger), no
// copy is left on disk, and it reads the same in the iPhone app. Only whole tables, in rowid order.
// The format: https://www.sqlite.org/fileformat2.html
import { HttpError } from '../util.js';

const damaged = () => new HttpError(400, 'This database file is damaged or cut short. Close the app it is from, copy the file again, then import it.');
const CONSTRAINT = /^(?:constraint|primary\s+key|unique|check|foreign\s+key)\b/i;

export const isSqlite = (buf) => buf.length >= 100 && buf.toString('latin1', 0, 16) === 'SQLite format 3\0';

/** The column names of a CREATE TABLE statement, and which one is the rowid by another name. */
function columnsOf(sql) {
  const s = String(sql).replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const names = []; let rowid = -1;
  let depth = 0; let quote = ''; let part = '';
  const take = () => {
    const p = part.trim(); part = '';
    if (!p) return;
    if (CONSTRAINT.test(p)) {
      const key = /^(?:constraint\s+\S+\s+)?primary\s+key\s*\(\s*["'`[]?([^"'`\],)]+)["'`\]]?\s*\)/i.exec(p);
      if (key) { const at = names.findIndex((n) => n.name === key[1].trim().toLowerCase()); if (at >= 0 && names[at].integer) rowid = at; }
      return;
    }
    const m = /^(?:"([^"]+)"|'([^']+)'|`([^`]+)`|\[([^\]]+)\]|([^\s(]+))\s*([\s\S]*)$/.exec(p);
    if (!m) return;
    const integer = /^integer\b/i.test(m[6]);
    names.push({ name: (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]).toLowerCase(), integer });
    if (integer && /\bprimary\s+key\b/i.test(m[6])) rowid = names.length - 1;
  };
  for (const ch of s.slice(s.indexOf('(') + 1)) {
    if (quote) { part += ch; if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'" || ch === '`' || ch === '[') { quote = ch === '[' ? ']' : ch; part += ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') { if (!depth) break; depth--; }
    if (ch === ',' && !depth) take(); else part += ch;
  }
  take();
  return { names: names.map((n) => n.name), rowid };
}

/** The newest whole version of each page in a write-ahead log ("-wal"), which holds what is not yet in the file itself. */
function newerPages(wal, size) {
  const pages = new Map();
  if (!wal || wal.length < 32 || (wal.readUInt32BE(0) & ~1) >>> 0 !== 0x377f0682 || wal.readUInt32BE(8) !== size) return pages;
  let waiting = [];
  for (let at = 32; at + 24 + size <= wal.length; at += 24 + size) {
    if (wal.compare(wal, 16, 24, at + 8, at + 16)) break; // (left from before the log began again)
    waiting.push([wal.readUInt32BE(at), wal.subarray(at + 24, at + 24 + size)]);
    if (!wal.readUInt32BE(at + 4)) continue; // not the end of a change yet
    for (const [n, page] of waiting) pages.set(n, page);
    waiting = [];
  }
  return pages;
}

/** An open file: `tables` (their names, in lower case) and `rows(table)`, each row as { column: value }. */
export function readSqlite(buf, wal = null) {
  if (!isSqlite(buf)) throw new HttpError(400, 'This is not a SQLite database.');
  const size = buf.readUInt16BE(16) === 1 ? 65536 : buf.readUInt16BE(16);
  const usable = size - buf[20];
  if (size < 512 || size & (size - 1) || usable < 480) throw damaged();
  const encoding = { 2: 'utf16le', 3: 'utf16be' }[buf.readUInt32BE(56)] || 'utf8';
  const newer = newerPages(wal, size);
  const whole = Math.floor(buf.length / size);
  const pageAt = (n) => {
    const page = newer.get(n) ?? (n >= 1 && n <= whole ? buf.subarray((n - 1) * size, n * size) : null);
    if (!page) throw damaged();
    return page;
  };
  const most = buf.length + (wal?.length || 0);
  const words = (b) => (encoding === 'utf16be' ? Buffer.from(b.subarray(0, b.length & ~1)).swap16().toString('utf16le') : b.toString(encoding));

  const varint = (b, at) => {
    let v = 0n;
    for (let i = 0; i < 9; i++) {
      const x = b[at + i];
      if (x === undefined) throw damaged();
      if (i === 8) return [Number(BigInt.asIntN(64, (v << 8n) | BigInt(x))), at + 9];
      v = (v << 7n) | BigInt(x & 0x7f);
      if (x < 0x80) return [Number(v), at + i + 1];
    }
    throw damaged();
  };

  /** Every cell of a table's tree as [rowid, record], each page visited once. */
  function* cells(root) {
    const seen = new Set();
    let room = most; // what all the rows together can hold: no more than the file, or it lists one row over and over
    const stack = [root];
    while (stack.length) {
      const n = stack.pop();
      if (seen.has(n)) throw damaged();
      seen.add(n);
      const page = pageAt(n);
      const head = n === 1 ? 100 : 0;
      const kind = page[head];
      const count = page.readUInt16BE(head + 3);
      const first = head + (kind === 5 ? 12 : 8);
      if ((kind !== 5 && kind !== 13) || first + count * 2 > size) throw damaged();
      if (kind === 5) {
        const below = [];
        for (let i = 0; i < count; i++) {
          const at = page.readUInt16BE(first + i * 2);
          if (at + 4 > size) throw damaged();
          below.push(page.readUInt32BE(at));
        }
        below.push(page.readUInt32BE(head + 8));
        stack.push(...below.reverse());
        continue;
      }
      for (let i = 0; i < count; i++) {
        let at = page.readUInt16BE(first + i * 2); let length; let rowid;
        [length, at] = varint(page, at); [rowid, at] = varint(page, at);
        if (length < 0 || (room -= length) < 0) throw damaged();
        const inside = usable - 35;
        let here = length;
        if (length > inside) {
          const least = Math.floor(((usable - 12) * 32) / 255) - 23;
          const k = least + ((length - least) % (usable - 4));
          here = k <= inside ? k : least;
        }
        if (at + here + (here < length ? 4 : 0) > size) throw damaged();
        if (here === length) { yield [rowid, page.subarray(at, at + length)]; continue; }
        // (a long record, such as one with a picture in it, goes on in a chain of pages)
        const chain = [page.subarray(at, at + here)];
        let next = page.readUInt32BE(at + here);
        for (let left = length - here; left > 0;) {
          const more = pageAt(next);
          const take = Math.min(left, usable - 4);
          chain.push(more.subarray(4, 4 + take)); left -= take;
          next = more.readUInt32BE(0);
        }
        yield [rowid, Buffer.concat(chain)];
      }
    }
  }

  function values(record, names = []) {
    const out = [];
    let [end, at] = varint(record, 0);
    let from = end;
    while (at < end) {
      let type; [type, at] = varint(record, at);
      const length = type >= 12 ? Math.floor((type - 12) / 2) : [0, 1, 2, 3, 4, 6, 8, 8, 0, 0][type] ?? 0;
      if (from + length > record.length) throw damaged();
      const b = record.subarray(from, from + length);
      from += length;
      // Galaxy user IDs can differ below Number's precision. Never join two people's data by rounding.
      if (type === 6 && names[out.length] === 'userid') {
        out.push(b.readBigInt64BE(0).toString());
        continue;
      }
      out.push(type === 0 ? null : type === 8 ? 0 : type === 9 ? 1 : type === 7 ? b.readDoubleBE(0)
        : type < 7 ? (length === 8 ? Number(b.readBigInt64BE(0)) : b.readIntBE(0, length)) : type % 2 ? words(b) : b);
    }
    return out;
  }

  const tables = new Map();
  for (const [, record] of cells(1)) {
    const [type, name, , root, sql] = values(record);
    if (type === 'table' && root > 0 && !/\bwithout\s+rowid\b/i.test(String(sql).slice(-60))) tables.set(String(name).toLowerCase(), { root, ...columnsOf(sql) });
  }
  return {
    tables: new Set(tables.keys()),
    has: (table, ...columns) => !!tables.has(table) && columns.every((c) => tables.get(table).names.includes(c)),
    * rows(table) {
      const t = tables.get(table);
      if (!t) return;
      for (const [rowid, record] of cells(t.root)) {
        const v = values(record, t.names);
        /** @type {Record<string, any>} */
        const row = { __proto__: null };
        t.names.forEach((name, i) => { row[name] = i === t.rowid && v[i] == null ? rowid : v[i] ?? null; });
        yield row;
      }
    },
  };
}
