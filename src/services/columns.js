// A long list of small rows, kept for a while: each column in one block of numbers, each different
// text once. 76,000 rows of a big library's play are 16 MB as an object each, and 3 MB this way.
// Rows come back as objects of their own, made as they are read.

const KIND = { int: Int32Array, num: Float64Array, text: Uint32Array };

// (No destructuring and no small functions in here: on the iPhone JavaScript runs without a compiler, and
// the milestones or the legends of a big library read a million of these cells.)
export class Columns {
  #spec; #names; #texty; #place = {}; #blocks; #length = 0;
  #texts = []; #textAt = new Map();

  /** `spec`: { field: 'int' | 'num' | 'text' }, `rows`: anything to go through, each with those fields. */
  constructor(spec, rows = []) {
    this.#spec = spec;
    this.#names = Object.keys(spec);
    this.#texty = this.#names.map((f) => spec[f] === 'text');
    this.#names.forEach((f, i) => { this.#place[f] = i; });
    this.#blocks = this.#names.map((f) => new KIND[spec[f]](0));
    for (const row of rows) this.add(row);
    this.#blocks = this.#blocks.map((b) => b.slice(0, this.#length));
  }

  /** One more row, at the end. */
  add(row) {
    const n = this.#length;
    if (n === this.#blocks[0].length) this.#blocks = this.#blocks.map((b) => { const more = new b.constructor(Math.max(16, n * 2)); more.set(b); return more; });
    const names = this.#names; const texty = this.#texty; const blocks = this.#blocks;
    for (let i = 0; i < names.length; i++) {
      const v = row[names[i]];
      if (!texty[i]) {
        // SQLite ids may exceed 32 bits. Keep the compact representation until
        // this column needs more room, including when the first large id arrives late.
        if ((v > 2147483647 || v < -2147483648) && blocks[i] instanceof Int32Array) blocks[i] = Float64Array.from(blocks[i]);
        blocks[i][n] = v;
        continue;
      }
      let at = this.#textAt.get(v);
      if (at === undefined) at = this.#text(v);
      blocks[i][n] = at;
    }
    this.#length = n + 1;
  }

  #text(t) {
    let at = this.#textAt.get(t);
    if (at === undefined) { at = this.#texts.length; this.#textAt.set(t, at); this.#texts.push(t); }
    return at;
  }

  get length() { return this.#length; }

  /** Row `n`, as an object. */
  at(n) {
    const names = this.#names; const texty = this.#texty; const blocks = this.#blocks; const texts = this.#texts;
    const row = {};
    for (let i = 0; i < names.length; i++) row[names[i]] = texty[i] ? texts[blocks[i][n]] : blocks[i][n];
    return row;
  }

  /**
   * A reader of one field: row number -> its value. For a loop over many rows that wants a few of their
   * fields: at() makes an object of the whole row each time.
   */
  field(name) {
    const i = this.#place[name];
    const block = this.#blocks[i]; const texts = this.#texts;
    return this.#texty[i] ? (n) => texts[block[n]] : (n) => block[n];
  }

  /** One field of row `n`. */
  get(n, field) {
    const i = this.#place[field];
    const v = this.#blocks[i][n];
    return this.#texty[i] ? this.#texts[v] : v;
  }

  /**
   * Two lists of the same fields as one, `order` saying which row comes next: n for the first's row n,
   * ~n (that is, -1 - n) for the second's. Copied a column at a time: no row is made an object of.
   */
  static merged(a, b, order) {
    const out = new Columns(a.#spec);
    out.#length = order.length;
    out.#texts = [...a.#texts]; out.#textAt = new Map(a.#textAt);
    const textOf = Uint32Array.from(b.#texts, (t) => out.#text(t)); // (a text both have is kept once)
    out.#blocks = a.#blocks.map((from, i) => {
      const also = a.#texty[i] ? b.#blocks[i].map((v) => textOf[v]) : b.#blocks[i];
      // Only one side may have encountered a large id.
      const Type = also.BYTES_PER_ELEMENT > from.BYTES_PER_ELEMENT ? also.constructor : from.constructor;
      const block = new Type(order.length);
      for (let n = 0; n < order.length; n++) block[n] = order[n] < 0 ? also[~order[n]] : from[order[n]];
      return block;
    });
    return out;
  }

  * [Symbol.iterator]() { for (let n = 0; n < this.#length; n++) yield this.at(n); }
}
