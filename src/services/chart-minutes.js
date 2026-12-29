// Round a calendar of fractional minutes without creating or losing play.
// Each row belongs to two totals: its date and its stack (platform + basis).
// Rounding the stacks independently puts every midnight tie on the first day.
//
// Represent only fractional minutes as a flow from years through months,
// days and rows to stacks and back through the overall total. Every junction
// balances. Moving the same amount around a loop keeps it balanced and
// finishes at least one fraction. Each edge stays between its floor and ceil.
export function roundChartMinutes(rows) {
  // (each junction holds its edges in the order they came. A big library has tens of thousands of each, and the
  // iPhone runs this without a compiler: no list is searched and no name looked up while the minutes are moved)
  const graph = new Map(); // name -> { edges, at: the first that may still move, on: the path it was last on, place: where in it }
  function junction(key) {
    let node = graph.get(key);
    if (!node) graph.set(key,node = { edges:[],at:0,on:0,place:0 });
    return node;
  }
  /** The first edge at a junction that can still move, other than the one it was reached by. */
  function onward(node,by) {
    const list = node.edges;
    let i = node.at;
    while (i < list.length && list[i].done) i++;
    node.at = i;
    if (i >= list.length) return undefined;
    if (list[i] !== by) return list[i];
    // (finished ones after it are closed up, so none is passed twice)
    while (i + 1 < list.length && list[i + 1].done) { list[i + 1] = by; i++; }
    node.at = i;
    return list[i + 1];
  }
  const calendar = new Map(), stacks = new Map();
  const epsilon = 1e-8; // Treat SQL sums like 40.99999999999999 as 41.
  const edges = [];
  function edge(from,to,n,row) {
    n -= Math.floor(n);
    if (n < epsilon || 1 - n < epsilon) {
      if (row) row.minutes += Math.round(n);
      return;
    }
    const e = { from:junction(from),to:junction(to),n,row,done:false };
    edges.push(e);
    e.from.edges.push(e); e.to.edges.push(e);
  }
  function add(map,key,n) { map.set(key,(map.get(key) || 0) + n); }
  let sum = 0;
  let last = null, kind = '', basis = '', stack = ''; // (the rows of a stack come one after the other)
  for (const row of rows) {
    row.minutes = Math.floor(row.m);
    if (row.m === row.minutes) continue;
    const n = row.m - row.minutes;
    if (!last || last.platform !== row.platform || last.basis !== row.basis || !last.estimated !== !row.estimated) {
      kind = row.estimated ? 'E' : 'T';
      basis = kind + row.basis;
      stack = basis + ':' + row.platform;
      last = row;
    }
    edge(row.day,stack,n,row);
    add(calendar,row.day,n);
    add(stacks,stack,n); add(stacks,basis,n); add(stacks,kind,n);
    sum += n;
  }
  if (!sum) return;
  for (const [key,n] of stacks) {
    const parent = key.includes(':') ? key.split(':')[0] : key.length > 1 ? key[0] : 'total';
    edge(key,parent,n);
  }

  // Bound every running subtotal within a month and within a year as
  // well. Otherwise thirty half-minute days could look like two weeks
  // of inactivity followed by two weeks of play.
  const years = new Map(), months = new Map();
  function subtotal(key,n,parents) {
    const parent = key.slice(0,-3);
    const prefix = parents.get(parent);
    if (prefix) edge('through ' + key,'through ' + prefix.last,prefix.n);
    edge('through ' + key,key,n);
    parents.set(parent,{last:key,n:(prefix?.n || 0) + n});
  }
  for (const key of [...calendar.keys()].sort()) subtotal(key,calendar.get(key),months);
  for (const [month,{last,n}] of months) {
    edge(month,'through ' + last,n);
    subtotal(month,n,years);
  }
  for (const [year,{last,n}] of years) {
    edge('start',year,n);
    edge(year,'through ' + last,n);
  }
  edge('total','start',sum);
  function finish(e) {
    if (e.row) e.row.minutes += Math.round(e.n);
    e.done = true;
  }
  // Start with the grand total so it rounds to the nearest minute.
  // Other totals stay between their floor and ceiling. Each completed
  // edge is passed over from then on and cannot move again.
  let round = 0;
  while (edges.length) {
    const first = edges.at(-1);
    if (first.done) { edges.pop(); continue; }
    let key = first.n >= 0.5 - epsilon ? first.from : first.to;
    const path = [];
    let e = first;
    round++;
    while (key.on !== round) {
      key.on = round; key.place = path.length;
      const forward = key === e.from;
      path.push({ e,forward });
      key = forward ? e.to : e.from;
      if (key.on === round) break;
      const other = onward(key,e);
      // The only possible dead end is an accumulated floating-point
      // remainder at an otherwise integral junction.
      if (!other) { finish(e); break; }
      e = other;
    }
    if (key.on !== round) continue;
    const start = key.place;
    let step = 1;
    for (let i = start; i < path.length; i++) {
      const { e,forward } = path[i];
      step = Math.min(step,forward ? 1 - e.n : e.n);
    }
    for (let i = start; i < path.length; i++) {
      const { e,forward } = path[i];
      e.n += forward ? step : -step;
      if (e.n < epsilon || 1 - e.n < epsilon) finish(e);
    }
  }
}

// One series in date order. A minute split across midnight may put half a
// minute on each day. Round the running total so every minute is counted once.
export function roundedDays(entries) {
  let sum = 0;
  return entries.map(([day, value]) => {
    const before = Math.round(sum);
    sum += value;
    return { day, minutes: Math.round(sum) - before };
  });
}
