// "Say it in your words": the phrase reader (public/playtext.js) on the sentences people type,
// pinned one by one. Today is fixed; Banjo-Kazooie (IGDB: Nintendo 64 1998, Xbox 360, Xbox One)
// is the game unless a test says otherwise.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { dateReason, exactPlaytime, hoursADay, readPlayText, playBody, playWords, findGame, longerTitle } from '../public/playtext.js';
import { playedOnList } from '../src/services/playedon.js';

const BANJO = { today: '2026-12-08', release: Date.UTC(1998, 5, 29), releasedOn: ['Nintendo 64', 'Xbox 360', 'Xbox One'], platforms: playedOnList(), eras: [] };
const read = (text, ctx = {}) => readPlayText(text, { ...BANJO, ...ctx });
/** The plays as [console, from, to, hours] (hours rounded to 0.1). */
const plays = (r) => r.plays.map((p) => [p.on?.label ?? null, p.from, p.to, p.minutes == null ? null : Math.round(p.minutes / 6) / 10]);
const one = (text, ctx) => { const r = read(text, ctx); assert.equal(r.plays.length, 1, JSON.stringify(r)); return { r, p: r.plays[0], row: plays(r)[0] }; };
const asks = (r) => r.asks.map((a) => a.kind);

describe('the example: Banjo-Kazooie, "played at release during the summer for 100 hours"', () => {
  test('Nintendo 64, 29 Jun – 31 Aug 1998, 100 hours, the console a guess', () => {
    const { r, p, row } = one('played at release during the summer for 100 hours');
    assert.deepEqual(row, ['Nintendo 64', '1998-06-29', '1998-08-31', 100]);
    assert.equal(p.on.by, 'launch', 'the only console it was out on in 1998: a guess, not something you said');
    assert.equal(p.minutes_by, 'said');
    assert.deepEqual(r.asks, []);
    assert.deepEqual(r.unused, []);
    assert.deepEqual(r.marks.map((m) => m.kind).sort(), ['hours', 'when', 'when']);
    assert.deepEqual(playWords(p), { on: 'Nintendo 64', when: '29 Jun – 31 Aug 1998', hours: '100 hours', perDay: 1.6 });
  });
  test('as the request the sheet sends: local noon to evening, spread evenly, what you typed kept', () => {
    process.env.TZ = 'America/New_York';
    const { p } = one('played at release during the summer for 100 hours');
    const b = playBody(p, 'played at release during the summer for 100 hours');
    assert.equal(b.platform, 'n64');
    assert.equal(b.minutes, 6000);
    assert.equal(b.coarse, true);
    assert.equal(new Date(b.first_played_at).getDate(), 29);
    assert.equal(new Date(b.last_played_at).getMonth(), 7);
    assert.equal(b.said, 'played at release during the summer for 100 hours');
  });
});

describe('when, tied to the game', () => {
  const cases = [
    ['at release, about 40 hours', ['Nintendo 64', '1998-06-29', '1998-09-29', 40]],
    ['beat it at release', ['Nintendo 64', '1998-06-29', '1998-09-29', null]],
    ['the year it came out', ['Nintendo 64', '1998-06-29', '1998-12-31', null]],
    ['launch day, 12 hours', ['Nintendo 64', '1998-06-29', '1998-07-05', 12]],
    ['day one', ['Nintendo 64', '1998-06-29', '1998-07-05', null]],
    ['two years after it came out', ['Nintendo 64', '2000-01-01', '2000-12-31', null]],
    ['a year after release', ['Nintendo 64', '1999-01-01', '1999-12-31', null]],
    ['in the winter at release', ['Nintendo 64', '1998-12-01', '1999-02-28', null]],
    ['right when it came out, in the summer', ['Nintendo 64', '1998-06-29', '1998-08-31', null]],
  ];
  for (const [t, want] of cases) test(t, () => assert.deepEqual(one(t).row, want));
  test('a release Vestigo does not know: asked, not guessed', () => {
    const r = read('at release', { release: null });
    assert.ok(asks(r).includes('release'));
  });
});

describe('when, on the calendar', () => {
  const cases = [
    ['Christmas 1999, 15 hours', ['Nintendo 64', '1999-12-20', '2000-01-05', 15]],
    ['summer 1999', ['Nintendo 64', '1999-06-01', '1999-08-31', null]],
    ["summer of '99", ['Nintendo 64', '1999-06-01', '1999-08-31', null]],
    ['N64 summer 99', ['Nintendo 64', '1999-06-01', '1999-08-31', null]],
    ['late summer 1999', ['Nintendo 64', '1999-08-01', '1999-08-31', null]],
    ['winter 1999', ['Nintendo 64', '1999-12-01', '2000-02-29', null]],
    ['spring break 1999', ['Nintendo 64', '1999-03-08', '1999-03-22', null]],
    ['thanksgiving 1999', ['Nintendo 64', '1999-11-25', '1999-11-28', null]],
    ['March to June 2000', ['Nintendo 64', '2000-03-01', '2000-06-30', null]],
    ['from Nov 1999 to Feb 2000', ['Nintendo 64', '1999-11-01', '2000-02-29', null]],
    ['Nov - Feb 2000', ['Nintendo 64', '1999-11-01', '2000-02-29', null]],
    ['in March 2000', ['Nintendo 64', '2000-03-01', '2000-03-31', null]],
    ['June 29, 1998 to July 4, 1998', ['Nintendo 64', '1998-06-29', '1998-07-04', null]],
    ['in 1999', ['Nintendo 64', '1999-01-01', '1999-12-31', null]],
    ["back in '99", ['Nintendo 64', '1999-01-01', '1999-12-31', null]],
    ['in 99', ['Nintendo 64', '1999-01-01', '1999-12-31', null]],
    ['1999 to 2001', ['Nintendo 64', '1999-01-01', '2001-12-31', null]],
    ['between 1999 and 2000', ['Nintendo 64', '1999-01-01', '2000-12-31', null]],
    ['first played it in 1999, beat it in 2000', ['Nintendo 64', '1999-01-01', '2000-12-31', null]],
    ['late 90s', ['Nintendo 64', '1998-06-29', '1999-12-31', null]],
    ['the nineties', ['Nintendo 64', '1998-06-29', '1999-12-31', null]],
    ['hundreds of hours in the late 90s', ['Nintendo 64', '1998-06-29', '1999-12-31', 200]],
  ];
  for (const [t, want] of cases) test(t, () => assert.deepEqual(one(t).row, want));
  test('before it came out: never moved silently into the release, said', () => {
    const r = read('summer 1995 on N64');
    assert.deepEqual(plays(r), [['Nintendo 64', '1995-06-01', '1995-08-31', null]]);
    assert.ok(r.warn.some((w) => /before it came out/.test(w)));
  });
  test('a year that has not happened: said, never saved as play', () => {
    const r = read('in 2030 on N64');
    assert.ok(r.warn.some((w) => /hasn’t happened yet/.test(w)));
  });
  test('ending after today: ends today', () => {
    const r = read('this year on Switch', { release: Date.UTC(2017, 2, 3), releasedOn: ['Nintendo Switch'] });
    assert.deepEqual(plays(r), [['Switch', '2026-01-01', '2026-12-08', null]]);
  });
  test('relative: last year, three years ago, since', () => {
    assert.deepEqual(one('last year on PS4').row, ['PlayStation 4', '2025-01-01', '2025-12-31', null]);
    assert.deepEqual(one('three years ago on PS4').row, ['PlayStation 4', '2023-01-01', '2023-12-31', null]);
    assert.deepEqual(one('since 2019 on PS4').row, ['PlayStation 4', '2019-01-01', '2026-12-08', null]);
  });
  test('below the equator, summer is December to February', () => {
    assert.deepEqual(one('summer 1999', { south: true }).row, ['Nintendo 64', '1999-12-01', '2000-02-29', null]);
  });
});

describe('a season with no year', () => {
  test('nothing else said: asked which one, from the release year on', () => {
    const r = read('summer');
    assert.deepEqual(asks(r), ['year']);
    assert.equal(r.asks[0].options[0], 1998);
    assert.deepEqual(plays(read('summer', { answers: { year: 2003 } })), [['Nintendo 64', '2003-06-01', '2003-08-31', null]]);
  });
  test('inside a range with one of them: that one', () => {
    assert.deepEqual(one('the summer of 2001').row, ['Nintendo 64', '2001-06-01', '2001-08-31', null]);
  });
  test('inside a range with several, said once: asked which', () => {
    const r = read('summer between 1999 and 2001');
    assert.deepEqual(asks(r), ['year']);
    assert.deepEqual(r.asks[0].options, [1999, 2000, 2001]);
  });
  test('"every summer from 1999 to 2001, 150 hours": three plays, the hours split evenly', () => {
    const r = read('every summer from 1999 to 2001, 150 hours');
    assert.deepEqual(plays(r), [['Nintendo 64', '1999-06-01', '1999-08-31', 50], ['Nintendo 64', '2000-06-01', '2000-08-31', 50], ['Nintendo 64', '2001-06-01', '2001-08-31', 50]]);
    assert.equal(r.plays.reduce((a, p) => a + p.minutes, 0), 150 * 60, 'every minute lands somewhere');
  });
  test('uneven splits keep every minute: 100 hours over 3 Christmases', () => {
    const r = read('every christmas from 1998 to 2000, 100 hours');
    assert.equal(r.plays.length, 3);
    assert.equal(r.plays.reduce((a, p) => a + p.minutes, 0), 6000);
    assert.equal(r.plays[0].from, '1998-12-20', 'not the Christmas that ends 5 Jan 1998');
  });
});

describe('how long', () => {
  const hours = (t) => one(`${t} on N64 in 1999`).p.minutes;
  test('numbers and units', () => {
    assert.equal(hours('100 hours'), 6000);
    assert.equal(hours('100h'), 6000);
    assert.equal(hours('100 hrs'), 6000);
    assert.equal(hours('about 1,200 hours'), 72000);
    assert.equal(hours('12.5 hours'), 750);
    assert.equal(hours('90 minutes'), 90);
    assert.equal(hours('30-40 hours'), 2100);
    assert.equal(hours('forty hours'), 2400);
    assert.equal(hours('half an hour'), 30);
    assert.equal(hours('3 days of play'), 3 * 24 * 60);
  });
  test('a decimal comma (release audit WEB-6): "1,5 hours" is an hour and a half, "1,000 hours" a thousand', () => {
    assert.equal(hours('1,5 hours'), 90);
    assert.equal(hours('2,25 hours'), 135);
    assert.equal(hours('12,5h'), 750);
    assert.equal(hours('1,000 hours'), 60000);
    assert.equal(hours('about 1,200 hours'), 72000);
    assert.equal(read('yesterday 1,5 hours', { nowDefault: true, release: null, releasedOn: [] }).plays[0].minutes, 90);
  });
  test('vague amounts: a number, marked as a guess', () => {
    for (const [t, h] of [['a few hours', 3], ['a couple of hours', 2], ['several hours', 5], ['dozens of hours', 30], ['hundreds of hours', 200]]) {
      const { p } = one(`${t} on N64 in 1999`);
      assert.equal(p.minutes, h * 60, t);
      assert.equal(p.minutes_by, 'vague', t);
    }
  });
  test('one of a thing: "1 hour a day", "1 day", "1 achievement"', () => {
    assert.ok(one('an hour a day in march 2001').p.why.includes('1 hour a day over 31 days'), JSON.stringify(one('an hour a day in march 2001').p.why));
    assert.equal(hoursADay(1), '1 hour a day');
    assert.equal(hoursADay(0.5), '0.5 hours a day');
    assert.equal(dateReason('1 achievement/trophy unlock times'), 'Dated by 1 achievement');
    assert.equal(dateReason('12 achievement/trophy unlock times'), 'Dated by 12 achievements');
  });

  test('a rate over the stretch: "2 hours a day all summer 1999"', () => {
    assert.deepEqual(one('2 hours a day all summer 1999').row, ['Nintendo 64', '1999-06-01', '1999-08-31', 184]);
    assert.deepEqual(one('10 hours a week in March 2000').row, ['Nintendo 64', '2000-03-01', '2000-03-31', 44.3]);
  });
  test('"for 4 days": play time or calendar time is asked', () => {
    const r = read('summer 1999 for 4 days');
    assert.deepEqual(asks(r), ['days']);
    assert.equal(read('summer 1999 for 4 days', { answers: { days: 'play' } }).plays[0].minutes, 96 * 60);
    assert.deepEqual(plays(read('summer 1999 for 4 days', { answers: { days: 'span' } })), [['Nintendo 64', '1999-06-01', '1999-06-04', null]]);
  });
  test('more than fits: said, and you can still save it', () => {
    const r = read('300 hours on launch day');
    assert.equal(r.plays[0].minutes, 18000);
    assert.ok(r.warn.some((w) => /43 hours a day, more than a day has/.test(w)), JSON.stringify(r.warn));
    assert.match(read('110 hours on launch day').warn.join(), /about 16 hours a day\. Check/);
  });
  test('a minus, or "remove": this only adds, so nothing is added the other way round', () => {
    for (const t of ['-5 hours on N64 in 1999', '−5 hours in 1999', 'remove 2 hours in 1999', 'minus an hour in 1999']) assert.ok(asks(read(t)).includes('minus'), t);
    for (const t of ['5 hours in 1999', '- 5 hours in 1999', '1998-1999 for 5 hours', '3-4 hours in 1999']) assert.ok(!asks(read(t)).includes('minus'), t);
  });
  test('no hours: played, no hours', () => assert.equal(one('in 1999 on N64').p.minutes, null));
});

describe('where', () => {
  const on = (t, ctx) => one(t, ctx).p.on;
  test('names and nicknames', () => {
    for (const [t, label] of [['on N64', 'Nintendo 64'], ['on my PS2', 'PlayStation 2'], ['on the Xbox 360 version', 'Xbox 360'], ['on x360', 'Xbox 360'], ['on GameCube', 'GameCube'], ['on my old Game Boy Color', 'Game Boy Color'], ['on PC', 'PC'], ['on Switch', 'Switch'], ['on the original Xbox', 'Xbox (original)'], ['on Sega Genesis', 'Genesis / Mega Drive'], ['N64', 'Nintendo 64'], ['PS2', 'PlayStation 2']]) {
      const o = on(`${t} in 2004`);
      assert.equal(o.label, label, t);
      assert.equal(o.by, 'said', t);
    }
  });
  test('a console Vestigo does not know, with capitals: kept as you wrote it', () => {
    assert.deepEqual(on("on my Atari Lynx in '93").label, 'Atari Lynx');
    assert.equal(on('played on Nintendo Switch Online in 2022').label, 'Nintendo Switch Online');
  });
  test('common words are never a console without "on"', () => {
    const r = read('switch to summer 1999');
    assert.notEqual(r.plays[0]?.on?.by, 'said');
  });
  test('not said: the only console it was out on then, else your copy, else asked', () => {
    assert.equal(on('in 1999').by, 'launch');
    assert.equal(on('in 1999', { releasedOn: ['Nintendo 64'] }).by, 'only');
    const r = read('in 2010');
    assert.deepEqual(asks(r), ['on'], 'N64 and Xbox 360 both existed in 2010');
    assert.deepEqual(r.asks[0].options, ['Nintendo 64', 'Xbox 360']);
    assert.equal(on('in 2010', { copyOn: 'Xbox 360' }).by, 'copy');
    assert.equal(on('in 2010', { answers: { on: 'N64' } }).label, 'Nintendo 64');
  });
  test("someone else's console, or again: another play", () => {
    assert.equal(one("on my brother's N64 in 1999").p.separate, true);
    assert.equal(one("at a friend's house in 1999 on N64").p.separate, true, 'not in any account of yours');
    assert.equal(one('played it again in 2001 on N64').p.separate, true);
    assert.equal(one('in 1999 on N64').p.separate, false);
  });
});

describe('how it went', () => {
  const st = (t) => one(`${t} on N64 in 1999`).p.status;
  test('beaten, completed, dropped', () => {
    assert.equal(st('beat it'), 'beaten');
    assert.equal(st('finished it'), 'beaten');
    assert.equal(st('100%'), 'completed');
    assert.equal(st('100% completed it'), 'completed');
    assert.equal(st('got all the achievements'), 'completed');
    assert.equal(st('gave up'), 'dropped');
    assert.equal(st("never finished it"), 'dropped');
    assert.equal(st("didn't beat it"), 'dropped');
  });
});

describe('your own eras', () => {
  const COLLEGE = [{ name: 'College', from: '2004-09-01', to: '2008-05-31' }];
  test('"in college" with a College era: its dates', () => {
    assert.deepEqual(one('in college on Xbox 360', { eras: COLLEGE }).row, ['Xbox 360', '2004-09-01', '2008-05-31', null]);
  });
  test('"in uni" finds an era named University', () => {
    assert.equal(one('in uni on Xbox 360', { eras: [{ name: 'University', from: '2004-09-01', to: '2008-05-31' }] }).p.from, '2004-09-01');
  });
  test('an era by its own name ("the Denver years")', () => {
    assert.deepEqual(one('during the Denver years on PS4', { eras: [{ name: 'Denver years', from: '2014-01-01', to: '2016-12-31' }] }).row, ['PlayStation 4', '2014-01-01', '2016-12-31', null]);
  });
  test('no such era yet: asked once, then read with your answer', () => {
    const r = read('in college on N64');
    assert.deepEqual(r.asks, [{ kind: 'era', name: 'College' }]);
    assert.equal(r.plays[0].from, null);
    const a = read('in college on N64', { answers: { eras: { College: { from: '2001-09-01', to: '2005-05-31' } } } });
    assert.deepEqual(plays(a), [['Nintendo 64', '2001-09-01', '2005-05-31', null]]);
  });
  test('"every summer in college": the summers inside it', () => {
    const r = read('every summer in college on Xbox 360, 90 hours', { eras: COLLEGE });
    assert.deepEqual(plays(r), [['Xbox 360', '2005-06-01', '2005-08-31', 30], ['Xbox 360', '2006-06-01', '2006-08-31', 30], ['Xbox 360', '2007-06-01', '2007-08-31', 30]]);
  });
  test('"summers in college" with no College era: only the era is asked', () => {
    assert.deepEqual(asks(read('summers in college on N64')), ['era']);
  });
  test('an era still going ends today', () => {
    assert.equal(one('in grad school on PS5', { eras: [{ name: 'Grad school', from: '2025-09-01', to: null }], release: Date.UTC(2020, 10, 12), releasedOn: ['PlayStation 5'] }).p.to, '2026-12-08');
  });
});

describe('times tied to your own play ("a little after beating it")', () => {
  const BEAT = { anchors: { beat: '1998-08-31', first: '1998-07-04' } };
  test('"a little after beating it": a week to three months after the day you beat it', () => {
    const { p, row } = one('a little after beating it, 20 hours on N64', BEAT);
    assert.deepEqual(row, ['Nintendo 64', '1998-09-07', '1998-11-29', 20]);
    assert.equal(p.status, null, '"beating it" is the time here, not how this play went');
    assert.match(p.why[0], /A little after you beat it \(31 Aug 1998/);
  });
  test('the amounts', () => {
    const w = (t) => one(`${t} on N64`, BEAT).row.slice(1, 3);
    assert.deepEqual(w('right after I beat it'), ['1998-08-31', '1998-09-30']);
    assert.deepEqual(w('a while after finishing it'), ['1998-11-29', '1999-08-31']);
    assert.deepEqual(w('3 weeks after I finished it'), ['1998-09-21', '1998-09-27']);
    assert.deepEqual(w('two months after the first time'), ['1998-08-18', '1998-09-17']);
    assert.deepEqual(w('right before I beat it'), ['1998-08-01', '1998-08-30']);
    assert.deepEqual(w('shortly after release'), ['1998-07-06', '1998-09-27']);
  });
  test('"two years after it came out" stays that calendar year', () => {
    assert.deepEqual(one('two years after it came out').row, ['Nintendo 64', '2000-01-01', '2000-12-31', null]);
  });
  test('when you beat it is not known: asked, then read with your month', () => {
    const r = read('a little after beating it on N64');
    assert.deepEqual(r.asks, [{ kind: 'anchor', anchor: 'beat', words: 'When did you beat it?' }]);
    assert.deepEqual(one('a little after beating it on N64', { answers: { anchors: { beat: '1998-09' } } }).row.slice(1, 3), ['1998-10-07', '1998-12-29']);
  });
  test('beaten earlier in the same sentence: that is when', () => {
    const r = read('beat it at release, then again a little after beating it for 10 hours');
    assert.deepEqual(plays(r), [['Nintendo 64', '1998-06-29', '1998-09-29', null], ['Nintendo 64', '1998-10-06', '1998-12-28', 10]]);
    assert.equal(r.plays[0].status, 'beaten');
    assert.deepEqual(r.asks, []);
  });
});

describe('several plays in one sentence', () => {
  test('"summer 1998 and again in 2008 on Xbox 360 for 20 hours"', () => {
    const r = read('summer 1998 and again in 2008 on Xbox 360 for 20 hours');
    assert.deepEqual(plays(r), [['Nintendo 64', '1998-06-29', '1998-08-31', null], ['Xbox 360', '2008-01-01', '2008-12-31', 20]]);
    assert.equal(r.plays[1].separate, true, '"again" is another play');
  });
  test('"back then" is not two plays', () => {
    assert.equal(read('back then on N64 in 1999').plays.length, 1);
  });
  test('"on N64 in 1999, then in 2001": the console carries on', () => {
    const r = read('on N64 in 1999, then in 2001');
    assert.deepEqual(plays(r), [['Nintendo 64', '1999-01-01', '1999-12-31', null], ['Nintendo 64', '2001-01-01', '2001-12-31', null]]);
  });
});

describe('what it did not use', () => {
  test('left-over words are shown, filler is not', () => {
    assert.deepEqual(read('launch day, 12 hours, with my cousin').unused, ['with my cousin']);
    assert.deepEqual(read('I played it for about 100 hours in 1999').unused, []);
  });
  test('nothing understood: no plays, no questions', () => {
    const r = read('played the hell out of it');
    assert.deepEqual([r.plays, r.asks], [[], []]);
  });
  test('empty and odd input never throws', () => {
    for (const t of ['', '   ', '!!!', 'on', 'in', 'for hours', '1999-13-45', '99999 hours', "'", 'summer summer summer', 'x'.repeat(2000), 'on on on N64 N64', '0 hours in 1999 on N64']) {
      assert.doesNotThrow(() => read(t), t);
    }
  });
  test('the highlights are inside the text and never overlap', () => {
    for (const t of ['played at release during the summer for 100 hours', 'every summer from 1999 to 2001, 150 hours', "on my brother's N64 in 1999, beat it", 'summer 1998 and again in 2008 on Xbox 360 for 20 hours']) {
      const r = read(t);
      let at = 0;
      for (const m of r.marks) { assert.ok(m.start >= at && m.end > m.start && m.end <= t.length, `${t}: ${JSON.stringify(r.marks)}`); at = m.end; }
    }
  });
});

describe('random sentences from the pieces it knows', () => {
  test('never throws; dates in order and never after today; hours never lost; highlights never overlap', () => {
    const P = ['a little after beating it', 'right before I beat it', 'at release', 'in the summer', 'summer 1999', 'every summer', 'Christmas 2001', 'in college', 'in 2003', 'late 90s', 'March to June 2000', '100 hours', 'a few hours', '2 hours a day', 'for 4 days', 'on N64', "on my brother's PS2", 'on Xbox 360', 'beat it', 'gave up', 'and again in 2008', 'then', 'the year it came out', 'two years after it came out', 'last year', 'from 1999 to 2001', 'with my cousin', '', 'in 99', 'since 2019', 'launch day'];
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 3000; i++) {
      const t = Array.from({ length: 1 + rnd(5) }, () => P[rnd(P.length)]).join(rnd(2) ? ' ' : ', ');
      const ctx = { anchors: rnd(2) ? { beat: '2000-05-01' } : {}, eras: rnd(2) ? [{ name: 'College', from: '2004-09-01', to: '2008-05-31' }] : [], answers: rnd(3) ? {} : { year: 2003, on: 'N64', days: 'play', eras: { College: { from: '2001-09-01', to: '2005-05-31' } } }, south: !rnd(5) };
      let r;
      assert.doesNotThrow(() => { r = read(t, ctx); }, t);
      let at = 0;
      for (const m of r.marks) { assert.ok(m.start >= at && m.end > m.start && m.end <= t.length, `${t}: marks ${JSON.stringify(r.marks)}`); at = m.end; }
      for (const p of r.plays) {
        if (p.from) assert.ok(p.from <= p.to && p.to <= '2026-12-08', `${t}: ${p.from} – ${p.to}`);
        assert.ok(p.minutes == null || (Number.isInteger(p.minutes) && p.minutes >= 0), `${t}: minutes ${p.minutes}`);
      }
      const said = /100 hours/.test(t) && !/a few hours|2 hours a day|for 4 days/.test(t) && (t.match(/100 hours/g) || []).length === 1 && !/then|and again/.test(t);
      if (said && r.plays.length) assert.equal(r.plays.reduce((a, p) => a + (p.minutes || 0), 0), 6000, `${t}: the 100 hours, split or not, all land`);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Add play (every +): hours on one day are a session; the sentence may name the game
// ---------------------------------------------------------------------------------------------
describe('Add play: a day with hours is a session (8 Dec 2026, a Tuesday)', () => {
  const NOW = { nowDefault: true, release: null, releasedOn: [] };
  const sess = (text, ctx = NOW) => { const { p } = one(text, ctx); return [p.from, p.minutes, !!p.session, p.end_at ?? null]; };
  test('hours alone are today’s, ending now', () => {
    assert.deepEqual(sess('2 hours'), ['2026-12-08', 120, true, 'now']);
    assert.deepEqual(sess('tonight 2h'), ['2026-12-08', 120, true, 'now']);
  });
  test('recent days: last night, this morning, yesterday, N days ago, a weekday', () => {
    assert.deepEqual(sess('an hour last night'), ['2026-12-07', 60, true, '23:00']);
    assert.deepEqual(sess('played 3 hours this morning'), ['2026-12-08', 180, true, '11:00']);
    assert.deepEqual(sess('yesterday 90 minutes'), ['2026-12-07', 90, true, null]);
    assert.deepEqual(sess('3 days ago, 2 hours'), ['2026-12-05', 120, true, null]);
    assert.deepEqual(sess('on Saturday for 4 hours'), ['2026-12-05', 240, true, null]);
    assert.deepEqual(sess('last saturday evening 3 hours'), ['2026-12-05', 180, true, '22:00']);
    assert.deepEqual(sess('on Tuesday, 1 hour'), ['2026-12-01', 60, true, null], 'a weekday is the last one before today');
  });
  test('a session keeps how it went, and needs no console', () => {
    const { r, p } = one('yesterday 90 minutes, beat it', NOW);
    assert.equal(p.status, 'beaten');
    assert.equal(p.on, null);
    assert.deepEqual(r.asks, [], 'no "where did you play it?" for a session');
  });
  test('play over a stretch of time stays a playthrough', () => {
    const { p } = one('summer 2021, 40 hours on PS5', NOW);
    assert.equal(p.session, undefined);
    assert.deepEqual([p.from, p.to], ['2021-06-01', '2021-08-31']);
  });
  test('more than 24 hours on a day is not a session', () => {
    const { p } = one('yesterday, 30 hours', NOW);
    assert.equal(p.session, undefined);
  });
  test('without nowDefault (a game’s own "Add a time you played it") hours alone are not today', () => {
    const r = read('2 hours');
    assert.ok(!r.plays.some((p) => p.session));
    assert.ok(!r.plays.some((p) => p.from === '2026-12-08'));
  });
  test('sessions: false (that sheet) reads a day with hours as a one-day play', () => {
    const { p } = one('yesterday 2 hours on N64', { sessions: false });
    assert.equal(p.session, undefined);
    assert.deepEqual([p.from, p.to, p.minutes, p.on.label], ['2026-12-07', '2026-12-07', 120, 'Nintendo 64']);
  });
  test('one hour reads as “1 hour”', () => {
    assert.equal(playWords(one('an hour last night', NOW).p).hours, '1 hour');
  });
});

describe('Add play: the game a sentence names', () => {
  const games = [{ id: 1, title: 'Banjo-Kazooie' }, { id: 2, title: 'The Legend of Zelda: Ocarina of Time' }, { id: 3, title: 'Control' }, { id: 4, title: 'Hades' }, { id: 5, title: 'Halo 3' }, { id: 6, title: 'Halo' }, { id: 7, title: 'Inside' }, { id: 8, title: 'Hades II' }];
  const hit = (t) => { const g = findGame(t, games); return g && [g.id, t.slice(g.start, g.end)]; };
  test('by its name, any case or punctuation, where you typed it', () => {
    assert.deepEqual(hit('Banjo-Kazooie at release, 100 hours'), [1, 'Banjo-Kazooie']);
    assert.deepEqual(hit('played banjo kazooie in 1998'), [1, 'banjo kazooie']);
    assert.deepEqual(hit('2 hours of Hades last night'), [4, 'Hades']);
  });
  test('the longest name wins', () => {
    assert.deepEqual(hit('halo 3 in college'), [5, 'halo 3']);
    assert.deepEqual(hit('3 hours of Hades II today'), [8, 'Hades II']);
  });
  test('by its subtitle', () => {
    assert.deepEqual(hit('ocarina of time summer 1999'), [2, 'ocarina of time']);
  });
  test('a one-word name that is also a word counts only written as a name', () => {
    assert.deepEqual(hit('Control in 2019'), [3, 'Control']);
    assert.equal(hit('I lost control in 2019'), null);
    assert.equal(hit('played inside'), null);
    assert.deepEqual(hit('Inside last night'), [7, 'Inside']);
  });
  test('nothing named, or no games: none', () => {
    assert.equal(hit('2 hours last night'), null);
    assert.equal(findGame('Hades', []), null);
    assert.equal(findGame('', games), null);
  });
});

// ---------------------------------------------------------------------------------------------
// The console you name wins: ports, remasters and remakes, nicknames, consoles you have no copy on
// ---------------------------------------------------------------------------------------------
describe('a console you name wins, whatever version Vestigo matched', () => {
  const P = playedOnList();
  /** Games as Vestigo can hold them: IGDB's entry (often a later version) and the copies your accounts track. */
  const G = {
    // matched to the Xbox 360 remaster (the Xbox achievements copy): IGDB says 2008, Xbox 360 only
    banjoXbla: { release: Date.UTC(2008, 11, 3), releasedOn: ['Xbox 360'], copyOn: 'Xbox 360', copies: ['x360'] },
    // matched to the original: 1998, N64 first, then Xbox 360 and Xbox One; an Xbox copy
    banjo: { release: Date.UTC(1998, 5, 29), releasedOn: ['Nintendo 64', 'Xbox 360', 'Xbox One'], copyOn: 'Xbox 360', copies: ['x360'] },
    // the 2019 remake, played on Steam; the original was a PS1 game in 1998
    re2: { release: Date.UTC(2019, 0, 25), releasedOn: ['PC (Microsoft Windows)', 'PlayStation 4', 'Xbox One', 'PlayStation 5', 'Xbox Series X|S'], copyOn: 'Steam', copies: ['steam'] },
    // out in 2011 on PC and the 360/PS3 generation; ported to the Switch in 2017
    skyrim: { release: Date.UTC(2011, 10, 11), releasedOn: ['PC (Microsoft Windows)', 'Xbox 360', 'PlayStation 3', 'Nintendo Switch', 'PlayStation 4', 'Xbox One'], copyOn: 'Steam', copies: ['steam'] },
    // 1998 on N64; the 3DS remake (2011) shares the IGDB entry here
    ocarina: { release: Date.UTC(1998, 10, 21), releasedOn: ['Nintendo 64', 'Nintendo 3DS'], copyOn: null, copies: [] },
    // 2020 on PC first, Xbox later; a Steam copy
    hades: { release: Date.UTC(2020, 8, 17), releasedOn: ['PC (Microsoft Windows)', 'Nintendo Switch', 'PlayStation 4', 'PlayStation 5', 'Xbox One', 'Xbox Series X|S'], copyOn: 'Steam', copies: ['steam'] },
  };
  const R = (g, text, answers = {}) => readPlayText(text, { today: '2026-12-09', platforms: P, eras: [], nowDefault: true, ...G[g], answers });
  const row = (r) => r.plays.map((p) => [p.on?.label ?? null, p.on?.by ?? null, p.from, p.to, p.minutes == null ? null : p.minutes / 60, !!p.session]);

  test('Banjo-Kazooie matched to the 2008 Xbox remaster: "on N64" stays N64, never Xbox', () => {
    for (const t of ['on n64 summer 1998, 100 hours', 'N64 summer 1998 100 hours', 'summer 1998 on the nintendo 64, 100 hours', 'played it on my N64 in the summer of 1998 for 100 hours']) {
      const r = R('banjoXbla', t);
      assert.deepEqual(row(r), [['Nintendo 64', 'said', '1998-06-01', '1998-08-31', 100, false]], t);
      assert.deepEqual(r.warn, [], `${t}: not "before it came out": that date is the remaster's`);
    }
  });
  test('…"at release on N64": the 2008 date is another version\'s, so it asks the N64 year (1996–2002), then uses it', () => {
    const r = R('banjoXbla', 'at release on n64, 100 hours');
    assert.deepEqual(r.asks, [{ kind: 'release_year', on: 'Nintendo 64', options: [1996, 1997, 1998, 1999, 2000, 2001, 2002] }]);
    assert.equal(r.plays[0].on.label, 'Nintendo 64');
    assert.deepEqual(row(R('banjoXbla', 'at release on n64, 100 hours', { release_year: 1998 })), [['Nintendo 64', 'said', '1998-01-01', '1998-12-31', 100, false]]);
    assert.deepEqual(row(R('banjoXbla', 'at release during the summer on n64, 100 hours', { release_year: 1998 })), [['Nintendo 64', 'said', '1998-06-01', '1998-08-31', 100, false]]);
    assert.deepEqual(row(R('banjoXbla', 'on n64 at release in 1998, 100 hours')), [['Nintendo 64', 'said', '1998-01-01', '1998-12-31', 100, false]], 'a year you said answers it');
    assert.deepEqual(R('banjoXbla', 'n64 at release during the summer 100 hours').asks.map((a) => a.kind), ['release_year'], 'one question, not "which summer?" too');
  });
  test('…with no console said, a 1998 play is not guessed onto your Xbox 360 copy (the 360 came out in 2005)', () => {
    const r = R('banjoXbla', 'summer 1998, 100 hours');
    assert.equal(r.plays[0].on, null);
    assert.equal(r.asks[0].kind, 'on');
    assert.ok(r.asks[0].options.includes('Nintendo 64') && r.asks[0].options.includes('PlayStation'), JSON.stringify(r.asks[0].options));
    assert.ok(!r.asks[0].options.includes('Xbox 360'));
    assert.deepEqual(r.warn, []);
    assert.deepEqual(row(R('banjoXbla', 'summer 1998, 100 hours', { on: 'Nintendo 64' })), [['Nintendo 64', 'answer', '1998-06-01', '1998-08-31', 100, false]]);
  });
  test('…and play of the remaster itself still reads as it did: your copy\'s Xbox 360, after 2008', () => {
    assert.deepEqual(row(R('banjoXbla', 'at release during the summer, 30 hours')), [['Xbox 360', 'copy', '2009-06-01', '2009-08-31', 30, false]]);
  });
  test('Banjo-Kazooie matched to the original: "at release on N64" is June 1998, "on Xbox 360 at release" is not 1998', () => {
    assert.deepEqual(row(R('banjo', 'at release on n64, 100 hours')), [['Nintendo 64', 'said', '1998-06-29', '1998-09-29', 100, false]]);
    const x = R('banjo', 'on xbox 360 at release, 20 hours');
    assert.deepEqual(x.asks.map((a) => a.kind), ['release_year'], 'the 360 launched in 2005: its release of the game is not 1998');
    assert.deepEqual(x.asks[0].options.slice(0, 3), [2005, 2006, 2007]);
  });
  test('Resident Evil 2 matched to the 2019 remake: the 1998 PS1 original reads as PS1, 1998, no warning', () => {
    for (const t of ['on PS1 in 1998, 40 hours', 'PSX 1998 40 hours', 'on the original PlayStation in 1998 for 40 hours', 'on my playstation 1 in 1998, 40 hours']) {
      const r = R('re2', t);
      assert.deepEqual(row(r), [['PlayStation', 'said', '1998-01-01', '1998-12-31', 40, false]], t);
      assert.deepEqual(r.warn, [], t);
    }
    assert.deepEqual(R('re2', 'at release on ps1, 40 hours').asks[0], { kind: 'release_year', on: 'PlayStation', options: [1995, 1996, 1997, 1998, 1999, 2000, 2001, 2002, 2003, 2004, 2005, 2006] });
  });
  test('Skyrim (2011) ported to Switch (2017): "at release on Switch" asks; a Switch year before 2017 is flagged; PS3 at release is 2011', () => {
    assert.equal(R('skyrim', 'at release on switch, 50 hours').asks[0].kind, 'release_year');
    assert.deepEqual(R('skyrim', 'on switch in 2016, 20 hours').warn, ['That is before Switch came out in 2017.']);
    assert.deepEqual(row(R('skyrim', 'on switch in 2018, 20 hours')), [['Switch', 'said', '2018-01-01', '2018-12-31', 20, false]]);
    assert.deepEqual(row(R('skyrim', 'on ps3 at release, 100 hours')), [['PlayStation 3', 'said', '2011-11-11', '2012-02-11', 100, false]]);
  });
  test('Ocarina of Time: the 3DS remake is not 1998 ("at release on 3DS" asks), the N64 one is', () => {
    assert.equal(R('ocarina', 'at release on 3ds, 30 hours').asks[0].kind, 'release_year');
    assert.deepEqual(row(R('ocarina', 'at release on n64, 30 hours')).map((x) => x.slice(0, 4)), [['Nintendo 64', 'said', '1998-11-21', '1999-02-21']]);
  });
  test('a day of play on a console you have no copy on is a play on that console; on your copy\'s family it is a session', () => {
    assert.deepEqual(row(R('banjoXbla', 'on N64 2 hours yesterday')), [['Nintendo 64', 'said', '2026-12-08', '2026-12-08', 2, false]]);
    assert.deepEqual(row(R('banjoXbla', '2 hours yesterday')), [[null, null, '2026-12-08', '2026-12-08', 2, true]]);
    assert.deepEqual(row(R('banjoXbla', 'on xbox one 2 hours yesterday')), [['Xbox One', 'said', '2026-12-08', '2026-12-08', 2, true]], 'an Xbox account tracks any Xbox');
    assert.deepEqual(row(R('hades', 'on switch 2 hours last night')), [['Switch', 'said', '2026-12-08', '2026-12-08', 2, false]]);
    assert.deepEqual(row(R('hades', 'on steam deck 2 hours last night')), [['Steam', 'said', '2026-12-08', '2026-12-08', 2, true]]);
  });
  test('"on Xbox" is any Xbox (not the 2001 one), so a 2020 game on Xbox is not "another version"', () => {
    const r = R('hades', 'on xbox in 2021, 30 hours');
    assert.equal(r.plays[0].on.label, 'Xbox');
    assert.deepEqual(r.asks, []);
    assert.deepEqual(r.warn, []);
    assert.equal(R('hades', 'on the original xbox in 2003, 5 hours').plays[0].on.label, 'Xbox (original)');
  });
  test('100 hours with no day is not "today": no dates rather than 100 hours in one day', () => {
    assert.deepEqual(row(R('banjo', 'N64 100 hours')), [['Nintendo 64', 'said', null, null, 100, false]]);
  });
  test('console nicknames and short forms', () => {
    const NICK = {
      'Nintendo 64': ['n64', 'N64', 'nintendo 64', 'the 64'], PlayStation: ['PS1', 'PSX', 'PS one', 'PSone', 'playstation 1'], 'PlayStation 2': ['PS2', 'playstation 2'],
      'PlayStation 4': ['PS4'], 'PlayStation 5': ['ps5'], 'PS Vita': ['Vita', 'PS Vita'], GameCube: ['GameCube', 'GCN', 'NGC', 'GC'], 'Wii U': ['Wii U'],
      SNES: ['SNES', 'Super Nintendo', 'Super NES', 'Super Famicom', 'SFC'], NES: ['NES', 'Famicom'], 'Genesis / Mega Drive': ['Genesis', 'Mega Drive', 'Sega Genesis'],
      'Game Boy Advance': ['GBA', 'Game Boy Advance'], 'Game Boy Color': ['GBC', 'Game Boy Color'], 'Nintendo DS': ['DS'], 'Nintendo 3DS': ['3DS'],
      'Xbox 360': ['Xbox 360', '360', 'X360'], 'Xbox One': ['Xbox One', 'XB1', 'XBO'], 'Xbox Series X|S': ['Series X', 'Series S', 'Xbox Series X', 'XSX'],
      'Xbox (original)': ['OG Xbox', 'original Xbox'], Xbox: ['Xbox', 'Game Pass'], Switch: ['Switch'], 'Switch 2': ['Switch 2'], Steam: ['Steam', 'Steam Deck'], PC: ['PC'],
    };
    for (const [label, names] of Object.entries(NICK)) {
      for (const n of names) {
        const r = readPlayText(`on ${n} in 2005, 10 hours`, { today: '2026-12-09', platforms: P, eras: [] });
        assert.equal(r.plays[0]?.on?.label, label, `"on ${n}"`);
        assert.deepEqual(r.unused, [], `"on ${n}": every word used`);
      }
    }
  });
});

test('A shared title or subtitle never silently chooses the most recent game', () => {
  const copies = [{id:2,title:'God of War'},{id:4,title:'God of War'}];
  for (const order of [copies, [...copies].reverse()]) {
    for (const suffix of ['', ' on PS2', ' on PS4']) {
      const text = '30 minutes of God of War' + suffix + ' today';
      const match = findGame(text, order);
      assert.equal(match.id,undefined);
      assert.equal(text.slice(match.start,match.end),'God of War');
      assert.deepEqual(match.choices,order);
    }
  }
  const subtitle = [{id:1,title:'First: Into the Woods'},{id:2,title:'Second: Into the Woods'}];
  assert.equal(findGame('Into the Woods yesterday',subtitle).choices.length,2);
  assert.equal(findGame('Second: Into the Woods yesterday',subtitle).id,2);
  const sequel={id:3,title:'God of War III'};
  assert.equal(findGame('God of War III today',[...copies,sequel]).id,3);
  assert.equal(findGame('God of War yesterday',[sequel,...copies]).choices.length,2);
});

test('An exact game name takes priority over a shared short form in any order', () => {
  const game = { id: 1, title: 'Hollow Knight' };
  const edition = { id: 2, title: 'Hollow Knight: Voidheart Edition' };
  const sequel = { id: 3, title: 'Hollow Knight: Silksong' };
  for (const library of [[game, edition, sequel], [edition, game, sequel], [sequel, edition, game]]) {
    assert.equal(findGame('45 min hollow knight this morning', library).id, game.id);
    assert.equal(findGame('2 hours of Hollow Knight yesterday', library).id, game.id);
    assert.equal(findGame('30 min Hollow Knight: Voidheart Edition', library).id, edition.id);
    assert.equal(findGame('Hollow Knight: Silksong yesterday', library).id, sequel.id);
  }
  const twin = { id: 4, title: game.title };
  assert.deepEqual(findGame('Hollow Knight today', [edition, game, twin, sequel]).choices, [game, twin]);
});

test('correction and restore previews keep the last minute above ten and one hundred hours', () => {
  assert.equal(exactPlaytime(0), '0m');
  assert.equal(exactPlaytime(59), '59m');
  assert.equal(exactPlaytime(600), '10h');
  assert.equal(exactPlaytime(601), '10h 1m');
  assert.equal(exactPlaytime(6000), '100h');
  assert.equal(exactPlaytime(6001), '100h 1m');
  assert.equal(exactPlaytime(-61), '−1h 1m');
});

describe('Phone and server • duration entry', () => {
  const log = text => readPlayText(text,{today:'2026-12-15',nowDefault:true});
  test('1,440 compact and spoken combinations preserve the entire duration',()=>{
    for(let hours=0;hours<6;hours++) for(let minutes=0;minutes<60;minutes++){
      for(const phrase of [
        `${hours}h${minutes}m`, `${hours}h ${minutes}m`,
        `${hours} hr ${minutes} min`, `${hours} hours and ${minutes} minutes`,
      ]){
        const r=log(phrase+' yesterday');
        if(!hours && !minutes){
          assert.ok(!r.plays.some(p=>p.minutes>0),phrase);
          continue;
        }
        assert.deepEqual(r.plays.map(p=>[p.minutes,p.from,p.session]),[[hours*60+minutes,'2026-12-14',true]],phrase);
        assert.equal(r.asks.length,0,phrase);
        assert.equal(r.marks.filter(m=>m.kind==='hours').length,1,phrase);
      }
    }
  });
  for(const phrase of ['90m','1h 30min','an hour and thirty minutes','1 hr, 30 mins','an hour and a half','one and a half hours','1½ hours','1h+30m','1.5h']){
    test(phrase+' means exactly 90 minutes',()=>{
      const r=log(phrase);
      assert.deepEqual(r.plays.map(p=>p.minutes),[90]);
      assert.deepEqual(r.asks,[]);
    });
  }
  for(const phrase of ['1 hour yesterday and 2 hours today','yesterday 1h, today 2h','1h yesterday\n120m today','1h yesterday + 2h today','1h yesterday, then two hours today']){
    test('Split '+JSON.stringify(phrase),()=>{
      const r=log(phrase);
      assert.deepEqual(r.plays.map(p=>[p.from,p.minutes]),[['2026-12-14',60],['2026-12-15',120]]);
      assert.deepEqual(r.asks,[]);
    });
  }
  test('three separate sittings with an hour and a minute component',()=>{
    const r=log('2 days ago 1h15m, yesterday 2 hours and 5 minutes and today 30m');
    assert.deepEqual(r.plays.map(p=>p.minutes),[75,125,30]);
    assert.ok(r.marks.every((m,i)=>!i||m.start>=r.marks[i-1].end));
  });
  test('a correction or alternative needs clarification',()=>{
    for(const phrase of ['1 hour or 2 hours','yesterday 90 minutes, actually 45 minutes','30m or 1h today']) {
      const r=log(phrase);
      assert.ok(r.asks.some(a=>a.kind==='duration'),phrase);
      assert.equal(r.plays.length,0);
    }
  });
});

describe('the day, said the way people say it', () => {
  // Tuesday 8 December 2026, no game yet: the Add play sheet
  const say = (text, today = '2026-12-08', answers = {}) => readPlayText(text, { today, platforms: playedOnList(), nowDefault: true, answers });
  const when = (r) => r.plays.map((p) => [p.from, p.to, p.minutes]);
  test('hours on a weekend ask which day, and either day or both can be the answer', () => {
    const r = say('3 hours of Hades last weekend');
    assert.deepEqual(asks(r), ['weekend']);
    assert.deepEqual([r.asks[0].sat, r.asks[0].sun], ['2026-12-05', '2026-12-06']);
    assert.deepEqual(when(say('3 hours of Hades last weekend', undefined, { weekend: 'sat' })), [['2026-12-05', '2026-12-05', 180]]);
    assert.deepEqual(when(say('3 hours of Hades last weekend', undefined, { weekend: 'sun' })), [['2026-12-06', '2026-12-06', 180]]);
    const both = when(say('3 hours of Hades last weekend', undefined, { weekend: 'both' }));
    assert.deepEqual(both.map((x) => x[0]), ['2026-12-05', '2026-12-06']);
    assert.equal(both.reduce((a, x) => a + x[2], 0), 180, 'the hours said once stay three hours');
  });
  test('"last weekend" said on a Sunday is the weekend before; "this weekend" has only the days that have come', () => {
    assert.deepEqual([say('2h last weekend', '2026-12-06').asks[0].sat], ['2026-11-28']);
    assert.deepEqual(when(say('2h this weekend', '2026-12-05')), [['2026-12-05', '2026-12-05', 120]], 'on Saturday it can only be today');
  });
  test('tomorrow and next week are not play yet: asked about, no part of the title, never dated today', () => {
    for (const t of ['2 hours of Hades tomorrow', '2 hours of Hades tomorrow night', '2 hours of Hades next week', '1h Hades next friday']) {
      const r = say(t);
      assert.ok(asks(r).includes('future'), t);
      assert.ok(!r.plays.some((p) => p.minutes > 0 && p.from === '2026-12-08'), `${t}: not today`);
      assert.ok(!r.unused.some((u) => /tomorrow|next/.test(u.text ?? u)), `${t}: read, not left over`);
    }
  });
  test('"1:30" is an hour and a half; with a time-of-day word it stays a time', () => {
    assert.deepEqual(say('Hades 1:30 yesterday').plays.map((p) => p.minutes), [90]);
    for (const t of ['2 hours of Hades at 1:30', 'Hades from 1:30 to 3:00', 'Hades until 1:30 am']) assert.ok(!say(t).plays.some((p) => p.minutes === 90 && p.minutes_by === 'clock'), t);
  });
});

describe('which game: a name that may be longer than the one found', () => {
  const lib = [{ id: 1, title: 'Hollow Knight' }, { id: 2, title: 'Portal 2' }, { id: 3, title: 'God of War Ragnarök' }, { id: 4, title: 'Hades II' }, { id: 5, title: 'Pokémon Red' }];
  const longer = (text) => { const hit = findGame(text, lib); return hit && longerTitle(text, hit, readPlayText(text, { ...BANJO, nowDefault: true }).marks)?.phrase; };
  test('"hollow knight silksong 3 hours" is not surely Hollow Knight', () => {
    assert.equal(findGame('hollow knight silksong 3 hours', lib)?.id, 1);
    assert.equal(longer('hollow knight silksong 3 hours'), 'hollow knight silksong');
    assert.equal(longer('3 hours of Hollow Knight: Silksong last night'), 'Hollow Knight: Silksong');
  });
  test('words about how it was played, hours and dates are no part of a name', () => {
    for (const t of ['3 hours of hollow knight last night', 'beat hollow knight yesterday', 'hollow knight with sam, 2h', 'hollow knight co-op 90 minutes', 'finished hollow knight on switch'])
      assert.equal(longer(t), undefined, t);
  });
  test('accents and numerals are the same name either way; "portal 2 hours" is two hours, not Portal 2', () => {
    assert.equal(findGame('ragnarok 2 hours', [{ id: 3, title: 'Ragnarök' }])?.id, 3);
    assert.equal(findGame('god of war ragnarok 2h', lib)?.id, 3);
    assert.equal(findGame('pokemon red 1h', lib)?.id, 5);
    assert.equal(findGame('hades 2 for an hour', lib)?.id, 4);
    assert.equal(findGame('portal 2 hours', lib)?.id, undefined);
    assert.equal(findGame('portal 2 for 2 hours', lib)?.id, 2);
  });
});

test('a month typed by hand, where the browser has no month field (Firefox, Safari on a Mac)', async () => {
  const { readMonth } = await import('../public/playtext.js');
  for (const text of ['2004-06', '2004-6', 'June 2004', 'jun 2004', 'june, 2004', '2004 June', '6/2004', '06.2004']) assert.equal(readMonth(text), '2004-06', text);
  assert.equal(readMonth('Sept. 1999'), '1999-09');
  for (const text of ['', '  ', null, undefined]) assert.equal(readMonth(text), '');
  for (const text of ['2004', 'June', 'ma 2004', '13/2004', '0/2004', '1/6/2004', 'June 20', 'soon', '?']) assert.equal(readMonth(text), null, text);
});

describe('a day in words or numbers (8 Dec 2026)', () => {
  const NOW = { nowDefault: true, release: null, releasedOn: [] };
  /** [console, from, to, minutes, a session] */
  const got = (text, ctx = NOW) => read(text, ctx).plays.map((p) => [p.on?.label ?? null, p.from, p.to, p.minutes, !!p.session]);
  const day = (d, minutes) => [[null, d, d, minutes, true]];
  test('"on Dec 5" is a day, never a console called Dec 5', () => {
    for (const t of ['3 hours on Dec 5', '3 hours Dec 5th', '3 hours on 5 December', '5 Dec 3 hours', 'Dec. 5, 3 hours', '3 hours on the 5th', '3h on the 5th of December']) assert.deepEqual(got(t), day('2026-12-05', 180), t);
  });
  test('a day later in the year is last year’s', () => {
    assert.deepEqual(got('3 hours on Dec 20'), day('2025-12-20', 180));
    assert.deepEqual(got('2 hours on Christmas Eve'), day('2025-12-24', 120));
    assert.deepEqual(got('2 hours on New Year’s Day'), day('2026-01-01', 120));
    assert.deepEqual(got('2h on Feb 29'), day('2024-02-29', 120), 'the last leap day');
    assert.deepEqual(got('1h on the 31st'), day('2026-10-31', 60), 'the last month that had one');
  });
  test('two bare digits after a month: a day where play is logged, a year for long ago', () => {
    assert.deepEqual(got('March 14 2 hours'), day('2026-03-14', 120));
    assert.deepEqual(got('on N64 in March 04, 50 hours'), [['Nintendo 64', '2004-03-01', '2004-03-31', 3000, false]]);
    assert.deepEqual(got('December 98 on N64 50 hours'), [['Nintendo 64', '1998-12-01', '1998-12-31', 3000, false]]);
  });
  test('dates in numbers: never only their year', () => {
    for (const t of ['3h on 11/20', '3h on 11/20/2026', '20/11/2026 for 3 hours', '3 hours on 20.11.2026', '3h on 11/20/26', '3h on 2026-11-20']) assert.deepEqual(got(t), day('2026-11-20', 180), t);
    assert.deepEqual(got('3h on 5/5'), day('2026-05-05', 180));
  });
  test('5/6 could be May or June: asked, and the answer used', () => {
    const r = read('2h on 5/6/2023', NOW);
    assert.deepEqual(r.asks, [{ kind: 'day', text: '5/6/2023', options: ['2023-05-06', '2023-06-05'] }]);
    assert.deepEqual(got('2h on 5/6/2023', { ...NOW, answers: { day: { '5/6/2023': '2023-06-05' } } }), day('2023-06-05', 120));
    assert.deepEqual(read('an 8/10 game, 3 hours', NOW).asks, [], 'a rating is no date');
  });
  test('a day that does not exist is said, never moved to another', () => {
    for (const t of ['February 30, 1998', 'Feb 30 2h', '2020-02-31 3h', '2h on 2/30/2024']) assert.deepEqual(read(t, NOW).asks.map((a) => [a.kind, a.options]), [['day', []]], t);
  });
  test('from one day to another, also over New Year', () => {
    assert.deepEqual(got('on N64 Nov 20 to Nov 25, 10 hours'), [['Nintendo 64', '2026-11-20', '2026-11-25', 600, false]]);
    assert.deepEqual(got('on N64 June 5-10, 20 hours'), [['Nintendo 64', '2026-06-05', '2026-06-10', 1200, false]]);
    assert.deepEqual(got('on N64 Dec 28 to Jan 3, 10 hours'), [['Nintendo 64', '2025-12-28', '2026-01-03', 600, false]]);
    assert.deepEqual(got('on N64 June 29 to July 4, 1998'), [['Nintendo 64', '1998-06-29', '1998-07-04', null, false]]);
    assert.deepEqual(got('on N64 since June 5, 40 hours'), [['Nintendo 64', '2026-06-05', '2026-12-08', 2400, false]]);
  });
  test('two days, two sessions', () => {
    assert.deepEqual(got('3 hours on Dec 5 and 2 hours on Dec 6'), [...day('2026-12-05', 180), ...day('2026-12-06', 120)]);
    assert.deepEqual(asks(read('2.5 hours, 3.5 hours yesterday', NOW)), ['duration'], 'amounts are no dates');
  });
  test('"Sat" is Saturday; "my Saturn" still the console', () => {
    assert.deepEqual(got('sat 3h'), day('2026-12-05', 180));
    assert.deepEqual(got('on Sat for 3h'), day('2026-12-05', 180));
    assert.equal(got('on my Saturn 3h')[0][0], 'Saturn');
  });
  test('a past play with no year: which one is asked', () => {
    const r = read('beat it on June 30');
    assert.deepEqual(asks(r), ['year']);
    assert.deepEqual(plays(read('beat it on June 30', { answers: { year: 1999 } })), [['Nintendo 64', '1999-06-30', '1999-06-30', null]]);
  });
});

test('numbers of several words are added up, and fractions of an hour read', () => {
  const hours = (t) => one(`${t} on N64 in 1999`).p.minutes / 60;
  for (const [t, h] of [['twenty-five hours', 25], ['twenty five hours', 25], ['a hundred and fifty hours', 150], ['two hundred hours', 200], ['one hundred twenty hours', 120], ['seventeen hours', 17],
    ['two thousand hours', 2000], ['2k hours', 2000], ['a few hundred hours', 300], ['1/2 hour', 0.5], ['1 1/2 hours', 1.5], ['three quarters of an hour', 0.75], ['half hour', 0.5], ['1h30', 1.5]]) assert.equal(hours(t), h, t);
});
