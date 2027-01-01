// Helpers more than one page uses: KPI tiles, session rows and their edit/log dialogs, empty states, achievement icons, series names.
import {
  esc, gameIdentity, fmtMin, bigTime, fmtHours, fmtDate, fmtTime, dateText, dayLabel, plat, platDot, platTag, cover, icon, api, toast, fail, fieldProblem, modal,
  rerender, state, sessionGuard, navigate, applyTheme, plural, imgSrc, sized, cssUrl, stillWanted, openAddGame, STATUSES,
} from '../app.js';
import { steamDaysSheet, steamDistribution, effectHtml, uncertainSave, reviewSave, expectedGame, changeToast, fixSheet, fixCall, addSayField, mountSay, playthroughHints } from './fix.js';
import { exactPlaytime, findGame, longerTitle } from '../playtext.js';
import { BASIS_FILL, historyFill } from '../charts.js';
import { BRAND } from '../brand.js';
import { LOCALE } from '../device.js';
import { shows } from '../show.js';
import { durationField } from '../nativeforms.js';

// The display name is editable and need not be unique. Use the stable local
// account number for lookalikes, including names that mimic a numbered label.
export function accountLabels(accounts) {
  const key = a => (a.name || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const counts = new Map();
  for (const a of accounts) counts.set(key(a), (counts.get(key(a)) || 0) + 1);
  return new Map(accounts.map(a => {
    if (!key(a)) return [Number(a.id), `Account ${a.id}`];
    const numbered = counts.get(key(a)) > 1 || /^account \d+(?: · |$)/.test(key(a));
    return [Number(a.id), numbered ? `Account ${a.id} · ${a.name}` : a.name];
  }));
}

// Explain the numbers already on screen. Opening this sheet is read-only and
// needs no second request, so all values refer to the same library snapshot.
export function showHours(life, { title, copies } = {}) {
  const time = exactPlaytime;
  const total = life.total_minutes;
  const tracked = life.tracked_minutes || 0;
  const dated = life.estimated_minutes || 0;
  const undated = life.baseline_minutes || 0;
  const rows = copies || life.platforms.map(p => ({ ...p, label:plat(p.platform).label }));
  const counted = rows.filter(x => !x.excluded && (copies || x.minutes));
  const outside = rows.filter(x => x.excluded);
  const line = (name, minutes, mark='') => `<li><span>${mark}${esc(name)}</span><strong>${time(minutes)}</strong></li>`;
  const bySource = list => list.map(x => line(x.label, x.minutes, platDot(x.platform))).join('');
  const parts = [['Tracked sessions', tracked], ['Earlier play with dates', dated], ['Play without dates', undated]];
  const balanced = tracked + dated + undated === total;
  modal({ title: 'How hours add up', cls:'hours-sheet', heights: 2, body:`
    <div class="hours-total"><span>${title ? esc(title) : 'Lifetime play'}</span><b>${time(total)}</b></div>
    ${counted.length ? `<h3>${copies ? 'Copies that count' : 'By platform'}</h3>
      ${total ? `<div class="hours-bar" aria-hidden="true">${counted.filter(x => x.minutes).map(x => `<i style="flex:${x.minutes};background:${plat(x.platform).color}"></i>`).join('')}</div>` : ''}
      <ul>${bySource(counted)}</ul>` : ''}
    ${life.assumed_minutes ? `<p>Includes ${time(life.assumed_minutes)} of estimated playtime.</p>` : ''}
    ${life.hidden_games ? `<p>${plural(life.hidden_games, 'hidden game')} ${life.hidden_games === 1 ? 'accounts' : 'account'} for ${time(life.hidden_minutes)} of this total. Hiding a game keeps its hours.</p><a class="link hours-link" href="/library?hidden=only" data-show-hidden>View hidden games ${icon('chevR','ic-14')}</a>` : ''}
    ${outside.length ? `<h3>Excluded from the total</h3><ul>${bySource(outside)}</ul>`
       : life.excluded_minutes ? `<p>Excluded copies add nothing to this total. They have ${time(life.excluded_minutes)} of play.</p>` : ''}
    ${total || !balanced ? `<h3>How this total appears in charts</h3>
      <ul>${parts.filter(([,m]) => m).map(([label,m]) => line(label,m)).join('')}</ul>
      ${undated ? '<p>Hours without dates count toward lifetime play. They stay off the calendar until they have dates.</p>' : ''}
      ${dated ? `<p>${state.settings?.stats_estimates === 'exclude' ? 'Your chart settings hide earlier play with dates.' : 'Charts can include earlier play when it has dates.'}</p>` : ''}
      <p>The weekly total on Today only includes tracked sessions.</p>
      ${!balanced ? '<p role="alert">These records don’t add up to the lifetime total. Check the sessions in Library › Tidy up before editing.</p>' : ''}` : ''}
    `, onMount(el, close) {
      el.querySelector('[data-show-hidden]')?.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        e.preventDefault();
        close();
        navigate('/library?hidden=only');
      });
    } });
}

export const arrow = () => icon(window.vestigoApp ? 'chevR' : 'arrowR', 'ic-inline'); // trailing "go there" arrow on links (iOS's own is a chevron)

export const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** How you have a game (GET /games have): the words for each way, and what "from what" asks. */
export const HAVE = {
  bought: { label: 'Bought', desc: 'A download you own.' },
  subscription: { label: 'Subscription', desc: 'It came with Game Pass, PS Plus or another service.', via: 'Which one', hint: 'Game Pass' },
  borrowed: { label: 'Borrowed', desc: 'From a friend, or from a family library.', via: 'From whom', hint: 'A name' },
  disc: { label: 'Disc or cartridge', desc: 'A physical copy you own.' },
};
/** "Subscription · Game Pass", "Borrowed · Sam", "Bought"; '' when the game does not say. */
export const haveText = (g) => (HAVE[g?.have] ? `${HAVE[g.have].label}${g.have_via ? ` · ${g.have_via}` : ''}` : '');
// time-of-day axis: 12a / 6a / 12p / 6p, or 00 / 06 / 12 / 18 where the clock is 24-hour
const H24 = /h2[34]/.test(new Intl.DateTimeFormat(LOCALE, { hour: 'numeric' }).resolvedOptions().hourCycle || '');
export function hourLabel(h) { return H24 ? String(h).padStart(2, '0') : `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`; }

export function seriesLabel(key, group) {
  if (group === 'month') return dateText(`${key}-01T12:00`, { month: 'short' });
  if (group === 'year') return key;
  const d = new Date(`${key}T12:00`);
  if (group === 'week') return dateText(d, { month: 'short', day: 'numeric' });
  return dateText(d, { day: 'numeric' });
}

/** The x axis of a run of periods: over a year of months, each January (and the first month) is its year. */
export function periodAxis(keys, group, name = (k) => seriesName(k, group)) {
  const long = group === 'month' && keys.length > 13;
  return keys.map((k, i) => {
    const year = long && (i === 0 || k.endsWith('-01'));
    return { label: year ? k.slice(0, 4) : seriesLabel(k, group), name: name(k), ...(year ? { year } : {}) };
  });
}

/** A bucket in words, for chart summaries: "Oct 2", "the week of Oct 2", "October 2026". */
export function seriesName(key, group) {
  if (group === 'month') return dateText(`${key}-01T12:00`, { month: 'long', year: 'numeric' });
  if (group === 'year') return key;
  const d = dateText(`${key}T12:00`, { month: 'short', day: 'numeric' });
  return group === 'week' ? `the week of ${d}` : d;
}

function seriesTip(key, group, minutes) {
  let label;
  if (group === 'month') label = seriesName(key, group);
  else if (group === 'year') label = key;
  else if (group === 'week') label = `Week of ${dateText(`${key}T12:00`, { month: 'short', day: 'numeric' })}`;
  else label = dateText(`${key}T12:00`, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${label}: ${fmtMin(minutes)}`;
}

// Tracked play stacks by platform; inferred pre-tracking history sits on top, hatched.
// What history rests on, as charts and legends show it (with the fills of charts.js BASIS_FILL)
export const BASIS = [
  ['imported', 'Imported sessions', 'Exact past sessions from an import (JSON/CSV, GameTrack)'],
  ['confirmed', 'Dates you set', 'Estimated history whose dates you confirmed or set yourself'],
  ['anchored', 'Dated by unlocks', 'Estimated history on days with an achievement or trophy unlock'],
  ['estimated', 'Before tracking', `Play from before ${BRAND.name} started tracking, dated from first and last played and release dates`],
  ['assumed', 'Assumed hours', 'Hours the platform never reported (Xbox 360, PS3): a guess from when you unlocked the game\'s achievements, how rare they are and its typical time, dated by the unlocks'],
];

// Tracked play stacks by platform; imported sessions and the kinds of estimated history sit on
// top, each in its own pattern. Older answers without series_by_basis: all estimates hatched.
export function stackedSeries(stats) {
  const plats = Object.keys(stats.series_by_platform || {});
  const imp = stats.series_imported_by_platform || {};
  const by = stats.series_by_basis;
  const est = stats.series_estimated || [];
  // history in the colour of the platform it was played on (a month of Nintendo history is red, not the accent)
  const hist = stats.series_history_by_platform || null;
  const axis = periodAxis(stats.series.map((s) => s.key), stats.range.group);
  return stats.series.map((s, i) => {
    const parts = by ? BASIS.map(([k, label]) => [k, label, by[k]?.[i] || 0]).filter(([, , v]) => v > 0) : (est[i] ? [['estimated', 'estimated from history', est[i]]] : []);
    const extra = parts.map(([, label, v]) => `${fmtMin(v)} ${label.toLowerCase()}`).join(', ');
    return {
      ...axis[i],
      value: s.minutes,
      tip: seriesTip(s.key, stats.range.group, s.minutes) + (extra ? ` (${extra})` : ''),
      stack: [
        ...plats.map((p) => ({ key: p, value: Math.max(0, (stats.series_by_platform[p][i] || 0) - (imp[p]?.[i] || 0)), color: plat(p).color })),
        ...parts.flatMap(([k, , v]) => {
          const split = hist ? Object.entries(hist).map(([p, bases]) => ({ key: k, value: bases[k]?.[i] || 0, color: historyFill(k, p), flat: plat(p).color })).filter((x) => x.value > 0) : [];
          // (an answer without the split, or one that does not add up to the whole: one segment, in the accent)
          return split.length && Math.abs(split.reduce((a, x) => a + x.value, 0) - v) <= split.length ? split : [{ key: k, value: v, color: BASIS_FILL[k] }];
        }),
      ],
    };
  });
}

/** Legend entries for the kinds of history in the range, each with its pattern and minutes. */
export function estimatedLegend(stats) {
  const m = stats.minutes_by_basis;
  if (!m) return stats.estimated_minutes ? `<span title="${BASIS[3][2]}"><i class="dot hatch-dot"></i>Before tracking · ${fmtMin(stats.estimated_minutes, { short: true })}</span>` : '';
  const kinds = BASIS.filter(([k]) => m[k] > 0);
  if (!kinds.length) return '';
  // (a chart whose bars are too narrow for patterns draws them all as one paler shade: app.css shows .lg-fine then)
  return kinds.map(([k, label, why]) => `<span class="lg-kind" title="${esc(why)}"><i class="dot basis-${k}"></i>${label} · ${fmtMin(m[k], { short: true })}</span>`).join('')
    + `<span class="lg-fine"><i class="dot basis-fine"></i>Paler: history · ${fmtMin(kinds.reduce((a, [k]) => a + m[k], 0), { short: true })}</span>`;
}

const CONF = {
  exact: ['exact', 'good', 'Exact times from live presence or a manual log'],
  pinned: ['≈', '', 'Estimated time based on platform activity'],
  window: ['≈', '', 'Exact time unknown — spread across the sync window'],
  high: ['high', 'good', 'Dated from first and last played'],
  medium: ['medium', 'warn', 'Dated from achievements / recent play'],
  low: ['low', 'bad', 'Rough estimate — only one date known'],
};

/** A schedule label's 24-hour clock times ("Daily at 04:00") in the clock the rest of the app shows ("4:00 AM"). */
export const clockWords = (t) => String(t ?? '').replace(/\b([01]\d|2[0-3]):([0-5]\d)\b/g, (_, h, m) => fmtTime(new Date(2024, 0, 1, Number(h), Number(m)).getTime()));
/** An hour of the day in full, on the same clock as the axis: "6:00 PM" or "18:00". */
export const hourText = (h) => clockWords(`${String(h).padStart(2, '0')}:00`);

export function kpi(label, value, sub = '', extra = '', cls = '') {
  return `<div class="kpi ${cls}"><div class="label">${label}</div><div class="value">${typeof value === 'string' && !value.includes('<') ? bigTime(value) : value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}${extra}</div>`;
}

/** Hours as a big figure; under an hour the minutes ("45m", as everywhere else, not "0.8h"). */
export const hoursVal = (m) => (m > 0 && Math.round(m) < 60 ? bigTime(fmtMin(m)) : `${fmtHours(m)}<small>h</small>`);

/** A part of the day: 'morning' 5–12, 'afternoon' 12–17, 'evening' 17–22, 'night' 22–5. */
const partOfDay = (t) => { const h = new Date(t).getHours(); return h >= 5 && h < 12 ? 'morning' : h < 17 && h >= 12 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night'; };
/** A time rounded to the half hour, "9 PM", "1:30 AM". */
const roughTime = (t, way = Math.round) => { const d = new Date(way(t / 1800e3) * 1800e3); return fmtTime(d.getTime()).replace(/:00(?=\s?[AP]M|$)/i, ''); };
/**
 * A session known only to a sync window, in words: "sometime in the evening" when the window sits in one
 * part of the day, else "sometime between 9 PM and 1:30 AM the next day" (rounded out to the half hour; the exact window is in
 * the edit dialog). short: for one phone line ("evening", "~9 PM–1:30 AM").
 */
export function windowWords(a, b, short = false) {
  const p = partOfDay(a);
  if (p === partOfDay(b) && b - a < 8 * 3600e3) return short ? p : `sometime ${p === 'night' ? 'at night' : `in the ${p}`}`;
  // rounded outward (a window from 3:45 reads "3:30", never "4"), and an end on a later day says so
  const from = roughTime(a, Math.floor); const to = roughTime(b, Math.ceil);
  const later = new Date(b).toDateString() !== new Date(a).toDateString();
  // a whole day, midnight to midnight, is that day: "sometime between 12 AM and 12 AM" says nothing
  const day = new Date(a); day.setHours(0, 0, 0, 0); const next = new Date(day); next.setDate(next.getDate() + 1);
  if (!short && a - day < 1800e3 && Math.abs(next - b) <= 1800e3) return 'sometime that day';
  // a window most of a day long (a daily sync) says nothing a person can use as a time: "~3:30 AM–3:30 AM +1"
  if (short && b - a >= 12 * 3600e3) return 'time unknown';
  return short ? `~${from}–${to}${later ? ' +1' : ''}` : `sometime between ${from} and ${to}${later ? ' the next day' : ''}`;
}
// notes Vestigo writes on sessions it had to split: how it worked them out, shown in the "≈" badge's tip, not the row
const MACHINE_NOTE = /^(Earlier (session|sitting)\b|Length estimated)/;

const estimatedClock = s => s.source === 'sync' && s.kind === 'play' && s.confidence === 'pinned';
function sessionWhen(s) {
  if (s.day_confirmed) return fmtDate(s.window_start) + (s.source === 'sync' ? '' : ', no time given');
  if (s.precise) return `${estimatedClock(s) ? '≈ ' : ''}${fmtTime(s.started_at)} – ${fmtTime(s.ended_at)}`;
  if (s.window_start && s.window_end) {
    const span = s.window_end - s.window_start;
    if (span < 36 * 3600e3) return windowWords(s.window_start, s.window_end);
    return `${fmtDate(s.window_start)} – ${fmtDate(s.window_end)}`;
  }
  return fmtDate(s.window_end || s.created_at);
}

/** sessionWhen() for one phone line: "6:26–11:49 PM", "~" in front of times spread over a sync window. */
function sessionWhenShort(s) {
  if (s.day_confirmed) return s.source === 'sync' ? 'Day confirmed' : 'No time given';
  const ampm = /\s?([AP]M)$/i;
  const span = (a, b) => {
    const x = fmtTime(a); const y = fmtTime(b);
    return x.match(ampm)?.[1] && x.match(ampm)?.[1] === y.match(ampm)?.[1] ? `${x.replace(ampm, '')}–${y}` : `${x}–${y}`;
  };
  if (s.precise) return (estimatedClock(s) ? '≈ ' : '') + span(s.started_at, s.ended_at);
  if (s.window_start && s.window_end) {
    if (s.window_end - s.window_start < 36 * 3600e3) return windowWords(s.window_start, s.window_end, true);
    return `${fmtDate(s.window_start)}–${fmtDate(s.window_end)}`;
  }
  return fmtDate(s.window_end || s.created_at);
}

/** sessionWhenShort() as HTML: it moves to the next line in one piece, and where it is wider than that breaks after its dash, never before "PM". */
const whenShortHtml = (s) => {
  const [, about, time] = /^(≈ )?(.*)$/.exec(whole(sessionWhenShort(s)));
  const [from, to] = time.split('–');
  return `<span class="rng">${about || ''}${to ? `<span class="nowrap">${from}–</span><wbr><span class="nowrap">${to}</span>` : time}</span>`;
};

/**
 * A device as people call it: Xbox reports its consoles by codename ("Scarlett" is a Series X|S),
 * Steam by platform ("deck", "windows").
 */
const DEVICES = {
  scarlett: 'Xbox Series X|S', anaconda: 'Xbox Series X', lockhart: 'Xbox Series S', xboxseries: 'Xbox Series X|S', xboxone: 'Xbox One', durango: 'Xbox One',
  edmonton: 'Xbox One S', scorpio: 'Xbox One X', xbox360: 'Xbox 360', win32: 'PC', windowsonecore: 'PC', windows: 'PC', pc: 'PC', deck: 'Steam Deck', steamdeck: 'Steam Deck',
  linux: 'Linux', mac: 'Mac', macos: 'Mac', ios: 'iPhone or iPad', android: 'Android', xcloud: 'Cloud gaming', web: 'Browser', ps5: 'PS5', ps4: 'PS4', ps3: 'PS3', psvita: 'PS Vita', offline: 'Offline',
};
export const deviceName = (d) => (d ? DEVICES[String(d).toLowerCase().replace(/[^a-z0-9]/g, '')] || d : d);
// the same device in a phone row's few characters: the family is already on the row's platform dot
const SHORT = { 'Xbox Series X|S': 'X|S', 'Xbox Series X': 'Series X', 'Xbox Series S': 'Series S', 'Xbox One': 'One', 'Xbox One S': 'One S', 'Xbox One X': 'One X', 'Xbox 360': '360', 'iPhone or iPad': 'iOS', 'Cloud gaming': 'Cloud', 'Steam Deck': 'Deck', 'Browser': 'Web' };
/** A device badge: its whole name, and a short one that phone rows show instead (CSS picks). */
function deviceBadge(d) {
  if (!shows('devices')) return '';
  const name = deviceName(d), short = SHORT[name];
  return short ? `<span class="badge" title="${esc(name)}"><span class="lg">${esc(name)}</span><span class="sm" aria-hidden="true">${esc(short)}</span></span>` : `<span class="badge">${esc(name)}</span>`;
}

/** Logged by hand on the "Manual" platform: its name and its badge are the same word. */
const manualTwice = (s) => s.platform === 'manual' && s.source === 'manual';
function sourceBadge(s) {
  // the "≈" badges carry the session's note too: on a phone the note itself is not shown
  const approx = (t) => esc(s.note ? `${t} · ${s.note}` : t);
  if (s.kind === 'baseline') return '<span class="badge">history</span>';
  if (s.kind === 'estimate') {
    const k = s.basis === 'assumed' ? 'assumed' : s.basis === 'confirmed' ? 'confirmed' : s.basis === 'anchored' ? 'anchored' : 'estimated';
    const label = { assumed: 'assumed hours', confirmed: 'confirmed', anchored: 'by unlocks', estimated: `estimated · ${s.confidence || ''}` }[k];
    return `<span class="badge basis-b" title="${esc(BASIS.find(([x]) => x === k)[2])}${k === 'estimated' && CONF[s.confidence] ? ` (${esc(CONF[s.confidence][2])})` : ''}"><i class="dot basis-${k}" aria-hidden="true"></i>${esc(label)}</span>`;
  }
  if (s.source === 'manual') return '<span class="badge accent">manual</span>';
  if (s.day_confirmed && (s.device || s.source === 'sync')) return s.device ? deviceBadge(s.device) : '';
  if (s.note?.startsWith('Length estimated')) return '<span class="badge" title="The platform reports no playtime for this game and live presence missed this session: it ends at the reported last-played time, with your typical session length. Edit it if you know better.">≈ length</span>';
  // (exact start and end times: "live" read as still being played)
  if (s.confidence === 'exact') return `<span class="badge good" title="${CONF.exact[2]}" aria-label="exact">●<span class="lg"> exact</span></span>${s.device ? deviceBadge(s.device) : ''}`;
  if (s.device) return `${deviceBadge(s.device)}${s.precise ? '' : `<span class="badge approx" title="${approx(`The exact time isn’t known: ${BRAND.name} only saw the hours change between two checks`)}">≈</span>`}`;
  if (s.source === 'import') return `<span class="badge basis-b" title="${BASIS[0][2]}"><i class="dot basis-imported" aria-hidden="true"></i>imported</span>`;
  if (s.source === 'api') return '<span class="badge">api</span>';
  return s.precise ? '' : `<span class="badge approx" title="${approx(`The exact time isn’t known: ${BRAND.name} only saw the hours change between two checks`)}">≈</span>`;
}

/**
 * A session row. On a phone line 2 is one line: platform dot, compact time, source badge (the note
 * moves into the badge's title). platLabel: name the platform (a game page whose game has several entries);
 * dated: that line starts with the day (a list whose day headers a phone hides).
 */
/** A row's time, escaped: "7:50 PM" is never split between the clock and its PM. */
const whole = (t) => esc(t).replace(/ (?=[ap]m\b)/gi, '\u00a0');
/** When a session began, for the day it belongs to: last night's session that ran past midnight is last night's. */
export const sessionStart = (s) => s.started_at || s.window_start || s.ended_at || s.window_end || s.created_at;

export function sessionItem(s, { showGame = true, selectable = false, selected = false, platLabel = true, dated = false, launches = null, parts = null } = {}) {
  const t = sessionStart(s);
  // the day never breaks inside its word ("Yesterday" at the largest text): it is its own unbreakable piece
  const day = dated ? `<span class="nowrap">${esc(['Today', 'Yesterday'].includes(dayLabel(t)) ? dayLabel(t) : fmtDate(t))}</span> · ` : '';
  if (launches) return launchesItem(s, launches, { showGame, platLabel, day });
  if (parts) {
    // one row over the whole sitting: from the first part's start to the last one's end. Where a part's
    // own times are unknown and its window holds much more than its minutes (a check that ran late),
    // those ends are only "sometime between": 2h of play read as "2:45 – 12:24 AM"
    const from = Math.min(...parts.map(startOf)); const to = Math.max(...parts.map(endOf));
    const known = parts.every((x) => x.started_at && x.ended_at) || (to - from) / 60e3 <= parts.reduce((a, x) => a + x.minutes, 0) + 15;
    const whole = known ? { ...s, started_at: from, ended_at: to, window_start: null, window_end: null }
      : { ...s, precise: false, day_confirmed: false, started_at: null, ended_at: null, window_start: from, window_end: to };
    return launchesItem(whole, parts, { showGame, platLabel, day, sitting: true });
  }
  // (a row that begins "Manual" does not say so again in a badge)
  const badge = !showGame && platLabel && !s.account_label && manualTwice(s) ? '' : sourceBadge(s);
  return `<div class="item sess ${selected ? 'sel' : ''}" data-sid="${s.id}">
    ${selectable ? `<input type="checkbox" class="check" data-sel="${s.id}" ${selected ? 'checked' : ''} aria-label="Select ${esc(s.title)}, ${esc(fmtMin(s.minutes))}">` : ''}
    ${showGame ? `<a href="/game/${s.game_id}" data-link tabindex="-1" aria-hidden="true">${cover(s)}</a>` : `<span class="dot" style="background:${plat(s.platform).color};width:10px;height:10px" title="${esc(plat(s.platform).label)}"></span>`}
    <div class="grow">
      ${showGame ? `<a href="/game/${s.game_id}" data-link class="ttl ellipsis" style="display:block">${esc(s.title)}</a>` : ''}
      <div class="sub">${playedWhere(s, showGame, platLabel)}<span class="when${badge ? ' has-b' : ''}">${whole(sessionWhen(s))}</span><span class="when-c">${day}${whenShortHtml(s)}</span>${badge}${s.note && !MACHINE_NOTE.test(s.note) ? `<span class="note" data-info="notes" title="${esc(s.note)}"><span class="ellipsis">${esc(s.note)}</span></span>` : ''}</div>
      ${sessionAchLine(s)}
    </div>
    <div class="amt">${fmtMin(s.minutes)}</div>
    ${selectable ? '' : `<button class="btn ghost sm icon" data-edit-session="${s.id}" data-takes="${s.source !== 'sync' && !(s.source === 'inferred' && s.account_id) ? 'Delete' : 'Remove'}" aria-label="Edit session">${icon('edit')}</button>`}
  </div>`;
}

/** An account's name beside its platform's dot: "PlayStation (anna_plays)" is "anna_plays", so a narrow row keeps the part that tells. */
export const whoShort = (x) => {
  const name = String(x.account_label || ''); const label = `${plat(x.platform).label} (`;
  return name.startsWith(label) && /[^\d)]/.test(name.slice(label.length)) && name.endsWith(')') ? name.slice(label.length, -1) : name;
};
/** Where a session was played: its account by name when the platform has several (Dad's PlayStation, mine). */
const playedWhere = (s, showGame, platLabel) => (showGame ? `${platDot(s.platform)}${s.account_label ? `<span class="who ellipsis" title="${esc(s.account_label)}">${esc(whoShort(s))}</span>` : ''}`
  : platLabel || s.account_label ? `<b class="who ellipsis" style="color:var(--text)">${esc(s.account_label || plat(s.platform).label)}</b>` : '');

/** Sessions one sync split from several launches over the same window: equal parts, no times of their own. */
export const sameLaunches = (a, b) => a.game_id === b.game_id && a.platform === b.platform && a.account_id === b.account_id && !a.precise && !b.precise && !a.started_at && !b.started_at
  && a.kind === 'play' && b.kind === 'play' && a.window_start && a.window_start === b.window_start && a.window_end === b.window_end && a.source !== 'manual' && b.source !== 'manual';
const startOf = (s) => s.started_at || s.window_start;
const endOf = (s) => s.ended_at || s.window_end;
/** Back to back (newest first: b ends within 2 minutes of a's start), same game and platform, tracked play: one sitting. */
export const oneSitting = (a, b) => a.game_id === b.game_id && a.platform === b.platform && a.account_id === b.account_id && a.kind === 'play' && b.kind === 'play'
  && !a.day_confirmed && !b.day_confirmed && !!startOf(a) && !!endOf(b) && Math.abs(startOf(a) - endOf(b)) <= 120e3 && a.source !== 'manual' && b.source !== 'manual';
/**
 * Session rows, with the parts of one split sync (3 launches seen in one window: 3 equal rows that read
 * like a count three times over) folded into one row that opens to show them. Selecting lists every row.
 */
export function sessionRows(items, opts = {}) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    let j = i + 1;
    if (!opts.selectable) while (j < items.length && sameLaunches(items[i], items[j])) j++;
    if (j - i > 1) { out.push(sessionItem(items[i], { ...opts, launches: items.slice(i, j) })); i = j - 1; continue; }
    // one sitting told by two sources (presence saw 9:29-9:59, the next check 9:59-10:11): one row, "2 parts"
    if (!opts.selectable) while (j < items.length && oneSitting(items[j - 1], items[j])) j++;
    out.push(j - i > 1 ? sessionItem(items[i], { ...opts, parts: items.slice(i, j) }) : sessionItem(items[i], opts));
    i = j - 1;
  }
  return out.join('');
}
function launchesItem(s, parts, { showGame, platLabel, day, sitting = false }) {
  const total = parts.reduce((a, x) => a + x.minutes, 0);
  const seen = Number(/^(\d+) launches in this window/.exec(s.note || '')?.[1]) || 0;
  const what = sitting ? `${parts.length} parts` : seen > parts.length ? `${parts.length} of ${seen} launches` : `${parts.length} launches`;
  const id = `ln-${s.id}`;
  return `<div class="item sess sess-group" data-sid="${s.id}">
    ${showGame ? `<a href="/game/${s.game_id}" data-link tabindex="-1" aria-hidden="true">${cover(s)}</a>` : `<span class="dot" style="background:${plat(s.platform).color};width:10px;height:10px" title="${esc(plat(s.platform).label)}"></span>`}
    <div class="grow">
      ${showGame ? `<a href="/game/${s.game_id}" data-link class="ttl ellipsis" style="display:block">${esc(s.title)}</a>` : ''}
      <div class="sub">${playedWhere(s, showGame, platLabel)}<span class="when">${whole(sessionWhen(s))}</span><span class="when-c">${day}${whenShortHtml(s)}</span><span class="badge launches" title="${esc(sitting ? 'One sitting, seen in parts back to back (live play, then the next check): open it for each part' : 'One check saw the hours go up over several launches, with no times of their own: the hours are shared out between them')}">${esc(what)}</span></div>
    </div>
    <div class="amt">${fmtMin(total)}</div>
    <button class="btn ghost sm icon" data-launches="${id}" aria-expanded="false" aria-controls="${id}" aria-label="${esc(`Show the ${parts.length} ${sitting ? 'parts' : 'launches'}`)}">${icon('chevD')}</button>
  </div>
  <div class="launch-parts" id="${id}" hidden>${parts.map((x, k) => sessionItem({ ...x, account_label: null, ...(sitting ? {} : { note: `Launch ${k + 1} of ${parts.length}` }) }, { showGame: false, platLabel: false })).join('')}</div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-launches]');
  if (!b) return;
  const box = document.getElementById(b.dataset.launches);
  if (!box) return;
  box.hidden = !box.hidden;
  b.setAttribute('aria-expanded', String(!box.hidden));
  b.classList.toggle('open', !box.hidden);
});

/**
 * Sessions by the day they began (one that ran past midnight is under the evening it started), in the
 * order the days first come up - one group a day, also when the list (newest end first) comes back to it.
 */
export function groupByDay(sessions) {
  const groups = new Map();
  for (const s of sessions) {
    const d = new Date(sessionStart(s)); d.setHours(0, 0, 0, 0);
    const day = d.getTime();
    if (!groups.has(day)) groups.set(day, { day, items: [], minutes: 0 });
    const g = groups.get(day);
    g.items.push(s); g.minutes += s.minutes;
  }
  return [...groups.values()];
}

// a short faded trail above an empty state's icon: the mark's capsules, oldest faintest
const TRAIL = '<svg class="em-trail" viewBox="0 0 80 28" width="80" height="28" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linecap="round" aria-hidden="true"><path d="M9 5 12 10.5" opacity=".15"/><path d="M25 14.5 28 20" opacity=".3"/><path d="M52 20 55 14.5" opacity=".5"/></svg>';
/** An empty page or list: the trail, an icon tile, a heading, a line and its actions (buttons in a row). */
// An empty collection can already have a linked account. Never ask people
// to repeat sign-in when the status request itself failed.
export function firstImport(accounts) {
  if (Array.isArray(accounts) && !accounts.length) return null;
  const action = '<a class="btn primary" href="/accounts" data-link>Check accounts</a>';
  if (!Array.isArray(accounts)) return {action, text:'Couldn’t check your accounts. Check their status before connecting again.'};
  const active = accounts.filter(a => a.enabled);
  const issue = active.find(a => !a.syncing && (a.last_status === 'error' || a.last_status === 'warning'));
  const waiting = active.find(a => a.sign_in?.waiting || a.last_status === 'pending');
  const report = active.find(a => a.push && !a.last_sync_at);
  const first = active.find(a => !a.push && !a.last_sync_at);
  const busy = active.find(a => a.syncing);
  let text;
  if (!active.length) text = 'Import is paused. Resume an account to bring in games.';
  else if (issue) text = `${issue.name} needs attention. Check the last sync before trying again.`;
  else if (busy) text = `${busy.name} is syncing. Games will appear here as they arrive.`;
  else if (waiting) text = waiting.sign_in?.waiting
    ? `${waiting.name} is waiting for its sign-in from iCloud Keychain.`
    : `${waiting.name} is waiting for its sign-in to be checked.`;
  else if (first) text = `${first.name} is connected and waiting for its first sync.`;
  else if (report) text = `${report.name} is waiting for its first report. Send it from your tracker.`;
  else text = 'No games came through yet. Check which account is connected and what it shared.';
  return {text:esc(text),action};
}

export async function checkFirstImport() {
  return firstImport(await api('/accounts').catch(() => null));
}

export function emptyState(ic, title, text, actions = '') {
  return `<div class="empty">${TRAIL}<div class="em-ic">${icon(ic)}</div><h2>${title}</h2><p style="max-width:460px;margin:0 auto 16px">${text}</p>${actions ? `<div class="row wrap em-act">${actions}</div>` : ''}</div>`;
}

/**
 * A series' main games in words: "2 of 8 main games played". Hours in it but none of its main games
 * (Rebirth is part of the remake trilogy, not one of Final Fantasy's 19) says so, not "0 of 19".
 */
export function mainGamesWords(m, played = 0, noun = 'main game') {
  if (!m?.total) return '';
  if (!m.played && !m.in_played && played > 0) return `${played === 1 ? '1 game' : `${played} games`} played, none of its ${m.total} ${noun.replace(/ game$/, '')} ones`;
  return `${m.played} of ${m.total} ${noun}${m.total === 1 ? '' : 's'} played`;
}

// ---------- achievements ----------
/** Under this share of players an unlock counts as rare. */
export const RARE = 10;
// (one in thousands is "<0.1%": 0.0% reads as nobody)
export const fmtRarity = (r) => `${r < 0.05 ? '<0.1' : r < 10 ? (Math.round(r * 10) / 10).toFixed(1) : Math.round(r)}%`;
/** "4.2%" with a "rare" marker under RARE, or nothing when the platform gives no rarity. */
export function rarityText(x) {
  if (x.rarity == null || !shows('rarity')) return '';
  const rare = x.rarity < RARE;
  return `<span class="rar${rare ? ' rare' : ''}" title="${esc(`${fmtRarity(x.rarity)} of players have it`)}">${rare ? '<span class="rare-tag">rare</span>' : ''}${fmtRarity(x.rarity)}</span>`;
}
/** An achievement's icon over a trophy (PlayStation grades tinted); a locked one shows a lock. */
export function achIcon(x, { size = 36, locked = false } = {}) {
  const src = locked ? x.icon_locked_url || x.icon_url : x.icon_url;
  return `<span class="ach-ic${x.grade ? ` g-${x.grade}` : ''}${locked ? ' locked' : ''}" style="width:${size}px;height:${size}px" aria-hidden="true">${icon(locked ? 'lock' : 'trophy')}${src ? `<img ${imgSrc(src, 128)} alt="" loading="lazy" decoding="async" data-fail="remove">` : ''}</span>`;
}
/** "3 achievements · 1 rare (4.2%)" with up to three tiny icons, under a session row that has unlocks. */
function sessionAchLine(s) {
  const a = s.achievements;
  if (!a?.count || !shows('achievements')) return '';
  const rare = !shows('rarity') ? [] : a.items.filter((x) => x.rarity != null && x.rarity < RARE);
  const rarest = Math.min(...rare.map((x) => x.rarity));
  const names = a.items.map((x) => x.name).filter(Boolean);
  return `<div class="ach-line" title="${esc(names.join(', ') + (a.count > names.length ? '…' : ''))}">${a.items.slice(0, 3).map((x) => achIcon(x, { size: 16 })).join('')}<span><span class="whole">${plural(a.count, 'achievement')}${rare.length ? ' ·' : ''}</span>${rare.length ? ` <span class="whole">${rare.length} rare (${fmtRarity(rarest)})</span>` : ''}</span></div>`;
}

// ---------- session edit / log ----------
/**
 * The Log session game search: a combobox over a listbox of games. Arrow keys move the active
 * option (aria-activedescendant), Enter picks it, Escape closes the list (not the dialog); a hidden
 * live line says how many games were found and which one was picked. onNew(title): a title that is not
 * in the library was chosen. Nothing is created yet: it is added with the play, so Cancel leaves nothing.
 */
export function gamePicker(input, onPick, onUnpick = () => onPick(null), onNew = null) {
  let timer; let seq = 0; let active = -1;
  let results = [];
  let pickedTitle = null; // WEB-3: retyping the title un-picks the game, so Save never goes to the old one
  const box = document.createElement('div');
  box.className = 'list card gp-list';
  box.id = 'gp-list';
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', 'Games');
  box.hidden = true;
  const live = document.createElement('div');
  live.className = 'vh';
  live.setAttribute('aria-live', 'polite');
  input.after(box, live);
  Object.entries({ role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'gp-list', 'aria-autocomplete': 'list' }).forEach(([k, v]) => input.setAttribute(k, v));
  const opts = () => [...box.querySelectorAll('[role=option]')];
  const setActive = (i) => {
    const o = opts();
    active = o.length ? (i + o.length) % o.length : -1;
    o.forEach((x, j) => { x.classList.toggle('active', j === active); x.setAttribute('aria-selected', String(j === active)); });
    if (active >= 0) { input.setAttribute('aria-activedescendant', o[active].id); o[active].scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const open = (on) => {
    box.hidden = !on;
    input.setAttribute('aria-expanded', String(on));
    if (!on) setActive(-1);
  };
  const search = async () => {
    const q = input.value.trim();
    const my = ++seq;
    if (!q) { open(false); live.textContent = ''; return; }
    const r = await api(`/games?q=${encodeURIComponent(q)}&limit=8&sort=match&hidden=all&identify=true&close=true`);
    if (my !== seq) return;
    results = r.items;
    const exact=r.items.some(g=>g.title.toLowerCase()===q.toLowerCase());
    box.innerHTML = r.items.map((g, i) => `<button type="button" class="item gp-opt" role="option" id="gp-o-${i}" tabindex="-1" aria-selected="false" data-pick="${g.id}">${cover(g)}<span class="grow"><span class="ttl ellipsis">${esc(g.title)}</span><span class="sub">${esc(gameIdentity(g))}</span></span></button>`).join('')
      + (exact ? '' : `<button type="button" class="item gp-opt" role="option" id="gp-o-new" tabindex="-1" aria-selected="false" data-new="1"><span class="grow muted">${icon('plus', 'ic-inline')} Add “${esc(q)}” as a new game</span></button>`);
    open(true);
    active = -1;
    live.textContent = r.close ? `${plural(r.items.length, 'close match', 'close matches')}` : `${plural(r.items.length, 'game')} found`;
  };
  const pick = async (o) => {
    if (!box.contains(o) || box.hidden) return;
    clearTimeout(timer);
    const typed = input.value;
    const my = ++seq;
    const match = results.find(g => String(g.id) === o.dataset.pick);
    open(false);
    if (!o.dataset.pick && onNew) {
      pickedTitle = typed.trim();
      live.textContent = `${pickedTitle} will be added with this play`;
      onNew(pickedTitle);
      return;
    }
    const g = o.dataset.pick ? await api(`/games/${o.dataset.pick}`) : await api('/games', { method: 'POST', body: { title: input.value.trim() } });
    if (input.value !== typed || my !== seq || !input.isConnected) return;
    if (o.dataset.pick && (!match || match.title !== g.title || match.created_at !== g.created_at)) {
      throw new Error('This game changed. Search for it again.');
    }
    input.value = g.title;
    pickedTitle = g.title;
    open(false);
    live.textContent = `${g.title} picked`;
    onPick(g);
  };
  input.addEventListener('input', () => {
    seq++; open(false);
    if (pickedTitle != null && input.value.trim() !== pickedTitle.trim()) { pickedTitle = null; onUnpick(); }
    clearTimeout(timer); timer = setTimeout(() => search().catch(fail), 160); });
  input.addEventListener('keydown', async (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (box.hidden) { await search().catch(fail); if (box.hidden) return; }
      setActive(active < 0 && e.key === 'ArrowUp' ? -1 : active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' && !box.hidden) {
      e.preventDefault();
      const o = opts()[active];
      if (o) pick(o).catch(fail);
    } else if (e.key === 'Escape' && !box.hidden) {
      e.preventDefault(); // the list closes, the dialog stays
      open(false);
    }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (!box.contains(document.activeElement) && document.activeElement !== input) open(false); }, 150));
  // pointer: pick on press, so the input keeps focus
  box.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('click', (e) => { const o = e.target.closest('[role=option]'); if (o) pick(o).catch(fail); });
}

// A 500 may come before or after commit. Only offer a retry if a live,
// complete list for the submitted end time rules out this exact session.
async function absentAfterError(error, game, ended, minutes, note) {
  if (error?.status !== 500 || !error.data?.error) return false;
  const query = new URLSearchParams({
    game_id: game.id, source:'manual', kind:'all', include_excluded:'true',
    from: new Date(ended).toISOString(), to: new Date(ended).toISOString(),
  });
  const result = await api('/sessions?' + query, {live:true, opening:true}).catch(() => null);
  return Array.isArray(result?.items) && result.total === result.items.length &&
    result.items.every(s => s?.game_id === game.id && s.source === 'manual' &&
      Number.isFinite(s.ended_at) && Number.isFinite(s.minutes) &&
      (s.ended_at !== ended || s.minutes !== minutes || String(s.note ?? '').trim() !== note.trim()));
}

function localInput(t) {
  const d = new Date(t - new Date(t).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

/** "You already added 2h of Hades for this time …", from a preview that found it, or ''. */
function alreadyWords(preview, title) {
  const xs = preview?.already || [];
  if (!xs.length) return '';
  const minutes = xs.reduce((sum, x) => sum + x.minutes, 0);
  const day = fmtDate(xs[0].started_at);
  if (xs.length === 1 && xs[0].day_confirmed) return `You already added ${fmtMin(minutes)} of ${title} on ${day}. Adding this counts both.`;
  const when = xs.length === 1 ? ` (${day}, ${fmtTime(xs[0].started_at)} – ${fmtTime(xs[0].ended_at)})` : '';
  return `You already added ${fmtMin(minutes)} of ${title} for this time${when}. Adding this counts both.`;
}
/** The same before a form saves without a preview of its own. No answer is no warning: the save itself reports trouble. */
const loggedAlready = (body) => api('/sessions?dry_run=true', { method: 'POST', body }).then((p) => alreadyWords(p, body.expected_game?.title || 'this game'), () => '');

export function logSessionModal(game = null, onDone = rerender, { minutes = 60 } = {}) {
  let picked = game;
  const now = Date.now();
  modal({
    title: 'Add play: exact times',
    body: `<form class="stack" id="log-form">
      <div class="field"><label>Game</label>${game ? `<div class="row">${cover(game, '', 'width:34px')}<b class="grow">${esc(game.title)}</b></div>` : '<input class="input" id="gp" placeholder="Search your library or type a new title" autocomplete="off"><p class="tiny muted" id="log-new" aria-live="polite" hidden></p>'}</div>
      <div class="field"><label>Duration</label>
        <div class="row" data-duration><input class="input" type="number" inputmode="numeric" min="0" max="168" name="h" value="${Math.floor(minutes / 60)}" style="width:90px" aria-label="Duration, hours"> <span class="muted" aria-hidden="true">h</span>
        <input class="input" type="number" inputmode="numeric" min="0" max="59" name="m" value="${minutes % 60}" style="width:90px" aria-label="Duration, minutes"> <span class="muted" aria-hidden="true">m</span></div>
        <div class="chips" style="margin-top:0">${[15, 30, 60, 90, 120, 180].map((m) => `<button type="button" class="chip" data-quick="${m}">${fmtMin(m)}</button>`).join('')}</div>
      </div>
      <div class="field"><label>Ended at</label><input class="input" type="datetime-local" name="ended" value="${localInput(now)}"></div>
      <div class="field"><label>Note <span class="dim">(optional)</span></label><input class="input" name="note" maxlength="2000" placeholder="Beat the first boss…"></div>
      <p class="fx-warn" id="log-already" role="alert" hidden></p>
    </form>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="log-save">Save session</button>',
    autofocus: !game, // the search is what you came for, keyboard and all
    onMount(el, close) {
      const fresh = (title) => {
        picked = title ? { title, fresh: true } : null;
        const say = el.querySelector('#log-new');
        say.hidden = !title;
        say.textContent = title ? `“${title}” is new here. It’s added to your library when you save.` : '';
      };
      if (!game) gamePicker(el.querySelector('#gp'), (g) => { fresh(''); picked = g; }, () => fresh(''), fresh);
      let warned = ''; // the play a warning about logging it twice was shown for: saving again means it
      el.querySelector('#log-form').addEventListener('input', () => { warned = ''; el.querySelector('#log-already').hidden = true; el.querySelector('#log-save').textContent = 'Save session'; });
      el.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => {
        fieldProblem(el.querySelector('#log-form'));
        const m = Number(b.dataset.quick);
        el.querySelector('[name=h]').value = Math.floor(m / 60);
        el.querySelector('[name=m]').value = m % 60;
      }));
      durationField(el.querySelector('[data-duration]'), { max: 10080 });
      let saving = false; // a second click or Enter while the first save is out must not log it twice
      el.querySelector('#log-save').addEventListener('click', async (ev) => {
        const f = el.querySelector('#log-form');
        const minutes = Number(f.h.value || 0) * 60 + Number(f.m.value || 0);
        if (saving) return;
        if (!picked) return fieldProblem(f, el.querySelector('#gp'), 'Pick a game first');
        if (!minutes) return fieldProblem(f, f.h, 'Enter a duration');
        if (!f.h.validity.valid || !f.m.validity.valid || !Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
          return fieldProblem(f, f.m.validity.valid ? f.h : f.m, 'Use whole hours and 0–59 minutes, up to 7 days.');
        }
        const ended = new Date(f.ended.value).getTime();
        if (!Number.isFinite(ended) || ended > Date.now() + 60000) {
          return fieldProblem(f, f.ended, 'Choose when the session ended, up to now.');
        }
        const b = ev.currentTarget;
        saving = true;
        b.setAttribute('aria-busy', 'true');
        f.inert = true;
        const target = picked;
        const note = f.note.value;
        const current = sessionGuard();
        let r;
        try {
          if (target.fresh) {
            r = await api('/add-play', { method: 'POST', body: { title: target.title, sessions: [{ minutes, ended_at: ended, note }] } });
            if (!r?.game_id || r.session_ids?.length !== 1) throw new Error('Missing session receipt');
          } else {
            const body = { game_id: target.id, expected_game: expectedGame(target), minutes, ended_at: ended, note };
            const key = JSON.stringify([target.id, minutes, ended]);
            const already = warned === key ? null : await loggedAlready(body);
            if (!current() || !el.isConnected) return;
            if (already) {
              warned = key; saving = false;
              const say = el.querySelector('#log-already');
              say.textContent = already; say.hidden = false; say.scrollIntoView({ block: 'nearest' });
              b.textContent = 'Save anyway';
              return;
            }
            r = await api('/sessions', { method: 'POST', body });
            if (!r?.id || r.game_id !== target.id || r.minutes !== minutes) throw new Error('Missing session receipt');
          }
        } catch (e) {
          const absent = target.fresh ? false : await absentAfterError(e, target, ended, minutes, note);
          if (!current() || !el.isConnected) return;
          if (uncertainSave(e) && !absent) return reviewSave(el, close, b, 'sessions');
          saving = false;
          fail(e);
          return;
        } finally { f.inert = false; b.removeAttribute('aria-busy'); }
        close(); changeToast(r.change, onDone, `Logged ${fmtMin(minutes)} of ${target.title}`); onDone();
      });
    },
  });
}

/**
 * Add play: the sheet behind every +. One sentence ("2 hours of Hades last night", "Banjo-Kazooie
 * at release, summer, 100 hours") names the game, or you pick it; hours on one day are a session
 * (POST /sessions), play over a stretch of time is a playthrough (POST /games/:id/playthroughs).
 * The form (Add play: exact times) stays one tap away. `alt`: more links under it ([{ label, run }]).
 */
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** When a session read from a sentence ended: now, a time on its day (never after now), or none (its day). */
export function sessionEnd(p, now = Date.now()) {
  if (!p.end_at || !p.from) return null;
  const [y, m, d] = p.from.split('-').map(Number);
  if (p.end_at === 'now') return p.from === todayStr() ? now : null;
  const [h, mi] = p.end_at.split(':').map(Number);
  return Math.min(new Date(y, m - 1, d, h, mi).getTime(), now);
}
/** The likeliest title among words a sentence didn't use: the longest run, without its filler ("of Hades" -> "Hades"). */
const TITLE_LEAD = /^(?:(?:i|we|played|play|playing|of|some|more|a bit of|bit of)\s+)+/i;
const TITLE_TRAIL = /(?:\s+(?:and|of|on|at|for|with|in|the))+$/i;
// company and clock times are not part of a name ("hades with bob", "9:30 pm")
const TITLE_NOT = /\s+with\s+.*$|\b(?:at\s+)?\d{1,2}(?::\d{2})?\s*[ap]\.?m\b\.?|\b\d{1,2}:\d{2}\b/gi;
export function sentenceTitle(unused) {
  const runs = unused.map((x) => String(x).replace(TITLE_NOT, '').trim().replace(TITLE_LEAD, '').replace(TITLE_TRAIL, '').trim()).filter((x) => x.length >= 2 && /\p{L}/u.test(x));
  return runs.sort((a, b) => b.length - a.length)[0] || '';
}
/** A name typed all in small letters, as a title: "hollow knight silksong" is Hollow Knight Silksong. */
export const asTitle = (t) => (/\p{Lu}/u.test(t) ? t : t.replace(/[^\s]+/g, (w, i) => (i && /^(?:a|an|and|at|by|for|in|of|on|or|the|to|vs)$/.test(w) ? w : /^(?:ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv|xvi)$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))));
/** Where `phrase` stands in `text` as whole words (any case), as findGame reports a game: { start, end }, or null. */
function phraseAt(text, phrase) {
  const t = text.toLowerCase(); const w = phrase.toLowerCase().trim();
  const word = (ch) => !!ch && /[\p{L}\p{N}]/u.test(ch);
  for (let i = t.indexOf(w); w && i >= 0; i = t.indexOf(w, i + 1)) if (!word(t[i - 1]) && !word(t[i + w.length])) return { start: i, end: i + w.length };
  return null;
}

// Optional iPhone sheet. The page still owns authentication, the active library,
// its existing write contract and Undo. The app only gets display data.
function quickLog(game, onDone) {
  const bridge = window.vestigoApp;
  if (typeof bridge?.quickLog !== 'function' || state.needLogin || state.offline) return false;
  const session = sessionGuard();
  const usable = () => session() && !state.needLogin && !document.documentElement.classList.contains('read-only');
  const shown = new Map();
  const describe = (g) => {
    // A search may finish after a row is tapped. Swift can drop the
    // results, so never overwrite the identity behind an existing row.
    // A reused ID stays invalid until a fresh sheet opens.
    const previous = shown.get(g.id);
    const current = expectedGame(g);
    if (!shown.has(g.id)) shown.set(g.id, current);
    else if (previous && (previous.title !== current.title || previous.created_at !== current.created_at)) {
      shown.set(g.id, null);
    }
    const platforms = (g.platforms || []).filter(p => p !== 'manual' || g.platforms.length === 1);
    return { id: g.id, title: g.title, platform: g.manual_system || platforms.map(p => plat(p).label).join(' · '),
      time: g.minutes ? fmtMin(g.minutes) : '', favorite: !!g.favorite,
      ...(/^https:\/\//.test(g.cover_url || '') ? { cover: sized(g.cover_url, 128) } : {}) };
  };
  let closed = false;
  const expired = { error: 'Your library changed. Close this sheet and reopen Add play.', blocked: true };
  const uncertain = { error: 'Couldn’t confirm the save. Check Sessions before adding it again.', blocked: true };
  const perform = async (input) => {
    if (closed || !usable()) return expired;
    if (!game && input.action === 'remember') {
      closed = true;
      navigate('/librarian/remember');
      return { ok: true };
    }
    if (!game && input.action === 'new') {
      closed = true;
      try {
        const { addGameModal } = await import('./when.js');
        if (!usable()) return expired;
        await addGameModal({ title: String(input.query || '').trim().slice(0,300) });
        return { ok: true };
      } catch { closed = false; return { error: 'Couldn’t open Add a game.' }; }
    }
    if (input.action === 'more') {
      closed = true;
      addPlaySheet(game, { onDone, detailed: true });
      return { ok: true };
    }
    if (input.action === 'games') {
      const p = new URLSearchParams({ limit: '24', sort: 'recent', offset: String(input.offset || 0) });
      if (input.query) p.set('q', input.query);
      else if (input.group === 'playing') p.set('status', 'playing');
      else if (input.group === 'favorites') p.set('favorite', 'true');
      else if (input.group === 'recent') p.set('played', 'true');
      try {
        const r = await api(`/games?${p}`, { live: true });
        if (closed || !usable()) return expired;
        return { games: r.items.map(describe), total: r.total };
      } catch { return usable() ? { error: 'Couldn’t load games. Try again when your library is available.' } : expired; }
    }
    const { id, minutes, ended, note } = input;
    if (input.action !== 'save' || !shown.get(id) || (game && id !== game.id)) return expired;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080 || !Number.isSafeInteger(ended) || ended <= 0 || ended > Date.now() + 60000
        || typeof note !== 'string' || note.length > 2000) return { error: 'Check the duration, end time and note.' };
    // Latch before the first await. Losing the response to a POST does not
    // mean the session was not recorded. Never offer a blind retry.
    closed = true;
    let result;
    try {
      result = await api('/sessions', { method: 'POST', body: { game_id: id, expected_game: shown.get(id), minutes, ended_at: ended, note } });
    } catch (e) {
      if (!usable()) return expired;
      if (e.status === 409) return { error: e.message, blocked: true };
      if (e.status === 400 || e.status === 422) { closed = false; return { error: e.message }; }
      return uncertain;
    }
    if (!result?.id || !usable()) return uncertain;
    changeToast(result.change, onDone, `Logged ${fmtMin(minutes)} of ${shown.get(id).title}`);
    onDone();
    return { ok: true };
  };
  try { return bridge.quickLog(game ? describe(game) : null, perform) === true; }
  catch { return false; } // an older app can always use the existing form
}

// what was typed in Add play and not saved, by game (0: the sheet that asks for one), until the page is reloaded
const addDrafts = new Map();
const plainName = (t) => String(t).normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

export function addPlaySheet(game = null, { onDone = rerender, alt = [], detailed = false } = {}) {
  if (document.documentElement.classList.contains('read-only')) return null; // a read-only library: nothing to add to
  if (!detailed && !alt.length && quickLog(game, onDone)) return null;
  const id = 'add';
  let picked = game; let hint = game ? playthroughHints(game) : {};
  let byHand = !!game; // a game you picked (or this page's) is not changed by the sentence
  // Share a pending request only within this sheet. A later visit can have
  // different names after an import, a hide, a rename or a library switch.
  let namesP = null;
  const gameNames = () => (namesP ||= api('/games/names').then((r) => r.items).catch(() => { namesP = null; return null; }));
  let names = []; let found = null; let loading = false; let lookup = 0;
  let namesIn = false; // read at least once: until then no title in the sentence is known to be missing
  let namesDown = false; // the library's names could not be read (the server is out of reach)
  // words the sentence names that no title matches whole ("stardew", "witcher 3"): the games the
  // search palette finds for them (the same search, /games?q=), offered before "add as a new game"
  const near = new Map(); let nearHit = null;
  let alias = null; // { id, title, sure, phrase } or { choices, phrase }: "stardew" is Stardew Valley, once you said so
  let say = null;
  let newTitle = ''; // a title the sentence names that is not in the library yet ("Hades", on a new library)
  // a game that is not in the library is added together with its play, never before: Cancel leaves nothing
  let fresh = ''; // its name as the sentence has it
  let handNew = ''; // or as you typed it in the search
  const asked = new Map(); // "hollow knight silksong": 'same' (it is Hollow Knight) or 'new', once you said
  const newGame = () => (byHand ? handNew : found?.fresh ? found.title : '');
  const draftKey = game?.id ?? 0;
  const sessionBody = (p) => {
    const b = { ...(picked ? { game_id: picked.id, expected_game: expectedGame(picked) } : {}), minutes: Math.round(p.minutes) };
    const end = sessionEnd(p);
    if (end) b.ended_at = end; else b.date = p.from;
    if (p.status) b.status = p.status;
    return b;
  };
  const assumedWords = (mins) => (!hint.assumed || !mins ? '' : `The ${fmtMin(hint.assumed)} assumed from its achievements go: the game counts your ${fmtMin(mins)} instead.`);
  // a game you have not played yet (a wishlist or backlog game) is one tap away wherever the + opens
  const addOnly = { label: 'Add a game without play (wishlist, backlog)', run: (typed) => openAddGame({ title: typed || '' }) };
  const timed = { label: 'Playing it now? Start a timer', run: () => import('./timer.js').then((m) => (game ? m.startTimer(game) : m.startTimerSheet())).catch(fail) };
  const links = [{ label: 'Fill in a form instead', form: true }, ...alt, ...(game ? [] : [addOnly]), timed];
  return fixSheet({
    title: game ? `Add play: ${esc(game.title)}` : 'Add play',
    choices: [{
      id: 'add', label: '', cta: () => { const t = newGame(); return !t ? 'Add play' : t.length <= 18 ? `Add ${t} and play` : 'Add game and play'; },
      input: `<p class="small muted add-draft" hidden>What you typed is still here. <button type="button" class="link" data-fresh-start>Start over</button></p>${addSayField(id, game)}
        ${game ? '' : `<div class="field add-game"><label for="add-gp">Game</label><input class="input" id="add-gp" placeholder="Name it above, or search your library" autocomplete="off"><p class="tiny muted add-found" tabindex="-1" aria-live="polite" hidden></p></div>`}
        <p class="add-alt small">${links.map((l, i) => `<button type="button" class="link" data-alt="${i}">${esc(l.label)}</button>`).join('<span class="dim" aria-hidden="true"> · </span>')}</p>`,
      ready: () => !!(picked || newGame()) && !!say?.ready(),
      get waiting() {
        if (!say?.active()) return game ? 'Say how long you played, and when.' : 'Say what you played: the game, how long and when.';
        if (!picked && !newGame()) {
          if (!byHand && (found?.choices || found?.longer)) return 'Choose the game you played above, or search for it.';
          if (namesDown && !byHand) return state.runtime === 'ios'
            ? 'Couldn’t load your game list. Search below or try again in a moment.'
            : `Can’t reach your ${BRAND.name} server to find the game. Search for it below, or try again when the server answers.`;
          return loading ? 'Finding the game…' : nearHit ? `Which game? Did you mean ${esc(nearHit.title)}? Pick it above, or search for it.` : newTitle ? `Which game? Add “${esc(newTitle)}” as a new game above, or search for it.` : 'Which game? Name it in what you typed, or search for it below.';
        }
        return say.waiting();
      },
      mount(el, show) {
        const gp = el.querySelector('#add-gp');
        const note = el.querySelector('.add-found');
        const box = el.querySelector(`#${id}-say`);
        let copies = [];
        let copyRequest;
        const details = gameIdentity;
        const take = (g, how) => {
          picked = g; hint = g ? playthroughHints(g) : {};
          if (gp) gp.value = g ? g.title : '';
          if (note) {
            delete note.dataset.offer;
            note.hidden = how !== 'said' && how !== 'hand';
            note.textContent = how === 'hand' ? details(g) : 'Found in what you typed. Not it? Search for the game here.';
          }
          say.setGame(g, hint);
          show();
        };
        // what the sentence names but the library doesn't have: offered as a new game, one tap
        const offer = () => {
          if (!note || !gp) return;
          if (!byHand && (found?.choices || found?.longer)) { nearHit = null; newTitle = ''; return; }
          if (!byHand && found?.fresh) { nearHit = null; newTitle = ''; freshNote(found.title); return; }
          // (with the library out of reach, a game you have would be offered as new: nothing is offered)
          newTitle = picked || byHand || loading || namesDown || !namesIn ? '' : sentenceTitle(say?.unused() || []);
          const hits = newTitle ? near.get(newTitle.toLowerCase()) : null;
          if (newTitle && !hits) lookNear(newTitle);
          nearHit = hits?.[0] || null;
          if (!newTitle) { if (note.dataset.offer) { note.hidden = true; delete note.dataset.offer; } return; }
          const key = `${newTitle}\u0001${hits ? nearHit?.id ?? '' : '…'}`;
          if (note.dataset.offer === key && !note.hidden) return; // (redrawn, a tap on it would be lost)
          // the very name, only not where the sentence reader looks for one ("beat hades yesterday")
          if (nearHit && plainName(nearHit.title) === plainName(newTitle)) { useNear(); return; }
          // nothing like it here: it is added with the play, and the button says so
          if (hits && !nearHit) { fresh = newTitle; delete note.dataset.offer; say.redo(); return; }
          note.dataset.offer = key;
          note.hidden = false;
          note.innerHTML = !hits ? `Looking for “${esc(newTitle)}” in your library…`
            : `Did you mean <button type="button" class="link" data-near="${nearHit.id}">${esc(nearHit.title)}</button>? Or <button type="button" class="link" data-add-new>add “${esc(asTitle(newTitle))}” as a new game</button>.`;
        };
        // that game, named by these words: marked in the sentence as a title found there is
        const useNear = () => {
          // (two editions of one name: which of them is asked, as for a title the sentence names whole)
          const twins = near.get(newTitle.toLowerCase()).filter((g) => plainName(g.title) === plainName(nearHit.title)).map((g) => ({ id: g.id, title: g.title }));
          alias = { ...(twins.length > 1 ? { choices: twins } : { id: nearHit.id, title: nearHit.title, sure: true }), phrase: newTitle };
          delete note.dataset.offer;
          say.redo(); follow();
        };
        const freshNote = (title) => {
          note.dataset.offer = 'fresh';
          note.hidden = false;
          note.textContent = `“${title}” isn’t in your library yet. It’s added together with this play. Not it? Search for the game here.`;
        };
        // a tap here must not blur the sentence first: the sheet reflows when its box loses focus
        // (the hint comes back), and the tap would land on whatever moved under it
        for (const x of [note, el.querySelector('.add-alt')]) x?.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
        // the palette's search, for the words: the whole run, then its longest word ("witcher" of "witcher pc")
        const lookNear = (term) => {
          const k = term.toLowerCase();
          if (near.has(k) || near.has(`?${k}`)) return;
          near.set(`?${k}`, true);
          const find = (q) => api(`/games?${new URLSearchParams({ q, limit: '3', hidden: 'all', sort: 'match', close: 'true' })}`).then((r) => r.items, () => []);
          const word = term.split(/\s+/).filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)[0];
          find(term).then((xs) => (xs.length || !word || word === term ? xs : find(word))).then((xs) => {
            near.set(k, xs);
            if (!el.isConnected) return;
            if (found?.longer) follow(); else { offer(); show(); }
          });
        };
        note?.addEventListener('click', async (e) => {
          const copy = e.target.closest('[data-edition]');
          if (copy) {
            const g = copies.find(item => String(item.id) === copy.dataset.edition);
            if (!byHand && g && found?.choices?.some(c => c.id === g.id)) {
              byHand = true;
              take(g, 'hand');
              note.focus({ preventScroll: true });
            }
            return;
          }
          // "hollow knight silksong": the game you have, or another one
          const which = e.target.closest('[data-longer]');
          if (which && found?.longer) {
            const { phrase } = found.longer;
            asked.set(phrase.toLowerCase(), which.dataset.longer === 'new' ? 'new' : 'same');
            const other = which.dataset.longer !== 'new' && (near.get(phrase.toLowerCase()) || []).find((g) => String(g.id) === which.dataset.longer);
            if (other && other.id !== found.id) alias = { id: other.id, title: other.title, sure: true, phrase };
            delete note.dataset.offer;
            say.redo(); follow();
            return;
          }
          if (e.target.closest('[data-near]') && nearHit && newTitle) { useNear(); return; }
          if (!e.target.closest('[data-add-new]') || !newTitle) return;
          fresh = newTitle; delete note.dataset.offer;
          say.redo();
        });
        // (before the sentence is read again: a name still being typed, "Stardew" of Stardew Valley, is not kept as new)
        el.addEventListener('input', (e) => { if (e.target === box) fresh = ''; }, true);
        say = mountSay(el, id, game, hint, () => { offer(); show(); }, {
          ctx: { nowDefault: true },
          ready: () => { if (gp && el.isConnected && box.value.trim()) follow(); },
          nothing: 'how long or when in that. Try “2 hours last night” or “30 minutes today”, or use the form.',
          // the game the sentence names: highlighted, and its words not read as when or where
          pre: (text) => {
            const at = (phrase) => (phrase ? phraseAt(text, phrase) : null);
            const newAt = at(fresh) || [...asked].filter(([, v]) => v === 'new').map(([k]) => at(k)).find(Boolean);
            const same = alias && at(alias.phrase);
            found = newAt ? { fresh: true, title: asTitle(text.slice(newAt.start, newAt.end)), ...newAt }
              : same ? { ...alias, ...same } : findGame(text, names);
            const use = found && (!byHand || (picked && (found.id === picked.id || found.choices?.some(c => c.id === picked.id))));
            if (!use) return null;
            return { text: text.slice(0, found.start) + ' '.repeat(found.end - found.start) + text.slice(found.end), marks: [{ start: found.start, end: found.end, kind: 'game' }] };
          },
          // words left beside the title may make it another game's name: asked, never assumed
          read: (r, text) => {
            if (!found?.id || found.sure || byHand) return;
            const longer = longerTitle(text, found, r.marks);
            if (longer && asked.get(longer.phrase.toLowerCase()) !== 'same') found.longer = longer;
          },
        });
        const follow = async () => {
          // Even an empty sentence or a manually typed title supersedes a
          // pending game. Do not let a late match overwrite a newer choice.
          const my = ++lookup;
          loading = false;
          if (byHand) return;
          if (!box.value.trim()) found = null;
          if (!found) {
            if (/^(?:editions|fresh|longer:)/.test(note.dataset.offer || '')) { note.hidden = true; delete note.dataset.offer; }
            if (picked) take(null); else show();
            return;
          }
          if (found.fresh) { if (picked) take(null); else show(); freshNote(found.title); return; }
          if (found.longer) {
            const { phrase } = found.longer;
            const hits = near.get(phrase.toLowerCase());
            if (picked) take(null); else show();
            if (!hits) lookNear(phrase);
            const others = (hits || []).filter((g) => g.id !== found.id).slice(0, 2);
            const key = `longer:${phrase}:${others.map((g) => g.id)}`;
            if (note.dataset.offer === key && !note.hidden) return;
            note.dataset.offer = key;
            note.hidden = false;
            const pickOf = (value, title, detail) => `<button type="button" class="btn" data-longer="${value}"><b>${esc(title)}</b><span>${detail}</span></button>`;
            note.innerHTML = 'Which game did you play?' + pickOf(found.id, found.title, 'In your library')
              + others.map((g) => pickOf(g.id, g.title, 'In your library')).join('')
              + pickOf('new', asTitle(phrase), 'A different game. Add it with this play.');
            note.scrollIntoView({ block: 'nearest' });
            return;
          }
          if (found.choices) {
            const matches = found.choices;
            const key = matches.map(c => c.id).join(',');
            if (picked) take(null);
            // Reuse the request while the user continues typing the duration.
            if (copyRequest?.key !== key) {
              const rows = Promise.all(matches.slice(0, 6).map(c => api(`/games/${c.id}`)));
              copyRequest = { key, rows };
            }
            copies = [];
            note.dataset.offer = 'editions';
            note.hidden = false;
            note.textContent = 'Finding matching games…';
            show();
            try {
              const rows = await copyRequest.rows;
              if (my !== lookup || !el.isConnected || byHand) return;
              if (rows.some((g, i) => g.id !== matches[i].id || g.title !== matches[i].title || g.hidden)) throw new Error();
              copies = rows;
              note.innerHTML = 'Which game did you play?' + rows.map(g =>
                `<button type="button" class="btn" data-edition="${g.id}"><b>${esc(g.title)}</b><span>${esc(details(g))}</span></button>`
              ).join('') + (matches.length > rows.length ? 'Search above for another copy.' : '');
            } catch {
              if (my !== lookup || !el.isConnected || byHand) return;
              copyRequest = null;
              note.textContent = 'Couldn’t confirm these games. Search above to pick a copy.';
            }
            return;
          }
          if (found.id === picked?.id) return;
          const target = found;
          loading = true;
          if (picked) take(null);
          show();
          try {
            const g = await api(`/games/${target.id}`);
            if (my !== lookup || !el.isConnected || byHand) return;
            if (g.title !== target.title) throw new Error('This game changed. Search for it again.');
            loading = false;
            take(g, 'said');
          } catch (e) {
            if (my !== lookup || !el.isConnected || byHand) return;
            loading = false;
            fail(e); show();
          }
        };
        let retry = null;
        const readNames = () => gameNames().then((xs) => {
          namesDown = !xs; names = xs || []; namesIn ||= !!xs;
          if (el.isConnected && box.value.trim()) { say.redo(); follow(); }
          show();
          // out of reach: asked again every few seconds while the sheet is open, not only as you type
          // (a keystroke while the failing request was still out shared its answer)
          clearTimeout(retry);
          if (namesDown && el.isConnected) retry = setTimeout(() => { if (el.isConnected && namesDown) readNames(); }, 3000);
        });
        box.dataset.kept = ''; // (closing the sheet doesn't lose it, so it doesn't ask)
        let offering = null;
        box.addEventListener('input', () => {
          addDrafts.set(draftKey, box.value);
          if (namesDown) readNames(); else follow(); // (out of reach: asked again as you type)
          // The preview just asked for takes the place of the one waiting for a pause in the typing, and
          // the offer of a new game goes with it. The offer still waits for that pause, on its own.
          clearTimeout(offering);
          offering = setTimeout(() => {
            if (!el.isConnected) return;
            const was = newTitle;
            offer();
            if (newTitle !== was && !picked && !newGame()) show();
          }, 350);
        });
        const again = el.querySelector('.add-draft');
        if (addDrafts.get(draftKey)?.trim()) {
          box.value = addDrafts.get(draftKey);
          again.hidden = false;
          say.redo();
          again.querySelector('button').addEventListener('click', () => {
            again.hidden = true;
            box.value = '';
            box.dispatchEvent(new Event('input', { bubbles: true }));
            box.focus();
          });
        }
        // Cancel means it; a tap outside, Escape or Back may not
        el.querySelector('.mf [data-close]')?.addEventListener('click', () => addDrafts.delete(draftKey));
        readNames();
        if (gp) {
          gamePicker(gp, (g) => { byHand = true; handNew = ''; take(g, 'hand'); }, () => {}, (title) => {
            byHand = true; picked = null; handNew = title;
            say.setGame(null, {});
            freshNote(title); show();
          });
          // Editing a suggested title must also unpick an automatic match.
          // Preserve the text being typed. Only clearing it hands control back.
          gp.addEventListener('input', () => {
            lookup++; loading = false;
            byHand = !!gp.value.trim();
            picked = null; handNew = '';
            if (note) { note.hidden = true; delete note.dataset.offer; }
            say.setGame(null, {});
            if (!byHand) follow();
            show();
          });
        }
        el.querySelector('.add-alt').addEventListener('click', (e) => {
          const b = e.target.closest('[data-alt]');
          if (!b) return;
          const l = links[Number(b.dataset.alt)];
          el.querySelector('.mh [data-close]').click();
          const typed = picked ? '' : (gp?.value || '').trim();
          setTimeout(() => (l.form ? logSessionModal(picked, onDone) : l.run(typed)), 0);
        });
      },
      same: {
        yes: (entry) => { const g = picked; addDrafts.delete(draftKey); import('./when.js').then((m) => m.whenDialog(entry, { game: g, onDone })).catch(fail); },
        no: () => say.separate(),
      },
      request: async (dry) => {
        const { sessions, plays } = say.split();
        const ptMins = plays.reduce((a, p) => a + (p.minutes || 0), 0);
        const combined = sessions.length > 1 || (sessions.length && plays.length);
        const history = plays.length ? say.body(false) : null;
        const title = newGame();
        if (title) {
          const request = fixCall('/add-play', { body: { title, sessions: sessions.map(sessionBody), plays: history ? (history.plays || [history]) : [] } });
          if (dry) {
            const r = await request(true);
            return say.warn() ? { ...r, warn: esc(say.warn()) } : r;
          }
          await say.saveEras();
          try {
            const result = await request(false);
            if (!result?.game_id || result.session_ids?.length !== sessions.length || result.playthrough_ids?.length !== plays.length || !result.change?.id) throw new Error('Missing play receipt');
            addDrafts.delete(draftKey);
            return result;
          } catch (err) {
            if (uncertainSave(err)) throw Object.assign(new Error('Check recent fixes before adding again.'), { checkPlay:true });
            throw err;
          }
        }
        // Freeze the selected game and every row before awaiting a write.
        const id = picked.id;
        const expected_game = expectedGame(picked);
        const path = combined ? `/games/${id}/add-play` : history ? `/games/${id}/playthroughs` : '/sessions';
        const body = combined ? {
          expected_game, sessions:sessions.map(sessionBody),
          plays:history ? (history.plays || [history]) : [],
        } : history ? {...history, expected_game} : sessionBody(sessions[0]);
        const request = fixCall(path, {body});
        if (dry) {
          const r = await request(true);
          const warn = [say.warn(), alreadyWords(r, picked.title), combined ? 'These plays will save together. You can undo them in one step.' : '', assumedWords(ptMins)].filter(Boolean).join(' ');
          return warn ? { ...r, warn: esc(warn) } : r;
        }
        await say.saveEras();
        try {
          const result = await request(false);
          if (combined) {
            if (result?.game_id !== id || result?.session_ids?.length !== sessions.length ||
                result?.playthrough_ids?.length !== plays.length || !result.change?.id) throw new Error('Missing combined receipt');
          } else {
            if (history ? !result?.playthrough_id : (!result?.id || result.game_id !== id || result.minutes !== body.minutes))
              throw new Error('Missing play receipt');
          }
          addDrafts.delete(draftKey);
          return result;
        } catch (err) {
          if (uncertainSave(err)) {
            throw Object.assign(new Error('Check recent fixes before adding again.'), { checkPlay:true });
          }
          throw err;
        }
      },
    }],
    onDone,
    autofocus: true, // the sentence is what you came for, phone keyboard and all
  });
}

/** Log a deleted manual session again: same game, start, end, minutes, note, and history or not. */
export async function restoreSession(s) {
  const n = await api('/sessions', { method: 'POST', body: { game_id: s.game_id, expected_game: s.title ? { title: s.title } : undefined, minutes: s.minutes, ...(s.day_confirmed ? { date: dayKey(s.window_start) } : { started_at: s.started_at, ended_at: s.ended_at }), note: s.note || '' } });
  if (s.kind === 'baseline') await api(`/sessions/${n.id}`, { method: 'PATCH', body: { kind: 'baseline' } });
  return n;
}

/** `remove`: straight to the question the sheet's Delete asks (a row's swipe action in the iOS app). */
async function editSessionModal(id, onDone = rerender, { remove: removing = false } = {}) {
  const wanted = stillWanted();
  let s;
  try { s = await api(`/sessions/${id}`); } catch (e) { return fail(e); }
  if (!wanted()) return;
  const explain = error => ({
    'minutes do not fit between started_at and ended_at': 'Choose a longer time range or reduce the minutes played.',
    'minutes must be between 1 and 10080': 'Enter between 1 and 10,080 minutes.',
    'Session not found': 'This session was removed. Close the editor and reopen Sessions.'
  })[error.message] || error.message;
  const path = `/sessions/${s.id}` + (s.version ? '?if_version=' + encodeURIComponent(s.version) : '');
  // the history of a synced game is like a synced session: it can only leave the charts
  const local = s.source !== 'sync' && !(s.source === 'inferred' && s.account_id);
  const dayAlone = local && s.day_confirmed;
  const linkedImport = s.source === 'import' && s.account_id != null;
  // pre-tracking history keeps its minutes and is never counted as tracked play
  const inferred = s.source === 'inferred';
  const askRemove = () => fixSheet({
    title: local ? `Delete this ${fmtMin(s.minutes)} session?` : `Take this ${fmtMin(s.minutes)} out of charts?`,
    lead: linkedImport ? `${esc(s.title)}, ${esc(sessionWhen(s))}. This deletes the imported session and its note. Your account still counts these minutes. They return to the game’s play history.`
      : local ? `${esc(s.title)}, ${esc(sessionWhen(s))}. Its minutes leave the game and your totals.`
      : `${esc(s.title)}, ${esc(sessionWhen(s))}. ${esc(plat(s.platform).label)} still reports these hours, so they stay in your lifetime total; they come off days, weeks and streaks.`,
    choices: [{ id: 'del', danger: local, label: '', cta: local ? 'Delete session' : 'Take out of charts', request: fixCall(path, { method: 'DELETE' }) }],
    onDone,
  });
  if (removing) return askRemove();
  const counts = (v, label, desc) => `<label class="fx-choice"><input type="radio" class="sr-only" name="count" value="${v}" ${s.kind === v || (v === 'play' && s.kind !== 'baseline') ? 'checked' : ''}><span class="fx-radio" aria-hidden="true"></span><span class="grow"><span class="fx-label">${label}</span><span class="fx-desc">${desc}</span></span></label>`;
  const m = modal({
    title: esc(s.title),
    cls: 'fx-sheet',
    body: `<div class="row wrap">${platTag(s.platform)} ${manualTwice(s) ? '' : sourceBadge(s)} ${!local && !inferred && s.window_start && !s.precise ? '' /* the sentence below gives its exact window: no rounded one beside it */ : `<span class="muted small">${esc(sessionWhen(s))}</span>`}</div>
      ${s.achievements?.count && shows('achievements') ? `<div class="ach-sess"><h3 class="small">${plural(s.achievements.count, 'achievement')} unlocked during this session</h3><div class="list">${s.achievements.items.map((x) => `<div class="item ach-row">${achIcon(x, { size: 32 })}<div class="grow"><div class="ttl ellipsis">${esc(x.name || 'Achievement')}</div><div class="sub">${fmtTime(x.unlocked_at)}${x.points ? ` · ${x.points}G` : ''}${x.grade ? ` · ${esc(x.grade)}` : ''}</div></div>${rarityText(x)}</div>`).join('')}</div></div>` : ''}
      ${!local ? `<p class="fx-lead">${icon('info', 'ic-inline')} ${s.source === 'inferred'
        ? `History from before tracking: its <b>${fmtMin(s.minutes)}</b> are part of the ${esc(plat(s.platform).label)} total, so they can't be changed here. You can only take them out of the charts.`
        : s.day_confirmed ? `You put <b>${exactPlaytime(s.minutes)}</b> on ${fmtDate(s.window_start)}. You can leave the time blank. To choose days again, undo this change in <a class="link" href="/librarian/fixes" data-link data-close>Recent fixes</a>.`
        : s.steam_days ? `Steam counted <b>${exactPlaytime(s.steam_days.minutes)}</b> between checks. ${s.steam_days.parts > 1 ? `${BRAND.name} split it into two estimated sessions. This one accounts for ` + exactPlaytime(s.minutes) + '.' : 'The time is an estimate.'}`
        : estimatedClock(s) ? `<b>Estimated time.</b> The hours come from the platform. ${esc(plat(s.platform).label)} counted ${exactPlaytime(s.minutes)}, possibly across several sessions. You can correct when you played without changing that total.`
        : `${esc(plat(s.platform).label)} reported <b>${fmtMin(s.minutes)}</b> played between ${fmtDate(s.window_start)} ${fmtTime(s.window_start)} and ${fmtDate(s.window_end)} ${fmtTime(s.window_end)}. The hours come from the platform; you can pin the exact time.`}</p>` : ''}
      ${s.steam_days ? `<div class="steam-estimate"><b>Estimated play by day</b>${steamDistribution(s.steam_days)}
        <button type="button" class="btn" id="s-days">Choose days without times</button>
        <p class="small muted" id="s-dirty" hidden>Save or cancel your edits before choosing days.</p></div>` : ''}
      ${s.source === 'sync' ? '<p class="small muted">Choose a start time and we’ll fill in the end using the reported playtime. You can adjust it for breaks.</p>'
        : dayAlone ? '<p class="small muted">You gave the day and no time. If you know when you started, add it and we’ll fill in the end.</p>' : ''}
      ${linkedImport ? '<p class="small muted">Your account already counts this play. Editing the session changes when those minutes appear, while your lifetime total stays the same.</p>' : ''}
      ${local && !inferred ? `<div class="field" data-duration><label for="session-minutes">Minutes</label><input id="session-minutes" class="input" type="number" inputmode="numeric" name="minutes" value="${s.minutes}" min="1"></div>` : ''}
      <div class="grid grid-2">
        <div class="field"><label for="session-started">Started</label><input id="session-started" class="input" type="datetime-local" name="started" value="${s.started_at ? localInput(s.started_at) : ''}"></div>
        <div class="field"><label for="session-ended">Ended</label><input id="session-ended" class="input" type="datetime-local" name="ended" value="${s.ended_at ? localInput(s.ended_at) : ''}"></div>
      </div>
      <div class="field"><label for="session-note">Note</label><input id="session-note" class="input" name="note" maxlength="2000" value="${esc(s.note || '')}"></div>
      ${!inferred ? `<div class="fx-choices" role="radiogroup" aria-label="How it counts">
        ${counts('play', 'Counts everywhere', 'In this game, your lifetime total, and on its day in charts and streaks.')}
        ${counts('baseline', 'Lifetime total only', 'Keeps the hours in the game and your lifetime total, but off days, weeks and streaks. For play that didn’t happen when it says.')}</div>` : ''}
      <section class="fx-preview" aria-live="polite" aria-label="What changes"><h3>What changes</h3><div class="fx-body"><p class="fx-note">Change something above to see what it does.</p></div></section>`,
    foot: `<button class="btn danger" id="s-del">${icon('trash')}${local ? 'Delete' : 'Take out of charts'}</button><span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="s-save">Save</button>`,
    onMount(el, close) {
      const v = (n) => el.querySelector(`[name=${n}]`);
      durationField(el.querySelector('[data-duration]'), { max: 10080 });
      if (s.source === 'sync' || dayAlone) {
        let endEdited = false;
        v('ended').addEventListener('input', () => { endEdited = true; });
        v('started').addEventListener('input', () => {
          if (endEdited || !v('started').value) return;
          const start = new Date(v('started').value).getTime();
          if (!Number.isFinite(start)) return;
          v('ended').value = v('started').value === v('started').defaultValue
            ? v('ended').defaultValue : localInput(start + (Number(v('minutes')?.value) || s.minutes) * 60000);
        });
      }
      const body = () => {
        const b = {};
        if (v('note').value !== v('note').defaultValue) b.note = v('note').value;
        // kind only when the choice changed (history has none)
        const k = el.querySelector('[name=count]:checked');
        if (k && !k.defaultChecked) b.kind = k.value;
        // only times you changed: unchanged ones let new minutes move the start
        if (v('started').value && v('started').value !== v('started').defaultValue) b.started_at = new Date(v('started').value).getTime();
        if (v('ended').value && v('ended').value !== v('ended').defaultValue) b.ended_at = new Date(v('ended').value).getTime();
        if (local && !inferred && Number(v('minutes').value) !== s.minutes) b.minutes = Number(v('minutes').value);
        return b;
      };
      const out = el.querySelector('.fx-body');
      // a time that was there and was cleared: a session keeps its times, so it is said, not silently kept
      const cleared = () => ['started', 'ended'].filter((n) => v(n).defaultValue && !v(n).value);
      const clearedNote = (xs) => `<p class="fx-warn">${icon('info', 'ic-inline')}${xs.length > 1 ? 'Started and Ended' : xs[0] === 'started' ? 'Started' : 'Ended'} can’t be left empty: a session keeps its times. Pick a new time, or Cancel to leave ${xs.length > 1 ? 'them' : 'it'} as ${xs.length > 1 ? 'they were' : 'it was'}.</p>`;
      let seq = 0; let t;
      const save = el.querySelector('#s-save');
      // a wrong day in one of the two boxes: 2h of play that starts Monday and ends Friday
      const longStretch = () => {
        const [a, z] = ['started', 'ended'].map((n) => new Date(v(n).value).getTime());
        const changed = ['started', 'ended'].some((n) => v(n).value !== v(n).defaultValue);
        const minutes = local && !inferred ? Number(v('minutes').value) : s.minutes;
        return changed && z - a > 24 * 3600e3 && minutes * 60e3 < (z - a) / 2
          ? `<p class="fx-warn" role="alert">${icon('info', 'ic-inline')}That is ${Math.round((z - a) / 864e4) / 10} days from start to end, for ${fmtMin(minutes)} of play. Check the two dates, or choose Save anyway.</p>` : '';
      };
      const calm = () => { delete save.dataset.anyway; save.textContent = 'Save'; };
      const preview = () => {
        clearTimeout(t);
        ++seq;
        calm();
        if (save.disabled) return;
        t = setTimeout(async () => {
          if (cleared().length) { ++seq; out.innerHTML = clearedNote(cleared()); return; }
          const b = body(); const my = ++seq;
          if (!Object.keys(b).length) { out.innerHTML = '<p class="fx-note">Change something above to see what it does.</p>'; return; }
          if (Object.keys(b).every((k) => k === 'note')) { out.innerHTML = `<p class="fx-note">${icon('check', 'ic-inline')}Only the note changes.</p>`; return; }
          try {
            const p = await fixCall(path, { method: 'PATCH', body: b })(true);
            if (my === seq && el.isConnected) out.innerHTML = longStretch() + effectHtml(p.effect, p.kind);
          } catch (e) { if (my === seq && el.isConnected) out.innerHTML = `<p class="fx-warn">${icon('info', 'ic-inline')}${esc(explain(e))}</p>`; }
        }, 250);
      };
      el.addEventListener('input', preview);
      el.addEventListener('change', preview);
      const days = el.querySelector('#s-days');
      if (days) {
        const dirty = () => {
          days.disabled = !!(Object.keys(body()).length || cleared().length);
          el.querySelector('#s-dirty').hidden = !days.disabled;
          return days.disabled;
        };
        el.addEventListener('input', dirty);
        el.addEventListener('change', dirty);
        days.addEventListener('click', () => {
          if (dirty() || save.disabled) return;
          clearTimeout(t);
          ++seq;
          close();
          steamDaysSheet(s.steam_days, onDone);
        });
      }
      const remove = el.querySelector('#s-del');
      save.addEventListener('click', async () => {
        if (save.disabled) return;
        const gone = cleared();
        if (gone.length) { clearTimeout(t); ++seq; out.innerHTML = clearedNote(gone); v(gone[0]).focus(); return; }
        const b = body();
        if (!Object.keys(b).length) { close(); return; }
        const stretch = longStretch();
        if (stretch && !save.dataset.anyway) {
          clearTimeout(t); ++seq;
          out.innerHTML = stretch;
          out.scrollIntoView({ block: 'nearest' });
          save.dataset.anyway = '1';
          save.textContent = 'Save anyway';
          return;
        }
        clearTimeout(t);
        ++seq;
        save.disabled = remove.disabled = true;
        const fields = el.querySelector('.mb');
        fields.inert = true;
        let r;
        try {
          r = await api(path, { method: 'PATCH', body: b });
          if (r?.id !== s.id || r.game_id !== s.game_id || r.entry_id !== s.entry_id || !r.change?.id) throw new Error('Missing session receipt');
        } catch (e) {
          fields.inert = false;
          if (uncertainSave(e)) { reviewSave(el, close, save, 'sessions', 0, { game_id: s.game_id, kind: b.kind || s.kind }); return; }
          const stale = e.status === 409 || e.status === 404;
          save.disabled = remove.disabled = stale;
          out.innerHTML = `<p role="alert" class="fx-warn">${esc(explain(e))}</p>`;
          out.scrollIntoView({ block: 'nearest' });
          if (stale) el.querySelector('[data-close]')?.focus();
          return;
        }
        close();
        changeToast(r.change, onDone, b.kind === 'baseline' ? 'Kept in your lifetime total only' : b.kind === 'play' ? 'Counts everywhere again' : 'Session updated');
        onDone();
      });
      remove.addEventListener('click', () => { close(); askRemove(); });
    },
  });
  return m;
}

export function bindSessionEdits(root, onDone) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit-session], [data-remove-session]');
    if (b) editSessionModal(b.dataset.editSession || b.dataset.removeSession, onDone, { remove: !b.dataset.editSession });
  });
}

// ---------- time ----------
export const H = 3600e3;
export const D = 24 * H;

export const dayKey = (t) => { const x = new Date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

// ---------- settings ----------
export async function saveSettings(patch) {
  const r = await api('/settings', { method: 'PUT', body: patch });
  state.settings = { ...state.settings, ...r };
  applyTheme(state.settings);
  return r;
}

// ---------- told in parts ----------
/**
 * Text the server tells in parts (a legend's chapters, Insights' findings) as HTML: plain text,
 * { g: game id, t: title } a game, { d: 'YYYY-MM-DD', p: day|month|year } a date as exact as it is
 * known, { b: text } a figure, { l: href, t: text } a link.
 */
export function prose(parts) {
  const at = (k) => new Date(`${k}T12:00`).getTime();
  return parts.map((p) => {
    if (typeof p === 'string') return esc(p);
    if (p.g) return `<a class="link" href="/game/${p.g}" data-link>${esc(p.t)}</a>`;
    if (p.l) return `<a class="link" href="${esc(p.l)}" data-link>${esc(p.t)}</a>`;
    if (p.d) return `<span class="whole">${esc(p.p === 'day' ? fmtDate(at(p.d), { year: 'numeric', month: 'long', day: 'numeric' }) : p.p === 'month' ? fmtDate(at(p.d), { month: 'long', year: 'numeric' }) : p.d.slice(0, 4))}</span>`;
    if (p.b) return `<b>${esc(p.b)}</b>`;
    return '';
  }).join('');
}

/** A game's own cover, large and out of focus, as the light behind a card about it (none without art: the card is tinted by --ph-h). */
export const artGlow = (g) => (g.cover_url ? `<span class="art-glow" aria-hidden="true" style="background-image:url('${esc(cssUrl(sized(g.cover_url)))}')"></span>` : '');

/**
 * A Share button for one part of a page (the trophy case plaque, Year in review): inside the iOS app
 * it opens the share sheet with a picture of `selector` (window.vestigoApp.share). In a browser,
 * with `card` (see sharecard.js), a picture drawn for sharing: the share sheet where the browser can
 * share files, else it is saved (a desktop browser). Without a card: the text and a link where the
 * browser can share. Wire it with bindShare(view).
 */
export function shareButton(selector, title, text, card = null) {
  if (!window.vestigoApp?.share && !navigator.share && !card) return '';
  return `<button class="btn ghost sm" data-share="${esc(selector)}" data-share-title="${esc(title)}" data-share-text="${esc(text)}"${card ? ` data-share-card="${esc(JSON.stringify(card))}"` : ''}>${icon('share')}Share</button>`;
}

export function bindShare(view) {
  view.querySelectorAll('[data-share]').forEach((b) => b.addEventListener('click', async () => {
    const { share: selector, shareTitle: title, shareText: text, shareCard } = b.dataset;
    b.disabled = true;
    try { await share({ title, text, selector, card: shareCard ? JSON.parse(shareCard) : null, from: b }); } catch (e) { fail(e); } finally { b.disabled = false; }
  }));
}

const accentHex = () => {
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return /^#[0-9a-f]{6}$/i.test(accent) ? accent : BRAND.accent;
};
const drawn = async (card) => (await import('../sharecard.js')).drawShareCard(card, { accent: accentHex() });
/** A picture's bytes as the app takes them. */
const base64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/**
 * The share sheet with `text` and a picture: `card` drawn (sharecard.js), else in the app the part of the page
 * `selector` picks. `from`: the button it was asked for with (an iPad's sheet points at it). A browser that
 * can't share a picture saves it.
 */
export async function share({ title, text, selector = '', card = null, from = null }) {
  const app = window.vestigoApp;
  if (app?.share) {
    // (an app from before 1.3 takes no picture: it makes its own of the page)
    const image = card && app.sharesPictures ? await drawn(card).then(base64).catch(() => '') : '';
    const r = from?.isConnected ? from.getBoundingClientRect() : null;
    app.share({ selector: image ? '' : selector, title, text, ...(image ? { image } : {}), ...(r?.width ? { rect: { x: r.left, y: r.top, width: r.width, height: r.height } } : {}) });
    return;
  }
  if (!card) { await navigator.share?.({ title, text, url: location.href }).catch(() => {}); return; }
  const blob = await drawn(card);
  const name = `${title.replace(/[^\w\s-]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'vestigo'}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title, text }).catch((e) => { if (e?.name !== 'AbortError') throw e; });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast(`Saved ${name}: a picture to post or send`);
}

/** A game to share (GET /games/:id): your hours with it, never the address of your server. */
export function shareGame(g, from = null) {
  const minutes = g.summary?.total_minutes || 0;
  const time = fmtMin(minutes);
  const ach = shows('achievements') && g.achievements?.total ? g.achievements : null;
  const text = minutes ? `${g.title}: ${time} played, tracked with ${BRAND.name}.` : g.title;
  const status = g.status !== 'unset' && STATUSES[g.status];
  return share({ title: g.title, text, from, card: minutes ? {
    kicker: 'My game time', big: time, bigLabel: 'time played', title: g.title,
    rows: [
      status ? ['Status', status.label] : null,
      g.summary.sessions > 1 ? ['Sessions', g.summary.sessions.toLocaleString()] : null,
      ach?.unlocked ? ['Achievements', `${ach.unlocked.toLocaleString()} of ${ach.total.toLocaleString()}`] : null,
      g.rating && shows('ratings') ? ['My rating', `${g.rating / 2} of 5`] : null,
    ].filter(Boolean),
  } : null });
}

/** An amount in the currency of Settings > Appearance ("$59.99"; whole amounts without ".00"). */
export function money(n, currency = 'USD') {
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(n); } catch { return `${n.toFixed(whole ? 0 : 2)} ${currency}`; }
}
