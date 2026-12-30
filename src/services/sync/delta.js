// The heart of a read: a title's total went up by delta minutes since the last read, over [ws, we].
// Where that play goes: presence spans, the platform's last-played stamp, a lump over days without a sync.
import { steamReleaseStart } from '../release-evidence.js';
import { allocate } from '../inference.js';
import { isGap, GAP_ASK_MIN, ASK_MS } from '../gaps.js';
import { deviceDelta, intSplit } from '../model.js';
import { MIN, HOUR, DAY, PIN_MAX, TYPICAL_SESSION, startOfDay, localDay, GAP_DAY_MAX, GAP_ALL_MAX, addDays } from '../sync.js';

function otherLaunch(env, entry, ws, we) {
  return env.items.some(x => String(x.extId) !== String(entry.ext_id) &&
    x.lastPlayedAt >= ws && x.lastPlayedAt <= we);
}

// A counter read once a day gives only the LAST launch, even if the
// game was closed and reopened. Estimate only when the calendar day
// would change. Keep live observations and earlier launches authoritative.
function dailySteamParts(env, entry, launch, minutes, ws, we) {
  const { account, db, typical } = env;
  const midnight = startOfDay(we);
  const room = Math.floor((we - launch) / MIN);
  if (we - ws < 20 * HOUR || we - ws > 28 * HOUR || !(ws < launch && launch < we) ||
      addDays(startOfDay(ws), 1) !== midnight || launch + minutes * MIN <= midnight ||
      minutes < 75 || minutes > Math.min(2 * typical.long, 8 * 60) || room < 1 ||
      otherLaunch(env, entry, ws, we)) return null;

  const release = steamReleaseStart(entry);
  if (release && release >= midnight) {
    // A launch-day session can be longer than usual. Do not split it
    // back into yesterday merely because it crossed a length threshold.
    if (room >= minutes) return { first:0, last:minutes, start:launch, end:launch };
    return null;
  }

  // A long increment or too little time since launch already warrants
  // a split. Otherwise require a launch unusually late for this account.
  // Measure the evening across midnight without wrapping at 00:00.
  // A morning launch need not imply play yesterday if even the full
  // increase could have happened after midnight before that launch.
  // Otherwise the earlier play may cross midnight even on a late read.
  if (launch - midnight >= minutes * MIN) return null;
  if (room >= minutes) {
    const clock = time => {
      const d = new Date(time);
      return (d.getHours() * 60 + d.getMinutes() + 720) % 1440 - 720;
    };
    const hour = clock(launch);
    if (minutes <= typical.long && Math.abs(hour) >= 120) return null;
    const prior = db.prepare(`SELECT s.started_at FROM sessions s JOIN entries e ON e.id=s.entry_id
      WHERE e.account_id=? AND s.kind='play' AND s.sort_time BETWEEN ? AND ?
        AND s.started_at IS NOT NULL AND s.confidence IN ('pinned','exact')
      ORDER BY s.sort_time DESC LIMIT 50`).all(account.id, ws - 60 * DAY, ws);
    const times = prior.map(s => clock(s.started_at)).sort((a,b) => a-b);
    if (times.length < 3) {
      // On consecutive days a similar start for this same game is
      // useful even before there is a reliable account-wide median.
      // A late evening relaunch may itself be habitual. Do not extend
      // an unusually long evening into tomorrow on that basis alone.
      if ((minutes <= typical.long || launch >= midnight) && entry.last_played_at &&
          Math.abs(addDays(entry.last_played_at, 1) - launch) <= 30 * MIN) {
        return { first:0, last:minutes, start:launch, end:launch };
      }
      if (minutes <= typical.long && minutes < 1.5 * typical.median) return null;
    } else {
      const mid = Math.floor(times.length / 2);
      const usual = times.length % 2 ? times[mid] : (times[mid-1] + times[mid]) / 2;
      if (launch >= midnight && usual >= 0 && Math.abs(usual - hour) < 120) {
        return { first:0, last:minutes, start:launch, end:launch };
      }
      if (minutes <= typical.long && hour < usual + 120) return null;
    }
  }

  // Without a second clock neither sitting has a better claim to
  // the minutes. Bound both by the report and leave the first untimed.
  const last = Math.min(room, Math.round(minutes / 2));
  const first = minutes - last;
  const end = Math.min(midnight, launch - 5 * MIN);
  const start = Math.max(ws, end - (first + 120) * MIN);
  if (end - start <= (first + 10) * MIN) return null;
  return { first, last, start, end };
}

/** recordDelta(entry, it, delta, ws, we, prevMeta) for one read (env: startRun's answer). */
export function deltaRecorder(env) {
  const { current, model, watched, extendSession, stats, play, linkSpan, fitStart, beganAt, endBefore, spanLen, spanUsed, minSession, lastPlay, now, sessionRow, continueSession, source, pinnedAt, unpin, typical, gapJobs, gapLoad, markGap, gapSpans, sessionAt } = env;
  const occupied = (sp, from, until) => env.db.prepare(`SELECT 1 FROM presence WHERE account_id = ? AND id != ?
      AND started_at < ? AND COALESCE(ended_at,last_seen_at) > ?
      UNION ALL SELECT 1 FROM sessions s JOIN entries e ON e.id = s.entry_id
      WHERE e.account_id = ? AND s.id != ? AND s.kind = 'play' AND s.started_at < ? AND s.ended_at > ?
      LIMIT 1`).get(env.account.id, sp.id, until, from, env.account.id, sp.session_id ?? -1, until, from);
  // (the part of a sitting a session you moved held is not this span's any more: it begins after it)
  const splitSpan = env.db.prepare('UPDATE presence SET session_id = ?, started_at = ? WHERE id = ?');
  const recordDelta = (entry, it, delta, ws, we, prevMeta) => {
    current.ext = String(it.extId);
    const title = it.title || entry.title;
    const { device, offline } = deviceDelta(model, prevMeta?.devices, it.devices);
    const baseNote = offline ? 'Includes offline play reported on reconnect' : null;
    let remaining = delta;

    // 1) live presence spans -> exact sessions (a session reported over several syncs stays one session)
    const seen = watched(entry, String(it.extId), ws, we);
    const { pending } = seen;
    // One sitting seen as two spans (two polls opening it seconds apart, one of them without a
    // device): a span lying inside another is that one's, never a session of its own beside it
    // (GTA VI: 2:23-3:28 PM with 86 minutes and 2:23-2:44 PM with 21 more).
    const endOf = (sp) => sp.ended_at ?? sp.last_seen_at;
    const within = (a, b) => a !== b && a.started_at >= b.started_at - 2 * MIN && endOf(a) <= endOf(b) + 2 * MIN;
    const twins = seen.spans.filter((a) => !a.session_id && seen.spans.some((b) => within(a, b) && (!within(b, a) || b.id < a.id || b.session_id)));
    const spans = seen.spans.filter((sp) => !twins.includes(sp));
    // Steam can credit a just-ended game before the next poll closes it.
    // Require both boundaries to agree. A still-running game normally
    // cannot explain a previous increase in the platform counter.
    const launch = it.lastPlayedAt;
    const observed = seen.open;
    if (observed && !offline && !spans.length && !pending.length && launch &&
        model.update === 'on-exit' && model.lastPlayed === 'start' &&
        delta > typical.long && delta <= model.max_session_min &&
        Math.abs(observed.started_at - launch) <= 5 * MIN &&
        !sessionAt.get(entry.id, launch)) {
      const end = launch + delta * MIN;
      if (end > ws && end <= now && now - observed.last_seen_at <= 5 * MIN &&
          Math.abs(end - observed.last_seen_at) <= 5 * MIN) {
        play(entry, title, {minutes:delta, windowStart:ws, windowEnd:we, started:launch,
          ended:end, confidence:'pinned', device:observed.device || device, note:baseNote});
        return;
      }
    }

    // A stale reading can leave just one completed launch waiting for
    // credit. Account for the missed first poll only if the launch plus the
    // entire increment agrees with the observed finish. Keep the live
    // observations intact and never take time from an earlier game.
    if (pending.length === 1 && !spans.length && !observed && !offline &&
        model.update === 'on-exit' && model.lastPlayed === 'start' && launch &&
        delta <= model.max_session_min && (!model.play_count || it.playCount == null ||
          entry.play_count == null || it.playCount - entry.play_count <= 1)) {
      const sp = pending[0];
      // The counter is in whole minutes. Keep the observed end when
      // sub-minute rounding would carry the play beyond it.
      const finish = Math.min(launch + delta * MIN, sp.ended_at);
      const start = finish - delta * MIN;
      if (sp.id && !sp.session_id && launch < sp.started_at && sp.started_at - start <= 5 * MIN &&
          launch - start < MIN && finish >= sp.last_seen_at && !occupied(sp, start, sp.started_at)) {
        const id = play(entry, title, { minutes:delta, windowStart:start, windowEnd:sp.ended_at,
          started:start, ended:finish, confidence:'exact', device:sp.device || device, note:baseNote });
        if (id) linkSpan.run(id, sp.id);
        return;
      }
    }

    if (spans.length || pending.length) {
      const credit = (sp, m, wsFor, weFor) => {
        if (m <= 0) return;
        let end = sp.ended_at ?? sp.last_seen_at;
        // Closing a poll adds half an interval to the last live sighting.
        // A matching counter and timestamp can end that interval earlier.
        // Do not trim a real observation, a different launch or an offline lump.
        if (sp.ended_at && sp.last_seen_at && sp.ended_at > sp.last_seen_at &&
            !offline && it.lastPlayedAt && spans.length + pending.length === 1) {
          const length = (spanUsed(sp) + m) * MIN;
          // Steam's launch clock can run ahead of a real sighting. If
          // the entire credit fits exactly between the observed start and
          // the final live poll, the padded close is not another minute.
          const exactSpan = env.account.platform === 'steam' && !sp.session_id &&
            it.lastPlayedAt >= sp.started_at && it.lastPlayedAt - sp.started_at <= 5 * MIN &&
            sp.started_at + length === sp.last_seen_at;
          const reported = exactSpan ? sp.last_seen_at
            : model.lastPlayed === 'start' ? it.lastPlayedAt + length : it.lastPlayedAt;
          if (reported >= sp.last_seen_at && reported > sp.started_at && reported < end &&
              Math.abs(reported - length - sp.started_at) <= 5 * MIN) end = reported;
        }
        // A delayed counter can finish a periodic session after the final
        // successful poll. Fit only the shortfall corroborated by the end
        // stamp. Never extend into another game or into the future.
        // A skipped sync can make this the first credit for a closed span.
        if (sp.id && sp.ended_at && spans.length === 1 && !pending.length &&
            model.countsInProgress() && model.lastPlayed === 'end' && !offline &&
            it.lastPlayedAt > end && it.lastPlayedAt <= now && it.lastPlayedAt - end <= 15 * MIN) {
          const needed = sp.started_at + (spanUsed(sp) + m) * MIN;
          if (needed > end && Math.abs(needed - it.lastPlayedAt) <= 5 * MIN) {
            const until = Math.min(needed, it.lastPlayedAt);
            if (!occupied(sp, end, until)) end = until;
          }
        }
        // You moved this sitting's session to another time while it was still running, or before its
        // last minutes came. It stays where you put it, and what comes now is the rest of the
        // sitting (stretched back to here, an evening moved to the day before ran on for 24 hours).
        const linked = sp.id && sp.session_id ? sessionRow.get(sp.session_id) : null;
        const movedAway = linked?.started_at != null && linked.ended_at != null &&
          (linked.basis === 'moved' || linked.basis?.startsWith('moved:') || linked.ended_at < sp.started_at - 5 * MIN || linked.started_at > end + 5 * MIN);
        if (movedAway) {
          const from = Math.max(sp.started_at, end - m * MIN);
          const id = play(entry, title, { minutes: m, windowStart: from, windowEnd: end, started: from, ended: end, confidence: 'exact', device: sp.device || device, note: baseNote });
          if (id) { splitSpan.run(id, from, sp.id); sp.session_id = id; sp.started_at = from; }
        } else if (sp.session_id) {
          extendSession.run(m, end, end, sp.session_id);
          stats.minutes_added += m;
        } else {
          // presence is ground truth for when the session ran; minutes are what the platform credited
          const id = play(entry, title, { minutes: m, windowStart: wsFor, windowEnd: weFor, started: sp.started_at, ended: end, confidence: 'exact', device: sp.device || device, note: baseNote });
          if (id) { linkSpan.run(id, sp.id); sp.session_id = id; }
        }
        fitStart(sp.session_id);
      };
      const caps = spans.map((sp) => Math.max(1, spanLen(sp) - spanUsed(sp)));
      const total = caps.reduce((a, x) => a + x, 0);
      // more launches reported than presence saw sittings: the minutes beyond what it saw are those
      // other sittings', never slack stretched onto the ones it saw
      const launched = model.play_count && it.playCount != null && entry.play_count != null ? it.playCount - entry.play_count : 0;
      // A launch count includes immediately closed games. For a single
      // observed PSN visit, allow one 3-minute poll of rounding only when
      // its finish matches. Never hide a larger unobserved sitting.
      const roundedExit = env.account.platform === 'psn' && !offline && !pending.length &&
        spans.length === 1 && spans[0].ended_at && it.lastPlayedAt &&
        Math.abs(it.lastPlayedAt - spans[0].ended_at) <= 3 * MIN &&
        remaining <= Math.round(total) + 3;
      const slackOk = launched <= spans.length || roundedExit;
      let covered;
      if (!pending.length) {
        // (over days without a sync, minutes beyond what presence saw are other days' play: only
        // a poll's worth of slack per sitting, the rest is spread over the gap below)
        covered = Math.min(remaining, !slackOk ? Math.round(total) : Math.round(isGap(ws, we) ? total + 5 * spans.length + 5 : total * 1.25 + 5));
        intSplit(covered, caps).forEach((m, i) => credit(spans[i], m, ws, we));
      } else {
        // what presence saw in this window, then the earlier sessions (newest first, each up to
        // what it ran), then a little slack for this window's edges
        const now_ = Math.min(remaining, Math.round(total)); // ENGINE-2: total is fractional, intSplit rounds
        intSplit(now_, caps).forEach((m, i) => credit(spans[i], m, ws, we));
        covered = now_;
        for (const sp of pending) {
          const m = Math.min(remaining - covered, Math.floor(spanLen(sp) - spanUsed(sp)));
          if (m <= 0) break;
          credit(sp, m, sp.started_at, sp.ended_at);
          covered += m;
        }
        const slack = spans.length && slackOk ? Math.min(remaining - covered, Math.round(total * 0.25 + 5)) : 0;
        if (slack > 0) { intSplit(slack, caps).forEach((m, i) => credit(spans[i], m, ws, we)); covered += slack; }
      }
      for (const t of twins) {
        const host = spans.find((b) => within(t, b) && b.session_id);
        if (host) linkSpan.run(host.session_id, t.id);
      }
      // learn what this platform's last-played timestamp really marks
      if (it.lastPlayedAt) {
        const nearest = spans.reduce((best, sp) => {
          const d = Math.min(Math.abs(it.lastPlayedAt - sp.started_at), Math.abs(it.lastPlayedAt - (sp.ended_at ?? sp.last_seen_at)));
          return !best || d < best.d ? { sp, d } : best;
        }, null);
        const v = model.vote(it.lastPlayedAt, nearest?.sp);
        if (v) stats.calibration[v]++;
      }
      remaining -= covered;
      if (remaining <= 0) return;
      if (remaining < Math.max(1, minSession)) {
        // a few minutes beyond what presence saw: part of the last observed session, not a new one
        const last = lastPlay.get(entry.id);
        if (last) { extendSession.run(Math.round(remaining), last.ended_at ?? last.window_end ?? now, last.window_end ?? now, last.id); return; }
      }
      // Last played (an end) is where presence saw a sitting end, and no second launch is
      // reported: presence joined that sitting late (a restart, polls paused). The rest is its
      // earlier part - one session that began before presence looked, not a second one pinned
      // over the same hours.
      const launches = model.play_count && it.playCount != null && entry.play_count != null ? it.playCount - entry.play_count : 1;
      const sat = model.lastPlayed === 'end' && it.lastPlayedAt && launches <= 1
        ? spans.find((sp) => sp.id && sp.session_id && sp.ended_at != null && Math.abs(sp.ended_at - it.lastPlayedAt) <= 15 * MIN) : null;
      const s = sat && sessionRow.get(sat.session_id);
      if (s?.started_at && s.ended_at && s.minutes + remaining <= model.max_session_min) {
        const minutes = s.minutes + Math.round(remaining);
        const started = beganAt(s, s.ended_at, minutes);
        if (started != null) {
          continueSession.run(minutes, started, s.ended_at, started, s.ended_at, s.confidence, s.id);
          stats.minutes_added += Math.round(remaining);
          return;
        }
      }
    }

    const pcDelta = model.play_count && it.playCount != null && entry.play_count != null ? it.playCount - entry.play_count : 0;
    const k = Math.max(1, Math.min(30, pcDelta));
    const oneLaunch = pcDelta === 1; // the launch counter proves one sitting: never split it
    const spanDays = (we - ws) / DAY;

    // 2) several launches in the window (launch counter): k sessions, the last one pinned
    //    (over days without a sync, the launches say how many days had play instead: G below)
    if (k > 1 && !(isGap(ws, we) && remaining >= GAP_ASK_MIN)) {
      const parts = intSplit(remaining, Array(k).fill(1));
      const last = model.pin(parts[k - 1], ws, we, it.lastPlayedAt);
      for (let i = 0; i < k; i++) {
        if (i === k - 1 && last) play(entry, title, { minutes: parts[i], windowStart: ws, windowEnd: we, ...last, confidence: 'pinned', device, note: baseNote });
        else play(entry, title, { minutes: parts[i], windowStart: ws, windowEnd: last ? Math.max(ws + MIN, Math.min(we, last.started)) : we, confidence: 'window', device, note: baseNote ?? `${k} launches in this window` });
      }
      return;
    }

    // 3a) platforms that count in-progress play: a delta touching the previous session is
    //     the rest of that session (it was still running at the last report) - extend it
    if (model.countsInProgress() && it.lastPlayedAt) {
      const prev = lastPlay.get(entry.id);
      const slack = (model.lag_min + 5) * MIN;
      // only if the previous session was cut off by the last report (it ends at the report boundary)
      const cutOff = prev?.ended_at && prev.ended_at >= ws - slack;
      if (cutOff && prev.started_at && it.lastPlayedAt - remaining * MIN < prev.ended_at + slack && it.lastPlayedAt >= prev.started_at) {
        const minutes = prev.minutes + Math.round(remaining);
        const ended = endBefore(prev, Math.max(prev.ended_at, it.lastPlayedAt));
        const started = beganAt(prev, ended, minutes);
        if (started != null) {
          continueSession.run(minutes, started, ended, ws, we, prev.confidence === 'exact' ? 'exact' : 'pinned', prev.id);
          stats.minutes_added += Math.round(remaining);
          return;
        }
      }
    }

    // 3b) platforms that credit minutes late: last played (an end) has not moved since the last
    //     report and lies before this window, so nothing was played in it - a total read while it
    //     still lagged has caught up. The minutes join the session that ended then, or become one
    //     ending then; never a session of their own somewhere between two syncs. The same for a
    //     last played time that moved on but is still before this window (a report later than the
    //     platform's usual lag, or one served from a cache): that sitting ended then, before the
    //     last report - not inside this window, after it.
    if (model.lag_min > 0 && model.lastPlayed === 'end' && !spans.length && remaining <= PIN_MAX && it.lastPlayedAt
      && (it.lastPlayedAt === entry.last_played_at || it.lastPlayedAt > (entry.last_played_at ?? 0))
      && it.lastPlayedAt < ws && !model.pin(remaining, ws, we, it.lastPlayedAt)) {
      const lp = it.lastPlayedAt;
      const m = Math.round(remaining);
      const prev = lastPlay.get(entry.id);
      if (prev?.source === source && prev.started_at && prev.ended_at && Math.abs(prev.ended_at - lp) <= 15 * MIN) {
        // (times presence saw stand; a pinned session began that much earlier)
        if (prev.confidence === 'exact') extendSession.run(m, prev.ended_at, prev.window_end, prev.id);
        else continueSession.run(prev.minutes + m, Math.min(prev.started_at, prev.ended_at - (prev.minutes + m) * MIN), prev.ended_at, prev.ended_at - (prev.minutes + m) * MIN, prev.ended_at, prev.confidence, prev.id);
        stats.minutes_added += m;
      } else play(entry, title, { minutes: m, windowStart: lp - m * MIN, windowEnd: lp, started: lp - m * MIN, ended: lp, confidence: 'pinned', device, note: baseNote ?? 'Credited late by the platform' });
      return;
    }

    // A date correction clears the estimated clock. Absence of a row
    // starting at that old launch no longer means it was unpaid. Match
    // the original report time even when all play moved to the first day.
    const unpaidLaunch = time => !sessionAt.get(entry.id, time) &&
      !(env.account.platform === 'steam' && env.db.prepare(`SELECT 1 FROM sessions
        WHERE entry_id=? AND source='sync' AND basis='steam-day'
          AND created_at BETWEEN ? AND ? LIMIT 1`).get(entry.id, time, ws + model.lag_min * MIN));

    // The six-hour guess limit applies to a bare counter increase. A
    // completed long sitting can also span a report that saw it running.
    // Keep its earlier day when the provider supplies both boundaries.
    // (longer than a day too, when the launch seen running is still the last one: a game left
    // running for 29 hours is that launch plus its minutes, not a lump smeared over two days)
    if (!spans.length && !offline && remaining === delta && remaining > PIN_MAX &&
        (remaining <= DAY / MIN || (it.lastPlayedAt === entry.last_played_at && remaining <= 7 * DAY / MIN))) {
      const lp = it.lastPlayedAt;
      const launch = entry.last_played_at;
      const end = launch + remaining * MIN;
      if (model.update === 'on-exit' && model.lastPlayed === 'start' && launch && launch < ws &&
          end >= ws && end <= we && (lp === launch || lp >= end) && unpaidLaunch(launch)) {
        // Two real launches can straddle daily reports. Reserving all
        // the minutes for the first invents a marathon and drops the
        // later evening. Require room for a normal visit after the new
        // launch and keep enough of the first to cross the previous read.
        if (env.account.platform === 'steam' && source === 'sync' && !observed &&
            !pending.length && !oneLaunch && we - ws >= 20 * HOUR && we - ws <= 28 * HOUR &&
            lp - end >= typical.median * MIN && remaining <= 2 * typical.long) {
          const minimum = Math.ceil((ws - launch) / MIN);
          const available = remaining - minimum;
          // If even the unaccounted time exceeds a long session, other
          // visits may be hidden. Give the last launch a usual duration
          // to avoid assigning half a day's play to it.
          const share = available > typical.long ? typical.median : Math.round(remaining / 2);
          const last = Math.min(share, available, Math.floor((we - lp) / MIN));
          const first = remaining - last;
          if (last >= typical.median && first <= PIN_MAX &&
              !otherLaunch(env, entry, launch, launch + first * MIN) &&
              !otherLaunch(env, entry, lp, lp + last * MIN) &&
              !occupied({ id:-1 }, launch, launch + first * MIN) &&
              !occupied({ id:-1 }, lp, lp + last * MIN)) {
            play(entry, title, { minutes:first, windowStart:launch, windowEnd:launch + first * MIN,
              started:launch, ended:launch + first * MIN, confidence:'pinned', device });
            play(entry, title, { minutes:last, windowStart:ws, windowEnd:we,
              started:lp, ended:lp + last * MIN, confidence:'pinned', device });
            return;
          }
        }
        play(entry, title, { minutes:remaining, windowStart:launch, windowEnd:we,
          started:launch, ended:end, confidence:'pinned', device, note:baseNote });
        return;
      }
      // A completed PlayStation launch can fit inside a daily check, or
      // end before a cached check. Its duration and finish still place
      // it across midnight. A long gap or another game makes that unsafe.
      if (env.account.platform === 'psn' && oneLaunch && model.lastPlayed === 'end' &&
          !isGap(ws, we) && !observed && !pending.length && !env.initial &&
          remaining <= model.max_session_min && lp > 0 && lp <= we &&
          we - lp <= model.max_session_min * MIN) {
        const start = lp - remaining * MIN;
        if (start >= Math.max(launch || 0, entry.first_played_at || 0, it.firstPlayedAt || 0) &&
            !otherLaunch(env, entry, start, lp) && !occupied({ id:-1 }, start, lp)) {
          play(entry, title, { minutes:remaining, windowStart:Math.min(ws,start), windowEnd:we,
            started:start, ended:lp, confidence:'pinned', device, note:baseNote });
          return;
        }
      }
      if (oneLaunch && model.lastPlayed === 'end' && lp > ws && lp <= we && lp - remaining * MIN < ws) {
        const start = lp - remaining * MIN;
        if (!launch || start >= launch) {
          play(entry, title, { minutes:remaining, windowStart:start, windowEnd:we,
            started:start, ended:lp, confidence:'pinned', device, note:baseNote });
          return;
        }
      }
    }

    // 3-) self-repair for 'start' platforms: if this launch time was already used to pin an
    //     earlier delta, that earlier delta could not have started there (the launch was a
    //     session still running at the last report) - move it to before the launch.
    if (model.lastPlayed === 'start' && it.lastPlayedAt) {
      const clash = pinnedAt.get(entry.id, it.lastPlayedAt);
      if (clash) {
        const end = it.lastPlayedAt - 5 * MIN;
        const duration = clash.minutes * MIN;
        const steam = env.account.platform === 'steam' && source === 'sync';
        const pair = steam && JSON.parse(entry.hist || '{}')?.steam_launch_pair;
        const prior = Array.isArray(pair) && pair[1] === it.lastPlayedAt ? pair[0] : null;
        const finish = prior == null ? null : prior + duration;
        const release = steam && steamReleaseStart(entry);
        if (Number.isSafeInteger(prior) && prior > 0 && it.lastPlayedAt - prior <= DAY &&
            finish <= it.lastPlayedAt && (!release || prior >= release) &&
            !offline && clash.source === 'sync' && !clash.basis && !otherLaunch(env,entry,prior,finish) &&
            unpaidLaunch(prior) && !occupied({ id:-1 },prior,finish)) {
          continueSession.run(clash.minutes,prior,finish,prior,finish,'pinned',clash.id);
        } else {
          // A cached reading can make the old window begin at the very
          // launch we must move it before. Leave the clock unknown.
          const earliest = end - duration - 120 * MIN;
          const start = Math.max(earliest,Math.min(clash.window_start ?? earliest,end-duration));
          // The old and new counters can disagree about a launch-day
          // start. Keep the first report untimed within its available
          // dates instead of creating play before that copy came out.
          if (release && release > end - duration && release + duration <= clash.window_end) {
            unpin.run(release,clash.window_end,clash.note,clash.id);
          } else {
            unpin.run(release && release <= end-duration ? Math.max(start,release) : start,end,clash.note,clash.id);
          }
        }
      }
    }

    // Steam credits minutes on exit. Even after a missed daily read, a
    // launch already seen running at ws explains this entire increase
    // if it crosses that read and the launch has not changed since.
    if (isGap(ws, we) && env.account.platform === 'steam' && source === 'sync' &&
        model.lastPlayed === 'start' && model.update === 'on-exit' &&
        !offline && !observed && !spans.length && !pending.length && remaining === delta &&
        remaining <= PIN_MAX && launch && launch === entry.last_played_at && launch < ws &&
        launch + remaining * MIN > ws && unpaidLaunch(launch) &&
        !occupied({ id:-1 }, launch, launch + remaining * MIN)) {
      play(entry, title, { minutes:remaining, windowStart:launch, windowEnd:we,
        started:launch, ended:launch + remaining * MIN, confidence:'pinned', device });
      return;
    }

    // G) days without a sync (the iPhone app not opened, a server that was off): one lump for
    //    several days. Never all on one day: spread over days of the gap (the last-played day
    //    always one of them, its share the sitting that ended then; not the days presence
    //    watched), using what the platform says about those days: Nintendo's minutes for each of
    //    its last 7 days and its count of days played, Steam's last-2-weeks minutes, PlayStation's
    //    launch count. Long lumps are asked about ("Which days did you play?", services/gaps.js).
    //    One launch of up to 6 hours is one sitting.
    if (isGap(ws, we) && !(oneLaunch && remaining <= PIN_MAX) && remaining >= GAP_ASK_MIN) {
      const ids = [];
      const keep = (id) => { if (id) ids.push(id); };
      const lp = it.lastPlayedAt;
      const anchor = model.lastActivity(lp, remaining, ws, we);
      const total = Math.round(remaining);
      // the gap runs to the last play (the sync's own time without one)
      const estimatedEnd = anchor ? (model.lastPlayed === 'start' ? Math.min(we, anchor + Math.min(total, typical.median) * MIN) : anchor) : we;
      // A missed sync can span a launch date. Bound the guess by this copy,
      // unless a real launch or the counter contradicts the store listing.
      // Steam reports the start, so a longer first sitting can extend past
      // the usual length but never beyond this check.
      const release = env.account.platform === 'steam' ? steamReleaseStart(entry) : null;
      const floor = release && release > ws && (!anchor || anchor >= release) && release + total * MIN <= we ? release : ws;
      const end = floor > ws ? Math.max(estimatedEnd, floor + total * MIN) : estimatedEnd;
      const from = it.firstPlayedAt && it.firstPlayedAt > floor && it.firstPlayedAt < end - MIN ? it.firstPlayedAt : floor;
      // (run after every title of the report, the one that ended soonest first: it has the fewest
      // days to go on, and the others then keep off the days it fills)
      const ext = current.ext;
      gapJobs.push({ end, run: () => {
        current.ext = ext;
        const watchedDays = new Set(spans.map((sp) => startOfDay(sp.started_at)));
        const learned = typical !== TYPICAL_SESSION;
        const pinOn = (m, ds) => (anchor ? model.pin(m, ds, we, lp) : null);
        const place = (m, ds, de, last, note, dated = false) => {
          if (m <= 0 || de <= ds) return;
          const day = startOfDay(ds);
          gapLoad.set(day, (gapLoad.get(day) || 0) + m);
          const pin = last ? pinOn(m, ds) : null;
          const id = pin
            ? play(entry, title, { minutes: m, windowStart: ws, windowEnd: we, ...pin, confidence: 'pinned', device, note: baseNote })
            : play(entry, title, { minutes: m, windowStart: ds, windowEnd: de - 1, confidence: 'window', device, note: baseNote ?? note });
          // A provider can know the day without knowing the clock. The
          // day picker replaces its rows, so only send it uncertain days.
          if (!dated) keep(id);
        };
        // `minutes` over the days of [a, b): `days` of them had play when the platform says how many
        const spread = (minutes, a, b, { last = false, days = null } = {}) => {
          if (minutes <= 0) return 0;
          if (b <= a) b = a + MIN;
          const d0 = startOfDay(a);
          const n = Math.max(1, Math.round((startOfDay(b - 1) - d0) / DAY) + 1);
          const part = (i) => [Math.max(a, addDays(d0, i)), Math.min(b, addDays(d0, i + 1))];
          // a lump that fits one ordinary sitting (of this player's, learned from sessions presence
          // watched) is that sitting; it is still asked about when the gap is long
          // (90 minutes until it is learned: one evening, while two evenings of an hour - someone
          // who opens the app every other day - are two days)
          if (last && anchor && !(days > 1) && minutes <= (learned ? typical.median : 90)) {
            const [ds, de] = part(n - 1);
            place(minutes, ds, de, true, 'Spread over the days since the last sync');
            return minutes;
          }
          // what each day can hold: 10 h of one game, 12 h of all the games this sync spreads
          const free = (i) => { const [ds, de] = part(i); return Math.max(0, Math.min(GAP_DAY_MAX, GAP_ALL_MAX - (gapLoad.get(startOfDay(ds)) || 0), Math.floor((de - ds) / MIN))); };
          let room = Array.from({ length: n }, (_, i) => free(i));
          const open = room.map((r, i) => (watchedDays.has(addDays(d0, i)) ? 0 : r));
          if (open.reduce((x, y) => x + y, 0) >= minutes) room = open;
          if (room.reduce((x, y) => x + y, 0) < minutes) room = Array.from({ length: n }, (_, i) => { const [ds, de] = part(i); return Math.max(0, Math.min(1440, Math.floor((de - ds) / MIN))); });
          let avail = room.map((r, i) => (r > 0 ? i : -1)).filter((i) => i >= 0);
          // (a last play seconds after the gap began: no day has a minute to give, the sitting that
          // ended then has them all - dropped here, they were in the total and in no session)
          if (!avail.length) { place(minutes, a, b, last, 'Spread over the days since the last sync'); return minutes; }
          // the day the gap began on, when the sync before it came late in the evening: its play was
          // most likely before that sync (counted then) - only when the other days can hold the lump
          const short = (i) => { const [ds, de] = part(i); return de - ds < 6 * HOUR; };
          if (avail.length > 1 && avail[0] === 0 && n > 1 && short(0) && avail.slice(1).reduce((x, i) => x + room[i], 0) >= minutes) avail = avail.slice(1);
          // How many days had play: what the platform says, else about one a day for a sitting a
          // little under this player's usual one (45 minutes until it is learned), more when that
          // would pass the day's room, never more than the gap has days. Spaced evenly over the
          // gap, always with the last-played day; a day other games of this sync already fill gives
          // way to an emptier neighbour.
          // (a short gap, not asked about, leans to every day: someone who opens the app every other
          // day plays most days, and a missed day would break their streak)
          const sitting = learned ? Math.max(30, Math.round(typical.median * 0.75)) : end - from < ASK_MS ? 45 : 90;
          let k = Math.min(avail.length, Math.max(1, Math.ceil(minutes / GAP_DAY_MAX), days > 0 ? Math.round(days) : Math.round(minutes / sitting)));
          let chosen;
          for (;;) {
            chosen = new Set(Array.from({ length: k }, (_, j) => avail[avail.length - 1 - (k === 1 ? 0 : Math.round((j * (avail.length - 1)) / (k - 1)))]));
            for (const i of [...chosen]) {
              if (last && i === avail[avail.length - 1]) continue;
              const load = (x) => gapLoad.get(addDays(d0, x)) || 0;
              if (!load(i)) continue;
              const alt = [i - 1, i + 1].find((x) => avail.includes(x) && !chosen.has(x) && load(x) < load(i));
              if (alt != null) { chosen.delete(i); chosen.add(alt); }
            }
            if (k >= avail.length || [...chosen].reduce((x, i) => x + room[i], 0) >= minutes) break;
            k++;
          }
          // (days other games of this sync already fill take less of it)
          const loaded = avail.some((i) => gapLoad.get(addDays(d0, i)));
          const w = room.map((r, i) => (chosen.has(i) ? (loaded ? r : 1) : 0));
          const alloc = intSplit(minutes, allocate(minutes, w, { cap: room.map((c, i) => (w[i] ? c : 0)), minDay: 1 }));
          // (the odd minutes go to the last-played day: it is never below the others)
          for (let guard = 0; last && anchor && guard < 50 && alloc[n - 1] < room[n - 1]; guard++) {
            const uneven = alloc.some((m, j) => j < n - 1 && m > 0 && m < alloc[n - 1]);
            const i = alloc.findIndex((m, j) => j < n - 1 && (m > alloc[n - 1] || (m === alloc[n - 1] && uneven)));
            if (i < 0) break;
            alloc[i]--; alloc[n - 1]++;
          }
          let put = 0;
          alloc.forEach((m, i) => { const [ds, de] = part(i); if (m > 0 && de > ds) { place(m, ds, de, last && i === n - 1, 'Spread over the days since the last sync'); put += m; } });
          return put;
        };

        let rest = total;
        let restTo = end;
        // A gap holds what its time can: from its start to the last play, and one sitting
        // already running when it began. More than that was played earlier and reported late:
        // undated, as any late report - never days of 30 hours.
        const holds = Math.max(1, Math.floor((end - from) / MIN)) + (model.countsInProgress() ? 0 : model.max_session_min);
        if (rest > holds) {
          const over = rest - holds;
          env.insSession.run(entry.id, env.syncId, source, 'baseline', over, null, now, null, null, null, null, 'Reported late by the platform (offline play / back-fill) - undated', now);
          stats.baseline_minutes += over; stats.late_minutes += over;
          rest = holds;
        }
        // the launch counter (PlayStation) and Nintendo's days-played count: how many days had play
        const launches = pcDelta > 1 ? pcDelta : null;
        const daysBefore = Number(prevMeta?.played_days); const daysNow = Number(it.meta?.played_days);
        let playedDays = Number.isFinite(daysBefore) && Number.isFinite(daysNow) && daysNow > daysBefore ? daysNow - daysBefore : launches;
        // Nintendo: the minutes of each of the last days, as the platform dated them. The days after
        // the one the gap began on are placed as they are; the rest of the lump is from before them
        // (the platform's recent days have no other play).
        const recent = it.recentMin == null ? null : Math.max(0, Math.floor(Number(it.recentMin) || 0));
        const recentDays = it.recentWindowDays || model.recent?.days || 14;
        const byDay = (it.recentByDay || []).map((d) => ({ start: localDay(d.day), minutes: Math.max(0, Math.round(Number(d.minutes) || 0)) }))
          .filter((d) => d.start != null && d.minutes > 0 && d.start > startOfDay(ws) && d.start <= startOfDay(end - 1)).sort((a, b) => a.start - b.start);
        const exact = byDay.reduce((x, d) => x + d.minutes, 0);
        if (byDay.length && exact <= rest) {
          const lastDay = startOfDay(end - 1);
          for (const d of byDay) place(d.minutes, Math.max(ws, d.start), Math.min(we, addDays(d.start, 1)), d.start === lastDay, 'The day Nintendo says it was played', true);
          rest -= exact;
          if (playedDays) playedDays = Math.max(0, playedDays - byDay.length);
          // the recent days Nintendo lists, played or not: earlier play is before them
          const firstListed = localDay(it.recentFrom) ?? byDay[0].start;
          restTo = Math.max(from + MIN, Math.min(end, firstListed));
        } else if (model.recent?.strict && recent != null && recent < rest && now - from > recentDays * DAY) {
          // Steam: the minutes of the last 2 weeks are in the last 2 weeks; the rest is from before
          const cut = now - recentDays * DAY;
          if (recent > 0 && end > cut) {
            rest -= spread(recent, Math.max(from, cut), end, { last: true });
            restTo = cut;
          } else restTo = Math.min(end, cut);
        }
        if (rest > 0) {
          const lastPart = restTo >= end;
          const put = spread(rest, from, restTo, { last: lastPart, days: playedDays });
          // (nothing fitted before the exact days: the rest joins the gap's own days)
          if (put < rest) spread(rest - put, from, end, { last: true });
        }
        if (ids.length) { markGap.run(JSON.stringify(ids)); gapSpans.push([Math.min(ws, from), end]); }
      } });
      return;
    }

    let prevLaunch = model.lastPlayed === 'start' && entry.last_played_at && entry.last_played_at < ws
      && entry.last_played_at >= ws - model.max_session_min * MIN && unpaidLaunch(entry.last_played_at) ? entry.last_played_at : null;
    // Feed the normal two-launch rule the same earlier start it would
    // have seen without a transient zero. The old start must explain play
    // across the previous valid check, with space for both visits.
    if (!prevLaunch && env.account.platform === 'steam' && source === 'sync' &&
        model.lastPlayed === 'start' && !oneLaunch && !offline && !observed && !spans.length && !pending.length &&
        remaining === delta && remaining > typical.long && remaining <= PIN_MAX &&
        launch === entry.last_played_at && launch > ws && launch < we) {
      const before = JSON.parse(entry.hist || '{}')?.platform_low?.steam_start;
      const first = remaining - Math.min(typical.median,Math.floor((we-launch)/MIN)-1);
      if (Number.isSafeInteger(before) && before >= ws - model.max_session_min * MIN && before < ws &&
          first < remaining && before + first*MIN >= entry.last_synced_at && before + first*MIN <= launch - 5*MIN &&
          before >= (steamReleaseStart(entry) || 0) && unpaidLaunch(before) &&
          !otherLaunch(env,entry,before,launch) && !occupied({ id:-1 },before,launch)) {
        prevLaunch = before;
      }
    }
    if (env.account.platform === 'steam' && source === 'sync' &&
        model.update === 'on-exit' && model.lastPlayed === 'start' && !oneLaunch &&
        !env.initial && !offline && !observed && !spans.length && !pending.length && remaining === delta && !prevLaunch) {
      const parts = dailySteamParts(env, entry, launch, remaining, ws, we);
      if (parts && !occupied({ id:-1 }, parts.start, launch + parts.last * MIN)) {
        play(entry, title, { minutes:parts.last, windowStart:ws, windowEnd:we,
          started:launch, ended:launch + parts.last * MIN, confidence:'pinned', device });
        if (parts.first) play(entry, title, { minutes:parts.first, windowStart:parts.start, windowEnd:parts.end,
          confidence:'window', device });
        return;
      }
    }

    // 3) one continuous session, pinned by last played (start or end, per platform)
    if (remaining <= PIN_MAX) {
      const pin = model.pin(remaining, ws, we, it.lastPlayedAt);
      const lp = it.lastPlayedAt;
      // an earlier sitting needs time of its own: in the window before the last one, or from that
      // earlier launch. Without it the whole delta is the session the last-played time pins
      const roomBefore = (lastPart) => Math.max(0, (prevLaunch != null ? lp - 5 * MIN - prevLaunch : (model.lastPlayed === 'start' ? lp : lp - lastPart * MIN) - 5 * MIN - ws) / MIN);
      if (model.lastPlayed === 'start' && lp && lp > ws && lp < we + 2 * MIN && (!pin || (remaining > typical.long && !oneLaunch
        && roomBefore(0) >= Math.round(remaining) - Math.min(typical.median, Math.round(remaining) - 1)))) {
        // A launch time only proves the LAST session started then. When the delta doesn't fit
        // after it, or is longer than this player's long sessions: a typical session at the
        // launch, the rest earlier in the same sitting. (If that launch was really a session
        // still running at report time, the next report re-places it - see 3- above.)
        const room = Math.max(0, Math.floor((we - lp) / MIN) - 1);
        const lastPart = Math.max(0, Math.min(Math.round(remaining) - 1, typical.median, room));
        const before = Math.round(remaining) - lastPart;
        if (lastPart > 0) play(entry, title, { minutes: lastPart, windowStart: ws, windowEnd: we, started: lp, ended: lp + lastPart * MIN, confidence: 'pinned', device, note: baseNote });
        const end = Math.max(ws + MIN, lp - 5 * MIN);
        // the session running at the last report began at that launch - not somewhere after the
        // report (which moved a session begun before midnight onto the next day)
        if (prevLaunch != null && prevLaunch + before * MIN <= end) {
          play(entry, title, { minutes: before, windowStart: prevLaunch, windowEnd: end, started: prevLaunch, ended: prevLaunch + before * MIN, confidence: 'pinned', device, note: baseNote });
          return;
        }
        play(entry, title, { minutes: before, windowStart: Math.max(ws, end - (before + 120) * MIN), windowEnd: end, confidence: 'window', device, note: baseNote ?? 'Earlier session before the last launch' });
        return;
      }
      if (pin && model.lastPlayed === 'end' && remaining > typical.long && !oneLaunch
        && roomBefore(Math.min(Math.round(remaining) - 1, typical.median)) >= Math.round(remaining) - Math.min(Math.round(remaining) - 1, typical.median)) {
        // mirror case for 'end' platforms: last played only proves when the LAST session ended
        const lastPart = Math.min(Math.round(remaining) - 1, typical.median);
        const before = Math.round(remaining) - lastPart;
        play(entry, title, { minutes: lastPart, windowStart: ws, windowEnd: we, started: lp - lastPart * MIN, ended: lp, confidence: 'pinned', device, note: baseNote });
        const end = Math.max(ws + MIN, lp - lastPart * MIN - 5 * MIN);
        play(entry, title, { minutes: before, windowStart: Math.max(ws, end - (before + 120) * MIN), windowEnd: end, confidence: 'window', device, note: baseNote ?? 'Earlier session before the last one' });
        return;
      }
      if (pin) { play(entry, title, { minutes: remaining, windowStart: ws, windowEnd: we, ...pin, confidence: 'pinned', device, note: baseNote }); return; }
    }

    // 4) big delta over a multi-day window: spread over days, weighted to the last activity
    if (remaining > PIN_MAX && spanDays > 1.2) {
      const anchor = model.lastActivity(it.lastPlayedAt, remaining, ws, we);
      let end = anchor || we;
      // an end at exactly local midnight leaves no time on that day (date-only timestamps)
      if (end === startOfDay(end) && end > ws) end -= 1;
      const d0 = startOfDay(ws);
      const n = Math.max(1, Math.round((startOfDay(end) - d0) / DAY) + 1);
      const weights = Array.from({ length: n }, (_, i) => 1 + (anchor ? 3 * Math.exp(-((n - 1 - i) ** 2) / 2) : 0));
      // each day holds at most what fits in its part of the window (the first and last are cut
      // by the syncs): a full share on a day the window barely covers would spill before it
      const room = Array.from({ length: n }, (_, i) => {
        const ds = Math.max(ws, addDays(d0, i)); const de = Math.min(end, addDays(d0, i + 1) - 1);
        return Math.max(0, Math.min(600, Math.floor((de - ds) / MIN)));
      });
      const cap = room.reduce((a, x) => a + x, 0) >= remaining ? room : 600;
      const alloc = intSplit(remaining, allocate(remaining, weights, { cap, minDay: 15 }));
      alloc.forEach((m, i) => {
        if (m <= 0) return;
        const ds = Math.max(ws, addDays(d0, i));
        const de = Math.min(end, addDays(d0, i + 1) - 1);
        if (de <= ds) return;
        play(entry, title, { minutes: m, windowStart: ds, windowEnd: de, confidence: 'window', device, note: baseNote ?? 'Spread over the sync window' });
      });
      return;
    }
    // 5) more minutes than the window is long (on-exit platforms: the session began before the
    //    window): placed by last played when that fits; otherwise it ended inside the window,
    //    so it began at most its own length before it
    if (remaining > (we - ws) / MIN) {
      const pin = model.pin(remaining, ws, we, it.lastPlayedAt);
      if (pin) { play(entry, title, { minutes: remaining, windowStart: ws, windowEnd: we, ...pin, confidence: 'pinned', device, note: baseNote }); return; }
      ws -= Math.min(remaining, model.max_session_min) * MIN;
    }
    play(entry, title, { minutes: remaining, windowStart: ws, windowEnd: we, confidence: 'window', device, note: baseNote });
  };
  return recordDelta;
}
