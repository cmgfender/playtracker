# Platform APIs: what they give, what they don't, and how Vestigo uses them

None of the platforms expose a play-session history. They only report **lifetime totals** plus a few timestamps. Vestigo gets as much out of each API as it can. The table below shows which signals each platform provides and what Vestigo does with them.

| Signal | Steam | PlayStation | Xbox (OpenXBL) | Nintendo | RetroAchievements | RomM | GameVault | Custom / API push | Used for |
|---|---|---|---|---|---|---|---|---|---|
| Lifetime minutes per game | ✅ `playtime_forever` | ✅ `playDuration` | ✅ `MinutesPlayed` stat (1 request per title) | ✅ `totalPlayedMinutes` | ✅ `UserTotalPlaytime` (1 request per game played) | the sum of its sessions | ✅ `minutes_played` | ✅ | Deltas between syncs → sessions |
| Last played time | ✅ `rtime_last_played` | ✅ `lastPlayedDateTime` | ✅ `titleHistory.lastTimePlayed` | ✅ `lastPlayedAt` | ✅ `LastPlayed` | ✅ end of the latest session | ✅ `last_played_at` | optional | Pins the end of a session; upper bound for history |
| First played time | when Steam gives it to your key | ✅ `firstPlayedDateTime` | ❌ | ✅ `firstPlayedAt` | ❌ | ✅ start of the first session | ❌ | optional | Lower bound for history (high confidence) |
| Launch count | ❌ | ✅ `playCount` | ❌ | days played only | ❌ | ❌ | ❌ | optional | Splits one sync's delta into *n* sessions; shapes history |
| Recent minutes | ✅ `playtime_2weeks` | ❌ | ❌ | ✅ minutes per day, last 7 days | ❌ | ❌ | ❌ | optional (`recent_minutes`) | Exact minutes in the last 14 days on import; narrows weekly/monthly windows |
| Per-device minutes | ✅ Windows / Mac / Linux / **Steam Deck** / offline | category (PS4 / PS5 / PC) | device list only | ❌ | console of each game | console of each game | ❌ | optional | Tags each session with the device it was played on; flags offline play |
| Live "currently playing" | ✅ `GetPlayerSummaries.gameid` | ✅ `basicPresences` | ✅ `/presence` | ❌ | ✅ `GetUserSummary` | ✅ `/api/activity` | ❌ | ✅ `POST /accounts/:id/presence` | Exact session start/end; triggers a sync when you stop playing |
| Activity timestamps | ✅ achievement unlock times; purchase dates via the pasted licenses page | ✅ trophy earned times (plus first/last played) | ✅ achievement unlock times; screenshot / clip dates | — | ✅ achievement unlock times | ✅ every session, start and end | ❌ | — | Dates pre-tracking history |
| Achievements / trophies | ✅ names, icons, hidden flag, rarity | ✅ names, icons, grade, rarity, DLC groups | ✅ names, icons, gamerscore, rarity (modern + Xbox 360) | ❌ | ✅ names, icons, rarity | ❌ | ❌ | — | Kept per game, attached to sessions by time, achievement stats |
| Release date | ✅ store `appdetails` | — | — | — | — | — | ❌ | — | History can't start before release |
| Account creation date | ✅ `timecreated` | — | — | — | ✅ `MemberSince` | — | ❌ | — | History can't start before the account existed |
| Date added / purchased | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ `date_added` (CSV/JSON) | Lower bound for history |

## Steam (official Web API)

**Calls per sync:**
- **Owned games:** 1 call to `IPlayerService/GetOwnedGames` for your whole library.
- **Family games:** the same list once more with `include_family_licenses`, once a day, or at every sync when you play a borrowed game. The server asks for it; Vestigo on a phone alone does not. A game the family has and you never started is left out.
- **Profile:** 1 call to `ISteamUser/GetPlayerSummaries`, at most once a week. It gives your account creation date, persona name and privacy state.

**Presence:**
- `GetPlayerSummaries` is checked every 2 minutes (720 calls a day).
- When you stop playing, a sync runs **90 seconds later**. Steam writes playtime when a game exits, so the session is recorded with exact start and end times.

**Enrichment (runs once per game in the background, after the first import):**
- `ISteamUserStats/GetPlayerAchievements` returns the unlock time of every achievement. These are real timestamps of when you were playing, and they anchor the history estimate. Calls are spaced 250 ms apart.
- `IPlayerService/ClientGetLastPlayedTimes` returns the day each game was first played. The Steam app uses it and Steam does not document it, so nothing depends on it: when Steam gives your key nothing, or answers for another account (it answers for the key's own), it is ignored and asked again a month later.
- `ISaleFeatureService/GetUserYearInReview` (Steam's Year in Review) returns how long each game was played in each month, from 2022 on. History from before tracking is placed in those months, with only the days estimated, and what is left goes before the first of those years. Totals do not change, and neither do dates you set or play Vestigo tracked. A finished year is read once; the current one is read from December on, when Steam puts it out. It is undocumented and Steam only gives it for the key's own account, so nothing depends on it. If the review is not there or not shared, it is asked again a month later. The server reads it, a phone alone does not.
- `IStoreBrowseService/GetItems` returns release dates, 100 games per request, with the day early access began when a game had it. Hours can be dated from that day on; the full release is still shown as the release date. A game missing there is asked of the store's `appdetails`, spaced 1.6 s apart, which is within the store's limit of about 200 requests per 5 minutes.
- Games with the most pre-tracking hours are processed first, up to 400 games per run. Runs continue until every game is done.
- The achievements themselves are kept too: `GetPlayerAchievements` is asked with `l=english` (names, descriptions), `GetSchemaForGame` adds icons and the hidden flag (once per app, cached for a day, skipped once stored), and `GetGlobalAchievementPercentagesForApp` the rarity (no key, cached per app for a day). Games without stats answer errors or empty lists and simply have none.

**Limits:**
- **Web API:** 100,000 calls a day per key.
- **Store API:** about 200 requests per 5 minutes.
- **Retries:** 429 and 5xx responses are retried, and `Retry-After` is respected.

**Limitations:**
- **No session history and no purchase date.** The API only returns lifetime totals. The purchase date is on your [licenses page](https://store.steampowered.com/account/licenses/), which the API can't read: copy the table and paste it on **Date old games** (Steam dates) (`POST /api/v1/accounts/:id/licenses`). Products are matched to games by title (editions included; soundtracks, DLC and bundles are skipped), and the earliest date becomes the start of that game's history window. English month names are parsed.
- **Playtime is written when the game exits.** A game left running shows up on the sync after it closes.
- **Offline play** is reported when the client reconnects. It's tracked through `playtime_disconnected`, and sessions are tagged "includes offline play". If the delta is larger than the real time since the last sync, the excess is filed as undated history instead of an impossible session.
- **Privacy:** your profile and "Game details" must be **Public**. Presence also needs a public profile; private profiles get a clear warning.
- **Non-Steam shortcuts** are not reported. Games borrowed through Steam Families are, once you have played them.

## PlayStation (PlayStation App private API)

**Calls per sync:** about 1 request per 200 titles to `gamelist/v2/users/me/titles`. Each title includes `playDuration`, `firstPlayedDateTime`, `lastPlayedDateTime` and `playCount`.

**Authentication:**
- The NPSSO token is exchanged for an access token and a refresh token.
- Access tokens refresh automatically. The refresh token lasts about 2 months, after which you paste a new NPSSO.
- The PSN account id is read from the token for presence lookups.

**Presence:**
- `userProfile/v1/internal/users/{id}/basicPresences` is checked every minute (Sony allows roughly 300 requests per 15 minutes; this uses 15).
- When a session ends, a sync runs **15 minutes** later, because Sony's `playDuration` lags.

**Advantages:**
- **The best data of any platform.** First and last played plus launch count date your history with **high confidence**.
- **Trophy earned times** fill in when play happened between first and last played. Background enrichment maps each title to its trophy set(s) (`trophy/v1/users/me/titles/trophyTitles?npTitleIds=`, 5 titles per request), then reads earned trophies per set (`npServiceName=trophy2` for PS5, `trophy` for PS4). Calls are spaced 3.2 s apart, at most 120 per run, with 15 minutes between runs, to stay well inside Sony's limits.
- **Trophies are kept:** the earned list gives each trophy's grade and the share of players who have it; the set's own list (`trophy/v1/npCommunicationIds/{id}/trophyGroups/all/trophies`, one more request per set) gives names, details, icons and DLC groups. It is read again only when a trophy it doesn't know appears. After you play a title, its earned trophies are read again (the title's trophy sets are remembered for a day, so that is usually 1 request). The platinum counts as completing the game.
- **Launch-count deltas** split a sync window into the right number of sessions.

**Limits:** undocumented, roughly 300 requests per 15 minutes. A sync is cheap: 1 request per 200 titles.

**Limitations:**
- **PS3 and PS Vita games have no play time.** Sony keeps none for them. They come from your list of trophy sets (`trophy/v1/users/me/trophyTitles`, read once a day, by the server only: Vestigo on a phone alone does not ask), so a game needs at least one trophy earned. They show their trophies and when each was earned, and with **Settings › Games with no hours** on, their hours are estimated from those. A set shared with a PS4 or PS5 version is left to that version. PSP games had no trophies.
- **Private API:** it can change without notice. Responses are parsed defensively.
- **Lag:** `playDuration` can trail the end of a session by several minutes.
- **Cloud streaming** may not be counted.
- **Never-launched games** don't appear.

## Xbox (OpenXBL)

Microsoft has no public consumer API, so Vestigo uses [OpenXBL](https://xbl.io).

**Calls per sync:**
- 1 call to `player/titleHistory`, which gives the title list and last played times.
- 1 call to `achievements/stats/{titleId}` per title **whose last-played time changed**. Unchanged titles reuse the stored value.
- **Titles with no `MinutesPlayed` stat** (many PC / Game Pass games) report no playtime at all, so there is nothing to subtract:
  - Each finished live-presence span becomes an exact session and is added to the title's total.
  - If presence missed a session (quota pause, container down, presence off) but the title's last-played time moved, one session is recorded ending at that time. It is as long as your typical session, capped by the time since the previous play, and marked "≈ length".
  - These titles are rechecked weekly. If the stat appears, its first value is filed as history minus what was already tracked, so nothing is counted twice.
- Enrichment also reads `dvr/screenshots` and `dvr/gameclips` (2 requests, at most once a day). Capture dates are moments of real play and anchor history like achievements do. Only captures still stored by Xbox are returned, so this mostly helps recent history.
- Titles are checked most recently played first.

**Steam games on a Windows PC:** Xbox services on a PC report games started from Steam too. They can keep reporting one for hours after it closes, or report it again later with nothing running. When Steam's live presence saw a game played during a run of Xbox PC sightings of it, that run is Steam's play echoed, not Xbox play. A run is spans of the title no more than 6 hours apart.
- An echo never shows as playing now. It never becomes an Xbox session, and a sync never puts the title's minutes on it. Diagnostics list it as `skipped: "steam echo"`.
- Sessions an earlier version made from an echo are removed on start, with their minutes. This only applies to titles Xbox still reports no playtime for.
- Play on an Xbox console, and the PC Game Pass copy of a game you also have on Steam, count as before when Steam didn't play that game in the same run. The same is true when Steam presence is off.

**Hourly budget:**
- Every request is counted per account, per hour (shown on the System page).
- Syncs, presence and enrichment share the plan's limit: **150 requests an hour on the free plan**. Set your plan's limit on the account if it's different.
- Syncs keep 15% of the budget in reserve.
- Presence checks every 5 minutes (12 requests an hour) and pauses when the budget runs low.
- Enrichment, which reads achievement unlock times from `achievements/player/{xuid}/{titleId}`, only uses budget while more than 30% is left. The same reply carries the achievements (names, icons, gamerscore, rarity; Xbox 360 titles too), so keeping them costs nothing extra.
- Long lists come in pages (`pagingInfo.continuationToken`, Xbox 360 titles alike): each further page is one more request (`?continuationToken=`), asked only while more than 30% is left, at most 10 pages per title. When the budget runs out mid-title, what was read is kept and the title is read on from that page later (from the first page again if it was played since); until then its progress counts `totalRecords`, so it never shows a wrong 100%.
- A title played since its achievements were read is read again after the sync (1 request per page, at most 5 titles per run), also only above that 30% reserve.
- Titles read before achievements were kept are back-filled once: at most a quarter of the hourly limit per clock hour, never into the reserve, so presence and syncs always have room.

**Session history (server only, tried once):** OpenXBL has an activity history (`activity/history`), and an old example of it shows sessions with a start, an end and a length. Whether Xbox still fills it isn't documented.
- After the library is imported, Vestigo reads it: 1 request a page, at most 8 a sync, only while more than half the hour's budget is left.
- If it holds sessions, they take the place of estimated history at their real times. Totals don't change.
- If it's empty or refused, it isn't asked for again. After a failure it is tried again a day later. The account's diagnostics say which (`activity_history`).

**Large first import:**
- Titles that don't fit in the hour's budget are **deferred** to the next sync.
- Their time is filed as history, not as new play.
- The sync result shows a warning with how many titles were deferred.

**Limitations:**
- **Third-party service:** endpoint shapes aren't officially documented and are parsed defensively. The Xbox Home and dashboard title ids are ignored.
- **Missing playtime:** some titles (apps, some backward-compatible Xbox 360 games) have no `MinutesPlayed` stat.
- **Lag:** the stat can trail the end of a session by several minutes, so the post-session sync runs after **10 minutes**.

## Nintendo (Nintendo Store app private API)

Nintendo has no public API. Vestigo reads the play history the Nintendo Store app shows under Play Activity (the app was called My Nintendo in Japan), for the Nintendo Account you sign in with. It signs in with that app's public client (the Nintendo Switch Online app's sign-in is refused by the play history service) and says it is Vestigo: no app's User-Agent is borrowed. A Nintendo Switch Online membership isn't needed.

**Signing in:**
1. In the account form, choose **Open Nintendo sign-in** and sign in to your Nintendo Account.
2. On the "Select this account" page, don't click the button: right-click it (long-press on a phone) and copy the link (in the iPhone app, tap it: the app fills the link in). It starts with `npf5c38e31cd085304b://auth`. The link opens Nintendo's phone app, so clicking it in a browser does nothing (Chrome) or says the address is invalid (Safari). That is expected.
3. Paste it into **Sign-in link** within an hour and save. Each link works once.

Vestigo exchanges the link for a session token, which lasts about two years. The code verifier behind the link never leaves the server. If you already have a session token for the Nintendo Store app (My Nintendo) from another tool, you can paste it instead; one for the Nintendo Switch Online app does not work here.

**Calls per sync:** 3 requests. One renews the access token, one reads the play history (`app-api.znej.nintendo.com`, `play_histories`), and one reads your nickname. The play history service moved in 2025: the addresses older tools use answer a maintenance page (590) or nothing.

**Older days (optional, server only):** the play history service gives the last 7 days. If your console is linked to Nintendo's free **Parental Controls** app, that app's service has more: minutes per game per day for about a month, and a report for each month it lists.
- It needs a second sign-in, under **Get the days you played before the last week** in the account form. It asks to read the console list and the two reports, and nothing that changes a limit or a setting.
- The days replace estimated dates of play from before tracking. Your totals don't change: it is the same play.
- What is left of a game's history is then estimated before the first day Nintendo has, unless the game's own dates say otherwise. Dates you set yourself are kept.
- It is read once, in 3 requests plus 1 for each monthly report (for one console). If it fails, the normal sync carries on and it is tried again a day later.
- If several people play on the console, only yours count: by the name you type, else the only player there, else the one with your Nintendo nickname.
- Whether the app has days from before the console was linked to it is not known.

**What it gives:**
- Total minutes, first played and last played for every Switch and Switch 2 title you've played. A title played on both consoles is one game, its minutes added. Titles come in English.
- Minutes per title per day for the last 7 days. These are used like Steam's two-week counter on the first import.
- Days played per title (kept with the game).

**Limits:**
- Play history reaches Nintendo when the console is online and uploads it. That can be hours after you play, so syncs place that play in the window since the previous sync.
- No live "playing now", no achievements and no per-device minutes.
- Titles you hid from play history in the app aren't listed.
- Imported rows for Switch (CSV, JSON, GameTrack) join the synced Nintendo game of the same title instead of making a second copy.

## RetroAchievements (official web API)

**Calls per sync:** 1 request per 50 games you have played (`API_GetUserRecentlyPlayedGames`), then 1 per game played since the last sync (`API_GetGameInfoAndUserProgress`), which gives the time played in seconds.

- **First import:** the time of every game is read one by one, 100 games a sync (30 on the iPhone), with the next sync two minutes later until all are read. Games read later still count as history.
- **Profile:** 1 call to `API_GetUserProfile` a week, for the day you joined. History can't start before it.
- **Settling:** a game last played within 2 hours of a read is read once more by the next sync, because the site can add the last minutes after it moves the last played time.

**Presence:** `API_GetUserSummary` every 3 minutes. An emulator reports every 2 minutes while a game runs, so a report under 5 minutes old means you are playing. A sync runs 10 minutes after you stop.

**Consoles:** each game carries its console, so an SNES game counts as SNES play in Legends, and an SNES row of an imported file is the same copy, not a second one.

**Titles:** "Legend of Zelda, The" becomes "The Legend of Zelda", a bonus set joins the game it belongs to, and "~Hack~ Name" becomes "Name (Hack)".

**Limits:** the API documents none. Vestigo keeps to 1,000 requests an hour and spaces them 300 ms apart.

**Limitations:**
- **Only play in an emulator signed in to RetroAchievements**, in a game the site knows.
- **Older time is the site's estimate:** play from before it kept sessions is worked out from your unlocks.
- **RetroArch started from Steam** is counted by Steam too, as the game "RetroArch". Exclude that game to count the time once.
- **Points** are not shown, because Vestigo adds points up as Xbox gamerscore.

## RomM (your own server)

**Calls per sync:** `GET /api/users/me`, 1 per 1,000 play sessions (`GET /api/play-sessions`), then 1 per game with a new session (`GET /api/roms/{id}/simple`) for its name, console and cover.

- **Sessions, not totals:** RomM keeps the start, end and time played of each session, so nothing is estimated. Every session is written once, at its real times, and a game's total is their sum. Paused time is left out.
- **Late uploads:** a device that was offline sends its sessions later. They are found by their id and dated when they were played.
- **Nothing twice:** a session that overlaps one another copy of the game already has is left out.
- **Your changes stay:** a session you edit or delete in Vestigo is not written again.
- **A server set up again** starts its ids over. Its games become copies of their own, and a session already read is not repeated.
- **Consoles:** each game carries its console, as with RetroAchievements.

**Presence:** `GET /api/activity` every 2 minutes, your own play only. A sync runs 1 minute after you stop.

**Token:** a client API token with `me.read`, `roms.read`, `roms.user.read` and `devices.read`. Vestigo only reads.

**Limitations:**
- **Only play RomM was told about:** its web player, and apps or devices that send it play sessions.
- **RetroAchievements** can count the same play. Exclude one of the two copies on the game page.
- A session deleted in RomM after a sync stays in Vestigo.

## GameVault (your own server)

**Calls per sync:** sign in (`GET /api/auth/basic/login`), `GET /api/users/me`, 1 per 500 games you have played (`GET /api/progresses`), sign out (`POST /api/auth/revoke`).

- **Counting:** the GameVault app adds a minute to a game's total for every minute it runs, so a check during play counts what was played so far.
- **Sign-in:** your username and password there. Each check signs in and out again, so no sessions pile up on your server. Vestigo only reads.
- **A server set up again** starts its ids over. Its games become copies of their own.

**Limitations:**
- **Only play started from the GameVault app.**
- **No live status:** sessions are timed from your syncs, so checking more often gives closer times.
- An account with single sign-on only has no password to use here.

## Lichess (official API)

**Calls per sync:** `GET /api/user/{name}` for the time you have spent playing (`playTime.total`), and when it moved, `GET /api/games/user/{name}?max=1` for the end of your last game.

- **One game:** Lichess gives one total for all variants and speeds, so all your chess is one game, "Lichess".
- **No key:** everything read is on your public profile.
- **History** cannot start before the day you joined.

**Presence:** `GET /api/users/status` every 2 minutes. A sync runs 5 minutes after your last game.

**Limitations:** puzzles, studies and analysis are not in the time Lichess reports.

## Guild Wars 2 (official API)

**Calls per sync:** `GET /v2/account` and `GET /v2/characters?ids=all`.

- **Total:** each character's `age` is the seconds it was played. The game's total is their sum.
- **Deleted characters** leave the API's list. The time of one deleted after you connected is kept, so the total never drops.
- **Last played** is the latest change to a character, and history starts when your oldest one was made.

**Limitations:**
- There is no live "currently playing".
- A game started through **Steam** is counted by Steam too. Exclude one of the two copies on the game page.

## Questarr (your own server)

**Calls per sync:** `POST /api/auth/login`, `GET /api/integration/library` for names and covers, and `GET /api/stats/play-time/export?format=json` for every play session.

- **Sessions, not totals:** each one has a start and an end, and is written once at those times. Sessions from Questarr's timer, ones added by hand and ones Playnite sent are read.
- **Left out:** the sessions Questarr works out from Steam's or another store's totals. They are guesses, with no real times.
- **Nothing twice:** a game that Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here is left to that account. A sitting that overlaps one the game already has is the same sitting.
- **Your changes stay:** a session you edit or delete in Vestigo is not written again.

**Sign-in:** your Questarr username and password. Its API keys cannot read play sessions.

**Limitations:**
- A session changed or deleted in Questarr after a sync stays as it was read.
- A game that was read from Questarr first, and from another account later, keeps the sessions already here.

## Chess.com

**Calls per sync:** `GET /pub/player/{name}`, `/games/archives`, and `/games/{year}/{month}` for the months since the last game read (all of them the first time, 60 a sync, 12 on the iPhone). One request at a time, no key.

- **Sessions, not totals:** Chess.com gives no time played, but every live game has a start and an end. Games less than 5 minutes apart are one sitting, and its minutes are the time in games alone.
- **Left out:** daily games, which last days without being play.

**Limitations:**
- Puzzles, lessons, bots and analysis are not in what Chess.com publishes.
- Its lists are refreshed every 12 hours or so.

Vestigo is not affiliated with Chess.com.

## Online-Go

**Calls per sync:** 2 or more. `GET https://online-go.com/api/v1/players/?username={name}`, then `GET /players/{id}/games/`, 50 finished games a page, oldest first. No key.

- **Sessions, not totals:** each live game has a start and an end. Games within 5 minutes of each other are one sitting, written once.
- **The first sync** reads up to 40 pages (10 on the iPhone), and the next ones go on from there. After that only the newest pages are read.
- **Left out:** correspondence games, game files (SGF) added to a library, and games said to have lasted over 12 hours.

**Limitations:**
- Puzzles, reviews, demo boards and watching games are not in what it lists.

Vestigo is not affiliated with Online-Go.com.

## ActivityWatch (your own PC)

**Calls per sync:** `GET /api/0/buckets/`, the latest event of each window watcher, and `POST /api/0/query/` for the windows of the programs you named, a year at a time.

- **Your list decides:** only programs you name are asked for. No other window, title or website leaves ActivityWatch.
- **Sessions, not totals:** the time a game's window was in front. Leaving it for up to 5 minutes does not end the sitting, and the minutes are those in front alone. A sitting is written once it has been over for 10 minutes.
- **A program added later** brings its whole history with it.
- **Nothing twice:** a game Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here is left to that account, and a sitting that overlaps one the game already has is the same sitting.

**Reaching it:** ActivityWatch only answers its own PC until you set its server's address to `0.0.0.0` in its settings file. Anyone on your network can then read it, unless you also give it an API key.

**On the iPhone:** not offered. A phone is rarely on the same network as the PC while it is on, so this is for a server.

**Limitations:**
- A game left open in front, paused, counts as played.
- While the PC is off nothing is read. The next sync catches up.

## Home Assistant (as a source)

**Calls per sync:** `GET /api/`, `GET /api/states/{sensor}` for each sensor you named, and `GET /api/history/period/{from}` for each, 30 days at a time (a year back the first time).

- **Your list decides:** only the sensors you name are asked for. One listed alone says which game is on (`sensor.pc_now_playing`). One with a game after it is on while that game runs (`binary_sensor.hades_running = Hades`).
- **Sessions, not totals:** each spell a sensor names a game. A break of up to 5 minutes does not end the sitting, and the minutes are those it was named alone. A sitting is written once it has been over for 10 minutes.
- **Nothing twice:** a game Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here is left to that account. Two sensors that see the same play count it once. The sensors Vestigo itself fills in there are refused.

**Limitations:**
- Home Assistant keeps 10 days of history unless its recorder is set to keep more.
- Every state of a sensor listed alone is taken for a game, except ones like idle, off and unavailable. A sensor that shows any window or program does not fit: use ActivityWatch for that.
- A spell of over a day without a break is taken for a stuck sensor and left out.

## RescueTime

**Calls per sync:** `GET /anapi/data` once for each program you named (up to 40), or three times each on the first sync, which reads three months.

- **Only what you name:** each program is asked for by its own name (`restrict_thing`), so nothing else RescueTime logged is read.
- **Five-minute parts:** RescueTime answers with the seconds each program was used in every five minutes. Parts next to each other become one sitting, whose minutes are the time used.
- **Late data:** a computer sends its log every 3 to 30 minutes, so a sitting is written once it has been over for an hour. One that was offline for up to a week is still read in full.

**Limitations:**
- RescueTime gives times without a time zone. They are taken for the server's own, so set the server (`TZ`) to the time zone RescueTime uses.
- A game Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here is left to that account.
- RescueTime does not publish a rate limit.

## Zaparoo (your own device)

**Calls per sync:** `POST /api/v0.1`, method `media.history`, 100 sessions a page: one page as a rule, all of them the first time.

- **Exact sessions:** every launch comes with its start, its end and the time played. One still running waits until it has ended.
- **Letting Vestigo in:** Zaparoo answers other computers only when their address is in `allowed_ips` under `[service]` in its `config.toml`. Devices other than MiSTer, MiSTeX, Batocera, LibreELEC and ReplayOS also ask for a key from `api_keys` in `auth.toml`. The connection is not encrypted, so use it on your home network only.
- **Nothing twice:** a game RetroAchievements reads here is left to that account, and a session that overlaps one the game already has is the same session.

**Limitations:**
- Play whose times Zaparoo only estimated is left out.
- A device with no clock of its own can keep a wrong date until it is online.

## muOS (your own handheld)

**Calls per sync:** 1. `GET /state/tracker.json` from the handheld's Web Dashboard.

- **Exact sessions:** since Andromeda (2606.0) muOS keeps each session's start and length, and each is written once.
- **Time with no session:** play from an older version is only in a game's total. It comes in as history without dates. A game with no sessions at all, such as one played in a separate emulator, is compared from one sync to the next.
- **When it is off** nothing is read and nothing changes. The next sync that finds it on catches up.
- **Nothing twice:** a game RetroAchievements reads here is left to that account, and a session that overlaps one the game already has is the same session.

**Limitations:**
- A dashboard with a password cannot be read.
- Once a game has sessions, later play of it that muOS lists no session for is not added.

## Lishogi

**Calls per sync:** `GET /api/user/{name}`, and the latest game when the total changed. With presence on, `GET /api/users/status` every 2 minutes. No key.

Lishogi runs on a fork of Lichess' software and gives the same answers, so it is read as [Lichess](#lichess-official-api) is: `playTime.total` is the seconds spent playing, compared from one sync to the next.

Vestigo is not affiliated with Lishogi.

## Destiny (Bungie)

**Calls per sync:** about 4, with your own API key. `POST /Destiny2/SearchDestinyPlayerByBungieName/-1/` finds the player, and `GET /Destiny2/{type}/Account/{id}/Stats/` reads the numbers, once for each platform you play Destiny on when cross save is off. `GET /d1/Platform/Destiny/Stats/Account/{type}/{id}/` does the same for the first Destiny on Xbox and PlayStation; with cross save on, `GET /Destiny2/{type}/Profile/{id}/LinkedProfiles/` finds those accounts.

- **Numbers only.** This account has no games and adds no hours: those come from Steam, Xbox or PlayStation. Its numbers show on each Destiny game's page, whichever of them it was played on, and on the Destiny series page.
- **All characters together,** the way Bungie adds them up. Without cross save, the platform with the most time in activities is shown.
- **Most used weapon** is the kind with the most kills.
- **PvP** is what Bungie counts as player against player.

**Limitations:**
- Your Destiny history must not be private on bungie.net.
- Bungie still answers for the first Destiny but calls that part unsupported. If it stops, the numbers last read stay.
- Bungie's terms allow this for apps that are free. Keep your key to yourself.

Vestigo is not affiliated with Bungie.

## itch.io

**Calls per sync:** `GET /profile`, the pages of `GET /profile/owned-keys`, your collections, and one `GET /profile/game-sessions/summaries/{game}` for each game asked about, at most 240 and five a second. These are the calls itch.io's own app makes ([go-itchio](https://github.com/itchio/go-itchio)); its public API pages do not describe them.

- **Total and last played** come from the itch app, which reports how long each game ran.
- **Taking turns:** the 100 games played last are asked about in every sync, new ones right away, and the others 60 at a time. A game that gives no answer three times takes turns too. A total that grew since a game was last asked about is play from in between, ending when itch.io says the last session did.

**Limitations:**
- Only play started from the itch app counts: not the browser, and not a download you run yourself.
- itch.io lists what you bought or claimed. A free game is found when it is in one of your collections.
- Tools, assets, books, comics and soundtracks are left out.

Vestigo is not affiliated with itch.io.

## GOG, Epic and other PC games (through Vestigo PC Game Tool, Alpha)

GOG's user agreement doesn't let other programs collect from its services, Epic has no official way to read play time, and Battle.net, EA, Ubisoft, Riot, Amazon and Rockstar offer none at all. So nothing is asked of a store. What the PC itself knows is enough: GOG Galaxy's `galaxy-2.0.db`, Heroic's `store/timestamp.json`, Lutris's `pga.db` and Prism Launcher's `instance.cfg` files hold hours, and Windows knows which game is running.

- **Windows** uses [a readable script](../public/helper/windows.ps1) and the Windows compiler. The app starts at sign-in. Right-click the tray icon to view the destination, change what you share, pause or quit. Galaxy-only mode reads launcher history without looking for running games.
- **With PC games enabled, how it sees a game:** every 30 seconds it takes the list of running programs. For one it hasn't seen before it asks Windows for the file's path, with the least right there is (`PROCESS_QUERY_LIMITED_INFORMATION`). A program counts when it is in a game's folder and has a window. Launchers, crash reporters, updaters and anti-cheat don't count. Windows itself says to the second when the program started and ended.
- **Where games are** comes from what the stores wrote in the registry, Epic's manifests, optionally Steam's `appmanifest` files, the `MicrosoftGame.config` of an Xbox PC game, `Games` folders on fixed drives, and the folder you name. For every other launcher it asks the list of games Windows keeps itself (`GameConfigStore`), and leaves out browsers, players and editors that got in there.
- **Optional Steam and Xbox timing:** with the account connected, its total counts and the tool only adds when the game ran. It goes into the same live play the account reports, so a console or another PC is not disturbed. The number of the Steam account signed in on the PC goes along, and play of a Steam account that isn't in this library is ignored. Without the account connected, those games count under PC games, and move to the account once you connect it.
- The helper signs in to no store, listens on no port, reads no game memory and does not update itself. In Accounts, pause reports for a single PC or disconnect it. A local pause stops even the periodic check for resume or disconnect.
- **Vestigo PC Game Tool on Linux** is one Python script, [`public/helper/launchers.py`](../public/helper/launchers.py), for Python 3.6 or later with nothing to install. A systemd timer of the user starts it every ten minutes, or cron where there is no such timer. It reads Heroic, Lutris and Prism Launcher, installed normally or from Flathub, and needs no root. A Steam Deck has all it needs.
- **What they send** to `POST /api/v1/galaxy/report`: names, minutes and last play from a launcher's record, and the store, name, start and end of each game seen running. From Galaxy also the GOG user number they belong to and which ids are extras. Galaxy's record holds other stores' games and sign-ins too, and those are never read into a message.
- **Setup and reports.** Copy the command and verify the destination. Paste the separate private key only into the hidden prompt. The command checks the script digest. Use HTTPS to protect setup and play data. Signing authenticates reports and responses without encrypting the traffic. Windows protects the reporting key for the current user. Linux stores it in a file only that user can read. Linux also supports `--pause`, `--resume`, `--share=galaxy`, `--share=pcgames`, `--share=galaxy,pcgames` and `--remove` on the installed script.
- **When Vestigo is away,** sessions wait on the PC, up to a thousand of them.
- **A game both see:** when Galaxy runs and counts a GOG or Epic game, its minutes come from Galaxy and its start and end from what was seen running. Nothing counts twice.
- **Totals** go through the same engine as Steam's. A look that finds nothing new only moves the start of the next session's window, and adds no line to the sync history.
- **Last played:** Heroic and Lutris write when a game closed. Galaxy doesn't say whether its time is a game's start or its end. The first sitting of 30 minutes or more that appears between two looks shows which, and every later one is placed by it.
- **Heroic's totals** can include play from other computers, because Heroic takes over the store's own total when you open a game's page. Time that arrives without new play on that computer is added as history, not as a session.
- **Several computers** can send to the same accounts. The highest total of a game counts, and each computer's play is placed since its own last look, so a Steam Deck that was offline keeps its evening.
- **Joining:** games imported before from Galaxy's file, Heroic, Lutris or Playnite become the account's, with their hours counted once. Trackers such as GameScrobbler leave these games to the account.

Limits:

- Windows and Linux, not a Mac. Play the launcher or tool didn't see isn't here.
- On Windows, games other than GOG's and Epic's count from the day the tool is set up. On Linux there is no playing now, and a game started inside another launcher, such as Battle.net under Lutris, counts as that launcher's time.
- Smart App Control in Windows 11 blocks programs without a paid signature, this one too.
- A game left open counts as being played, as in Steam.
- One GOG user a library: a PC where somebody else is signed in to Galaxy is refused. Heroic and Lutris don't say who played.
- Play that each computer counted only for itself isn't added up: Lutris on two computers, Epic in Galaxy, or Heroic with its play time sync turned off.
- On one computer, Heroic's and Lutris's times for the same game are added together.

## Tachi (Kamaitachi and Bokutachi)

**Calls per sync:** 2. `GET /api/v1/users/{name}` and `GET /api/v1/users/{name}/sessions/calendar`, which lists every session of every game. No key.

- **Sessions** are the site's own: scores less than two hours apart, from the first to the last. Each is written once, three hours after its last score, when it can no longer grow.
- **One game each:** single and double play, or pad and keyboard, count as one game.

**Limitations:**
- A break of up to two hours between songs counts as play, and the song before the first score does not.
- A session with a single score has no length and is left out.

Vestigo is not affiliated with Tachi.

## GameScrobbler

**Calls per sync:** `GET /v1/me`, `GET /v1/me/sessions` (the last two weeks, the first time all of them), and about once a day `GET /v1/me/library`, 100 a page.

- **Sessions** are written once, with their real start and end. One GameScrobbler marks as not counting is left out.
- **Time with no session:** what a game's total holds beyond its sessions was played before GameScrobbler watched. It comes in as history without dates. After the first sync, a change to it counts once two daily readings agree.
- **Estimated times:** a session whose times GameScrobbler estimated counts the same way, without dates.
- **Nothing twice:** a game Steam, Xbox, PlayStation, Nintendo, RetroAchievements, RomM, GameVault, Drop or Gaseous reads here is left to that account, and a session that overlaps one the game already has is the same session.

**Limitations:**
- Personal tokens always expire: after 90 days, unless you choose longer.
- GameScrobbler's API terms are a draft. It says apps cannot send play to it yet, so Vestigo only reads.

Data from GameScrobbler. Vestigo is not affiliated with it.

## TETR.IO

**Calls per sync:** 1. `GET https://ch.tetr.io/api/users/{name}`, the public TETRA CHANNEL API. No key.

- **One game:** `gametime` is the seconds played in all modes, on and offline. A sync compares it with the last one.
- **Hidden play time** (`-1`) is an error that says so, never 0 minutes.
- **When it was played:** TETR.IO does not say, so play is placed between two syncs.

Vestigo is not affiliated with TETR.IO.

## Drop (your own server)

**Calls per sync:** 2. `GET /api/v1/user` and `GET /api/v1/collection/default`, your library with the play time of each game.

- **Counting:** the Drop app reports how long a game ran, and the server keeps one total. A sync compares it with the last one.
- **Token:** one with `read` and `collections:read` is enough. Vestigo only reads.

**Limitations:**
- **Only play started from the Drop app**, and only games still in your Drop library.
- An older Drop server that does not share play time says so when you connect.

## Gaseous (your own server)

**Calls per sync:** sign in, who you are, the consoles in your library, 1 per console for the games you have played, and 1 per played game (`GET /api/v1.1/Statistics/Games/{id}`).

- **Counting:** while a game runs, its page adds a minute every minute. A sync compares each game's total with the last one.
- **One console at a time:** a game kept for two consoles shows the play time of only one of them in Gaseous's full list, so Vestigo asks per console and then takes the game's own total.
- **Sign-in:** your username and password there. A refused one is not tried again until you change it, because Gaseous locks a user after several wrong tries.

**Limitations:**
- **Only matched games.** Gaseous gives no play time for a file it has not matched to a game.
- **Matched again to another game:** it shows up in Vestigo as another game.
- A user with two-step sign-in, or one that signs in only through another service, cannot be used.

## Custom accounts / API push

Use these for Switch spreadsheets, Playnite, emulators, Epic, GOG and so on. Push lifetime totals to `POST /api/v1/accounts/:id/report`. Optional fields:
- `last_played_at`
- `first_played_at`
- `date_added`
- `play_count`
- `recent_minutes` and `recent_days`
- `device`

Reports are compared with the previous one exactly like platform syncs. To get exact session times, send presence to `POST /api/v1/accounts/:id/presence` (for example from a Home Assistant automation). For a console on a smart plug you need none of this: the [Home Assistant integration](https://github.com/cmgfender/vestigo-homeassistant) watches the plug and Vestigo asks which game it was.

## History models: each platform's reporting semantics, built into the design

The platforms don't just expose different fields. They **report history in functionally different ways**, and those differences decide what a change in the totals means. Each provider declares a `profile.history` (see `src/providers/*.js`). The sync engine interprets every report through that profile (`src/services/model.js`), so there are no platform `if`s in the engine.

| Property | Steam | PlayStation | Xbox | Custom | Why it matters |
|---|---|---|---|---|---|---|---|
| `update`: when totals change | `on-exit` | `delayed` (15 min) | `periodic` (10 min lag) | `on-report` | Determines which real-time window a delta covers. Also whether a running session is already in the total. |
| `last_played`: what the timestamp marks | **start** (launch) | end | end (latest activity) | configurable | Sessions are pinned from the start on Steam and from the end elsewhere. Pinning Steam by the end would shift every session by its own length. |
| `recent`: rolling counter | 14 days (strict) | – | – | optional | Minutes beyond the counter can't be recent, so they were offline play uploaded late. The counter also narrows weekly and monthly windows. |
| `play_count`: launches | – | ✅ | – | optional | A delta with *n* new launches becomes *n* sessions. |
| `first_played` | – | ✅ | – | optional | Gives history a hard start date. |
| `devices`, `offline_counter` | Win/Mac/Linux/Deck, offline | – | – | optional | Tags each session's device and flags late-uploaded offline play. |
| `single_title`: one game at a time | ✅ | ✅ | ✅ | – | A later launch of any game caps the previous session. |
| `grouping` | – | concept id | – | – | PS4 and PS5 versions are one game. |
| `complete_library` | ✅ | ✅ | unless titles were deferred | – | A title missing from a complete report is marked "no longer in library". |

### Rules derived from the models

Steps 1–7 are tried in order; steps 8–11 are checks that apply throughout.

1. **Window:** a report at time *t* describes play up to *t − lag*. A delta between reports at *t₁* and *t₂* therefore covers *(t₁ − lag, t₂ − lag]*.
2. **Capacity:** on-exit and delayed platforms deliver a whole session at once, even if it started before the window. A delta may therefore exceed the time since the last sync by up to one maximum-length session without being called "late".
3. **Presence spans:**
   - Spans become **exact** sessions. Presence is ground truth for when a session ran.
   - On on-exit and delayed platforms, only spans that ended at least *lag* ago are used. Periodic platforms (Xbox) can use running spans, and a later report extends the *same* session.
   - Every recorded session **claims** the spans it covers, so a span is never used twice.
   - A pinned session confirmed by a span is upgraded to exact.
4. **Launch counter** (PSN): a delta with *n* new launches becomes *n* sessions, and the last one is pinned.
5. **Continuation** (periodic platforms): a delta that touches a session cut off by the previous report extends that session.
6. **Pinning by last played** (start or end, per the model):
   - **Steam's launch time only proves when the *last* session started.** If the delta doesn't fit after it, or is longer than the player's long sessions, a typical-length session is placed at the launch and the rest just before it.
   - Xbox and PSN get the mirror rule around the end time.
   - **Typical lengths are learned** from the player's own exactly observed sessions. Defaults: 120 min median, 240 min long.
7. **Days without a sync** (a window over 30 hours: the iPhone app not opened, a server that was off): the minutes are never piled onto one day. They are spread evenly over days of the gap (about one sitting a day, the last-played day always one of them and never below the others, at most 10 h a day; days live presence watched keep what it saw), and the lump is asked about on Home and the game page: "Which days did you play?" (`GET/POST /api/v1/which-days`, a fix that can be previewed and undone). Less than 30 minutes, or one launch on a launch-counting platform, is one sitting at the last-played time. Integer minutes are allocated exactly, so no minute is ever lost to rounding.
8. **Self-repair:** if a new delta pins to a launch time that was already used, the earlier pin was a session still running at that report. It is moved to before the launch.
9. **Strict recent counter** (Steam): minutes beyond `playtime_2weeks` are offline play uploaded late. They become undated history instead of being crammed into the window.
10. **Calibration:** whenever presence shows exactly when a session ran, the account checks whether the platform's last-played timestamp sat at that session's start or end. After 3+ observations agreeing ≥75%, the learned meaning overrides the declared one for that account. If a platform changes its behaviour, Vestigo follows it.
11. **Totals never go down:** a total lower than before is ignored. It is almost always a glitch (an empty stat, a bad report) that comes back later, so the total keeps its high-water mark and only play above it is new. Nothing is counted twice when it recovers.

### Measured accuracy (ground-truth simulation)

`test/simulation.test.js` generates random play histories:
- evenings, with sessions crossing midnight
- repeat sessions of the same game
- long sessions
- sessions still running at sync time

A simulated platform then reports each history exactly the way the real one does, and the real engine processes the reports. Results over 24 random 3-week histories per scenario:

| Scenario | Tracked minutes | Sessions | Minutes on the wrong day (avg / worst) |
|---|---|---|---|---|---|---|---|
| Steam, daily sync + presence | exact | 1:1 with real sessions, exact times | 0.06% / 0.11% |
| PlayStation, daily + presence | exact | 1:1, exact | 0.10% / 0.20% |
| Xbox, hourly + presence (long sessions split across reports) | exact | 1:1, exact | 0.16% / 0.28% |
| PlayStation, daily, no presence | exact | 1:1 (launch counter) | 0.5% / 3% |
| Xbox, daily, no presence | exact | close | 1.7% / 6.5% |
| Steam, daily, no presence | exact | close; launch times exact | 3.7% / ~10% |
| Steam, weekly, no presence | exact | – | ~33% (a weekly total carries no day-level information) |

Across all runs:
- Totals are exact.
- No session overlaps another or lies in the future.
- Calibration learns "start" for Steam and "end" for PlayStation.
- A deliberately mis-declared model is corrected by calibration.

### Long-run verification (6 months, all imports, one database)

`test/longrun.test.js` covers half a year of play in one database. It runs in New York by default, crossing both DST changes, and is repeated in UTC, London, Tokyo and Auckland. The scenario includes:

- **Steam:** an initial import with 400 days of prior history, including legacy titles that report no timestamps.
- **CSV:** a Switch spreadsheet with first/last played dates and launch counts, plus a row duplicating a Steam game.
- **JSON:** an import with explicit sessions, imported twice.
- **PlayStation:** connected two months in, so part of its history overlaps months already tracked.
- **Xbox:** connected three months in. Titles deferred by the hourly budget arrive an hour later as back-fill.
- **Steam during the run:**
  - a game bought and played the same evening
  - offline play uploaded 25 days later
  - a refund
- **Manual sessions** logged through the API.
- **An export, then an import into a fresh instance.**

The checks are exact:
- **Per title:** every title's sessions (tracked + dated history + undated) add up to the platform's total.
- **Rollups:** they equal the sessions, with nothing pending.
- **History vs tracked:** each account's history equals what it reported when connected. Its tracked play equals everything after that.
- **Late uploads:** offline play uploaded late is identified exactly as late.
- **Agreement:** the stats API, year in review, heatmap and lifetime totals all agree with the database.
- **Duplicates:** the duplicated spreadsheet row is flagged, and excluding it makes the lifetime total equal the true total.
- **Round trip:** export → import preserves lifetime totals, tracked minutes, exclusions, hidden games, cover art, first-played / date-added dates and your history choices (Don't chart, a first-played window, a confirmed estimate - its exact days in JSON, its window in CSV). A choice you already made here is never replaced by a file's.

Accuracy over those 6 months:

| | Steam | PlayStation | Xbox (no presence) |
|---|---|---|---|---|---|---|---|
| Tracked minutes on the wrong day | 0.04% | 0.04% | 0.02% |
| Pre-tracking history in the wrong **month** | 23% | 14% | 27% |
| … with the learned play style (only 4 fully tracked games) | 23%¹ | 12% | 27%¹ |
| … plus the pasted licenses page | 12% | | |
| … plus achievement times | 9.6% | | |
| Switch spreadsheet history in the wrong month (first/last dates) | | | 26% → 24% with the learned style |
| Busiest day of estimated history (all games) | ≤ 9.4 h (cap 12 h) | | |

¹ When only last played is known, the learned style is used only once 20+ games are behind it. With a handful of games, a start-less guess did more harm than good in testing.

#### Learning the player's style

The biggest error left after the evidence is used up is *how* a player spreads a game's hours, which differs a lot between people. So Vestigo learns it from the player's own data (`learnStyle` / `learnStyleFromDb` in `inference.js`):

- **Teachers:** games tracked from their very first session (no pre-tracking time) that have gone quiet for 30 days, plus history entries with 8+ achievement/trophy times. Each is kept as a compact signature: total minutes, span, the share of minutes in each twentieth of its life, and the share by days before its last session.
- **Use:** a game is dated like the k = 8 most similar teachers (by size, and by span when the start is known), blended with the default shape by evidence: weight = games / (games + 5).
- **Updates:** relearned after syncs (at most every 10 minutes), enrichment, imports and the licenses paste. When the style shifts by 20%+ (or is learned for the first time), all history is re-dated. Settings → "Learn my play pattern" turns it off.

Measured on simulated players (history known from first/last played, month-level error), learning from 30 of the player's games:

| Player | Default shape | Learned style | Best possible² |
|---|---|---|---|---|---|---|---|
| Burst then taper | 26% | 21% | 17% |
| Steady sporadic play | 19% | 13% | 13% |
| Short binges | 24% | 11% | 12% |
| Mixed | 24% | 22% | |

² An oracle that knows the generator exactly and only has the same first/last dates.

The same work fixed a flaw in spreading: days that would get under 15 minutes used to be dropped and their minutes moved to the busiest days, which erased long low-intensity tails. They are now gathered into nearby days instead. The default shape (`SHAPE`) was re-tuned for that. Neither was tuned against the long-run scenario.

What remains is information the platforms simply don't provide. The clearest case is two Steam sessions of the same game between two daily syncs: only the later launch time is reported. **Enable live presence (the default) for exact sessions.** Without it, sync more often for better day placement.

Simulator assumptions, which the self-calibration and the logged sync details let you check against reality:
- PSN updates `playCount` together with `playDuration`.
- Xbox flushes `MinutesPlayed` in about 5-minute steps, with about a 10-minute lag.
- Steam stamps `rtime_last_played` at launch.

## How pre-tracking history is dated (no import-day spikes)

When a game is first seen with existing playtime, that time is history, not play. It is dated from the evidence above (implemented in `src/services/inference.js`):

1. **Window:**
   - **End:** last played. It never extends past last played or past the start of tracking.
   - **Start:** first played, else the first achievement/trophy/capture, else the date added (CSV, or the Steam licenses page). If none is known, the start is estimated from a plausible pace of play, or from how far back the player's similar games reach once 20+ are learned.
   - **Lower bounds:** release date and account creation date.
2. **Shape:**
   - The player's learned style when available (see above); otherwise play is assumed to be intense after starting a game and to taper off, with a bump near the last session.
   - Achievement unlock days get extra weight.
   - With Steam's 2-week counter, those minutes go exactly into the last 14 days.
3. **Realistic days:**
   - Each game is capped at 10 hours a day.
   - All games together are capped at **12 hours a day**, and the budget is shared across the whole library. Games with the best evidence are placed first, so a 2,000-game import never stacks 40 hours onto one Saturday.
   - Days with only a few minutes are gathered into nearby days, so quiet stretches keep their share.
4. **Result:**
   - Stored as **estimated** sessions with a confidence of high, medium or low.
   - **In charts:** included, drawn hatched.
   - **Never counted in:** streaks, today, this week, session counts or averages.
   - **Undatable time:** kept as undated history, which counts toward lifetime totals only.
5. **Re-dating:**
   - **Automatic:** whenever new evidence arrives (achievements or release dates from background enrichment).
   - **Manual:** the **Date old games** page ranks games by uncertain hours (low-confidence + undated, medium at half weight) and takes a year / quarter / month answer per game (`GET /api/v1/history/review`). Exact dates can be set on the game page, or choose "Don't chart".
   - **Everything at once:** from the System page.
