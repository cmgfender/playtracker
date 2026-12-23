// A long list of small rows, kept for a while: each column in one block of numbers, each different
// text once. 76,000 rows of a big library's play are 16 MB as an object each, and 3 MB this way.
// Rows come back as objects of their own, made as they are read.

const KIND = { int: Int32Array, num: Float64Array, text: Uint32Array };

// (No destructuring and no small functions in here: on the iPhone JavaScript runs without a compiler, and
// the milestones or the legends of a big library read a million of these cells.)
export class Columns {
  #names; #texty; #place = {}; #blocks; #length = 0;
  #texts = []; #textAt = new Map();

  /** `spec`: { field: 'int' | 'num' | 'text' }, `rows`: anything to go through, each with those fields. */
  constructor(spec, rows = []) {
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
      if (!texty[i]) { blocks[i][n] = v; continue; }
      let at = this.#textAt.get(v);
      if (at === undefined) { at = this.#texts.length; this.#textAt.set(v, at); this.#texts.push(v); }
      blocks[i][n] = at;
    }
    this.#length = n + 1;
  }

  get length() { return this.#length; }

  /** Row `n`, as an object. */
  at(n) {
    const names = this.#names; const texty = this.#texty; const blocks = this.#blocks; const texts = this.#texts;
    const row = {};
    for (let i = 0; i < names.length; i++) row[names[i]] = texty[i] ? texts[blocks[i][n]] : blocks[i][n];
    return row;
  }

  /** One field of row `n`. */
  get(n, field) {
    const i = this.#place[field];
    const v = this.#blocks[i][n];
    return this.#texty[i] ? this.#texts[v] : v;
  }

  * [Symbol.iterator]() { for (let n = 0; n < this.#length; n++) yield this.at(n); }
}
