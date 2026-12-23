// A long list of small rows, kept for a while: each column in one block of numbers, each different
// text once. 76,000 rows of a big library's play are 16 MB as an object each, and 3 MB this way.
// Rows come back as objects of their own, made as they are read.

const KIND = { int: Int32Array, num: Float64Array, text: Uint32Array };

export class Columns {
  #fields; #blocks; #length = 0;
  #texts = []; #textAt = new Map();

  /** `spec`: { field: 'int' | 'num' | 'text' }, `rows`: anything to go through, each with those fields. */
  constructor(spec, rows = []) {
    this.#fields = Object.entries(spec);
    this.#blocks = this.#fields.map(([, kind]) => new KIND[kind](0));
    for (const row of rows) this.add(row);
    this.#blocks = this.#blocks.map((b) => b.slice(0, this.#length));
  }

  /** One more row, at the end. */
  add(row) {
    const n = this.#length;
    if (n === this.#blocks[0].length) this.#blocks = this.#blocks.map((b) => { const more = new b.constructor(Math.max(16, n * 2)); more.set(b); return more; });
    for (let i = 0; i < this.#fields.length; i++) {
      const [field, kind] = this.#fields[i];
      this.#blocks[i][n] = kind === 'text' ? this.#text(row[field]) : row[field];
    }
    this.#length++;
  }

  #text(t) {
    let at = this.#textAt.get(t);
    if (at === undefined) { at = this.#texts.length; this.#textAt.set(t, at); this.#texts.push(t); }
    return at;
  }

  get length() { return this.#length; }

  /** Row `n`, as an object. */
  at(n) {
    const row = {};
    for (let i = 0; i < this.#fields.length; i++) {
      const [field, kind] = this.#fields[i];
      const v = this.#blocks[i][n];
      row[field] = kind === 'text' ? this.#texts[v] : v;
    }
    return row;
  }

  /**
   * A reader of one field: row number -> its value. For a loop over many rows that wants a few of their
   * fields: at() makes an object of the whole row each time.
   */
  field(name) {
    const i = this.#fields.findIndex(([f]) => f === name);
    const block = this.#blocks[i]; const texts = this.#texts;
    return this.#fields[i][1] === 'text' ? (n) => texts[block[n]] : (n) => block[n];
  }

  /** One field of row `n`. */
  get(n, field) {
    const i = this.#fields.findIndex(([f]) => f === field);
    const v = this.#blocks[i][n];
    return this.#fields[i][1] === 'text' ? this.#texts[v] : v;
  }

  /**
   * Two lists of the same fields as one, `order` saying which row comes next: n for the first's row n,
   * ~n (that is, -1 - n) for the second's. Copied a column at a time: no row is made an object of.
   */
  static merged(a, b, order) {
    const out = new Columns(Object.fromEntries(a.#fields));
    out.#length = order.length;
    out.#texts = [...a.#texts]; out.#textAt = new Map(a.#textAt);
    const textOf = Uint32Array.from(b.#texts, (t) => out.#text(t)); // (a text both have is kept once)
    out.#blocks = a.#blocks.map((from, i) => {
      const also = a.#fields[i][1] === 'text' ? b.#blocks[i].map((v) => textOf[v]) : b.#blocks[i];
      const block = new from.constructor(order.length);
      for (let n = 0; n < order.length; n++) block[n] = order[n] < 0 ? also[~order[n]] : from[order[n]];
      return block;
    });
    return out;
  }

  * [Symbol.iterator]() { for (let n = 0; n < this.#length; n++) yield this.at(n); }
}
