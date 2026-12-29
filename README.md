# Vestigo

**Vestigo Play Tracker** — formerly PlayTracker. Every session leaves a trace.

A self-hosted game playtime and session tracker for Docker and Unraid. It's fast, mobile-friendly and has a full API.

**Official site:** [charleschuckcharlie.com/vestigo](https://charleschuckcharlie.com/vestigo)

**Have an iPhone, iPad or Apple TV?** [Join the free beta on TestFlight](https://testflight.apple.com/join/KudQVe3r) and help test the apps ([screenshots and how to join](#help-test-ios-and-apple-tv))

<p align="center">
  <img src="docs/screenshots/home.png" alt="Vestigo Today page: hours in the last 7 days, quick fixes and a pick for what to play next" width="100%">
</p>

**New here?** [How it all works](#how-it-all-works) explains Vestigo from the beginning, and the [tutorials](#tutorials) go step by step: [the first ten minutes](#1-your-first-ten-minutes), [connecting accounts](#2-connect-your-accounts), [old games](#6-add-the-games-you-grew-up-with), [fixing a mistake](#8-fix-a-mistake) and [when something looks wrong](#when-something-looks-wrong).

**On iPhone, iPad and Apple TV:** [Vestigo Play Tracker](https://charleschuckcharlie.com/vestigo) is the native app for this server. Use it with your server, or with a library on your iPhone or iPad. The paywalls are removed: every feature is open, on Apple TV too. [Support and setup guide](https://charleschuckcharlie.com/vestigo/support).

Steam, Xbox and PlayStation tell you **how long you've played in total**, but not **when**. Vestigo saves your lifetime playtime on a schedule (hourly, daily, weekly, monthly or every *X* days/hours). The difference between two snapshots becomes a **play session**.

- **Platforms:** connect as many accounts as you like, and each syncs on its own ([what each one needs](#connecting-platforms)).
  - **Consoles and stores:** Steam, Xbox, PlayStation and Nintendo Switch.
  - **Retro games and your own servers:** RetroAchievements, RomM, GameVault, Drop, Gaseous, Questarr, Zaparoo (MiSTer and handhelds) and muOS handhelds.
  - **Single games:** Lichess, Lishogi, Chess.com, Online-Go, TETR.IO, Guild Wars 2, and rhythm games through Tachi.
  - **PC games from other stores:** itch.io, GameScrobbler (Epic, GOG, EA, Ubisoft and Battle.net) and ActivityWatch or RescueTime (any game on your own PC). Home Assistant adds any game one of its sensors sees.
  - **Anything else:** a **custom account** you push totals to over the API.
  - **Several accounts on one platform:** two PlayStation or three Xbox accounts sit side by side, each with its own name and its own hours. A game two people own is one page with the sum.
- **Add a game by hand:** Vestigo looks the title up in your library and on IGDB as you type (cover, release date, platforms), and takes where you played it and the hours you played before: over a year or period you give (an N64 game played 1997–1998), on exact dates, or left undated when you are not sure.
- **Imports:** bring in what other apps know, from Playnite, GOG Galaxy, RetroArch, Batocera, LaunchBox, Heroic, Lutris, HowLongToBeat, GameTrack and more, or from any spreadsheet. A preview shows the hours before anything is saved ([the full list](#importing-history)).
- **Live presence:** Vestigo watches what you're playing right now on Steam, PlayStation and Xbox.
  - Sessions get **exact start and end times**.
  - A sync runs right after you stop playing.
  - The dashboard shows a "Playing now" card.
- **Play timer:** for play no platform reports (a retro console, a handheld emulator, a friend's PlayStation). Start it from Add play, a game's ⋯ menu or search, pause it, and stop it from any device: the time becomes a session with exact times. It runs on the server, so it survives a closed tab or a restart. A game a linked account already counts asks first, so nothing is counted twice.
- **Smart history:** existing hours are dated from first/last played, launch counts, achievement times and release dates, instead of spiking on import day. See below.
- **Captures:** your screenshots and clips from a read-only folder on your server, by month or by game, full screen, and on each game's page. Vestigo works out the game from the file's name and asks when it can't tell. Your files are only read, never changed, and **On this day** brings back captures from earlier years ([set it up](#screenshots-and-clips)).
- **Achievements and trophies:** names, icons, rarity, gamerscore and trophy grades from Steam, Xbox, PlayStation and RetroAchievements, with progress and 100% / platinum per game. Where Xbox counts towards a locked one, you see how far along you are (37 of 50), and which are closest to unlocking. Each unlock is shown in the session it happened in (or the dated history), and stats show unlocks over time, the rarest ones and completed games. They are read with the requests that date your history and again after you play.
- **Session detection:**
  - Deltas between syncs become sessions.
  - When a platform reports a "last played" time (Steam, Xbox, PSN), the session is pinned to it.
  - When it doesn't, the minutes are spread across the sync window, so weekly or monthly syncs still give sensible daily charts.
  - Deltas below a threshold build up until they're big enough.
  - Impossible deltas (more playtime than wall-clock time since the last sync) are clamped.
- **Mass initial imports:** your existing hours never show up as a fake 500-hour session on day one. They become **history**, which is dated by evidence and drawn hatched in charts (see *Smart handling of your existing playtime*).
  - Games that first appear later but were last played *before* the previous sync are also treated as history.
- **Duplicate tracking:**
  - The same game on several platforms is grouped automatically. Platform tags and edition suffixes are ignored, e.g. *ELDEN RING (PS5)*, *Witcher 3 – GOTY Edition*.
  - Fuzzy **merge suggestions** catch the rest. Sequels are deliberately *not* matched (*Hades* vs *Hades II*).
  - **Double-counting detection** flags the same game counted from two sources (e.g. an imported spreadsheet plus the live Steam account) so you can stop counting one with one click (undo it any time from the game page). Two copies on one platform are not flagged by themselves: Xbox keeps separate titles for the Xbox One, Series X|S and PC builds of a game, each with its own playtime, and those add up correctly.
  - Manual merge, split and move.
- **Stats:**
  - Today, this week, 30 days, streaks.
  - Stacked per-platform charts and a GitHub-style heatmap.
  - Top games, weekday and time-of-day breakdowns.
  - Platform share, a **year in review** page and a **month in review** for any month, each with a picture to share.
- **Insights, Milestones and Legends** are three pages with three jobs: what the data shows, what you have reached, and the stories.
- **Insights:** what the data shows that you would not have guessed. It opens with **Findings** for the range you pick, each a sentence with its figure: how long after release you get to a game, how much of your time one game or one series takes, the weekday and the hours you really play, how much went to games that were new to you, how often you finish what you start, the games you tasted once and never again, the unlocks few players have, the engine most of it ran on, your longest day. Below them, the charts to explore: when you play, what you played (reigns, platforms), how you play, records, achievements, year over year and your library; with IGDB, genres, makers and **engines** (Unreal against Unity against the rest).
- **Milestones:** your career, year by year, as badges: hours in all, by year and by platform; games played, platforms, decades of releases, old games and launch days; genres; series ("10 years of Halo"); achievements (rare, ultra-rare, Gamerscore, completions, platinums, a big day); the career's years and decades; and habits. History from before tracking counts: a milestone it carries is dated "around March 2015" or "in 2015", tracked play and achievement unlocks to the day. A single game is a milestone only from 100 hours on. Badges live here and nowhere else; a series badge links to its story in Legends.
- **Legends:** the stories. Your whole career with a **series** (all of Zelda), a **maker** (Nintendo, Blizzard, BioWare, Rockstar and 60 more publishers and studios, plus any developer you have played three games of), a **console generation** (the Xbox 360, PS3 and Wii era: the games that came out in it, whenever you got to them), a **trend** ("When space marines were cool", World War II shooters, plastic instruments, battle royale, soulslikes, toys-to-life… 40 of them), a **genre** (your role-playing career, your horror years: from three games of one), a **platform**, and **eras of your own**: name one ("College", "High school", "Post married"), give it two dates, and it is told as what you played then, what was new to you, and the badges you earned in it. Eras are also **found in your play** for you to adopt or set aside: the months one game was your most played ("The Fortnite years"), the years one platform held nearly everything. Every era is measured the same way (hours a week, games, games new to you, achievements) and set **side by side** with your others and the whole record; one still going says how the last 30 days compare. Every legend says **where it stands**: its place among its kind by hours and its share of all your time. Every legend is told in chapters (where it began, the peak, what defined it, how far it went, where you stand, in its day and after, the long break, where it stands now) with its hours by year, its games, its series and its platforms. Makers, trends, genres and generations are plain lists in `src/data/legends/`, each file explaining its fields.
  - **Series** are first-class: for more than 400 series, from the biggest to niche favourites (every Nintendo, Blizzard, BioWare and Rockstar series; Final Fantasy, Persona, Shin Megami Tensei, Xenoblade, Trails, Ys; Halo, Call of Duty, The Sims, FIFA/EA Sports FC, Madden; Hollow Knight, Spelunky, Myst…) every main entry, spin-off, remake, remaster, re-release and collection in release order, the ones you don't own too, grouped into the series' eras (Bungie and 343 Industries; GTA's 2D, 3D and HD universes; Pokémon's generations), with how much of each era you have played. Versions are understood: playing the Resident Evil 2 remake counts as playing Resident Evil 2, a collection you own (The Master Chief Collection) holds its games, "- Master Collection Version" and later releases under a game's name are its re-releases, betas and bonus content stay with their game, and launchers (the Call of Duty app) are apps, not the 2003 game. The story order where the story is told out of order (Halo, Metal Gear, Assassin's Creed, God of War, The Elder Scrolls). 84 of them have a **map** of how the games connect (Zelda's split timeline, who is in which Resident Evil). Each page shows what to play next, why, and as which version, when you played each game against when it came out, where your hours went, your rarest achievements in it, and how much of the main series you have played and finished. The rest of your series come from IGDB and the titles. A game page shows its place in its series, its era, what it is a version of, and the main games either side; search finds your series too. Each series is one file in `src/data/franchises/` (see its README to add or update one; `npm run check:franchises` and `npm run franchise` help).
- **Library:** cover grid or list, search, filters for platform, status, rating, achievements, games you started and never finished or have not played in a year, sorts you can turn round, favorites, ratings, notes, hidden games, statuses (playing, backlog, beaten, completed, dropped…). **Select** changes the status, rating, favorite or hidden of many games at once, with one Undo. **Tidy up**, a section of the same page, gathers what needs fixing: missing dates and statuses, duplicates and games without a match.
- **How you have a game, and what an hour cost you:** bought, through a subscription, borrowed, or on a disc or cartridge. Type what you paid, or what a subscription costs a month, and Vestigo shows what an hour of each game cost.
- **What the games counted:** matches won in Halo, enemies beaten, chests cashed in: the numbers a game keeps about you, from Xbox and Steam, on its page and together on its series' page. They are read when you open the page, with the keys you already connected, and again after you play. Destiny's come from Bungie, with a free key of your own. Steam games also say how many people play them right now. Many games keep none, and PlayStation and Nintendo don't share theirs.
- **PlayStation add-ons:** a line for each on the game's page, with its trophies, when you played it and about how long it took.
- **What to show:** a switch in Settings for each kind of information, from achievements and streaks to ratings and prices. Nothing is deleted.
- **Home opens on Today:** one sentence about your last 7 days against your usual week ("21 hours in the last 7 days, about your usual. Baldur's Gate 3 took most of it."), today and your streak under it, then the pick for tonight, the milestones you're closest to, each of the last 7 days against your usual day, and a single *Quick fixes* row for anything that keeps your numbers wrong (paused or failing accounts, games counted twice, history with rough dates). The older cards (stat tiles, 30-day chart, accounts, heatmap) are a switch away under Customize. `GET /api/v1/summary/brief` gives the brief to widgets.
- **What should I play?** A Home card (and the `P` key) that picks from your library for the time you have and your mood: Quick fix, Keep going, Finish something, Start something new, Give it a real try, Rediscover or Surprise me. It tells a game you never opened from one you tried for ten minutes and left, leaves out demos and betas, and says what starting a game asks of you ("around 12h to finish, about a week at your pace"). A game you barely know comes with a sentence on what it is, the next in a series you finished says so, and a story with less left than the time you have is one you could finish. The time starts from what you usually play at that hour, until you choose another. Rate 40 games or more and it also learns which unplayed ones you are likely to enjoy, and says how it knows. Tell it more about a pick (I want to play this, I played it already, not for me) and it sets the status for you and later shows what came of the picks you took up. It keeps the forecast it first showed for a game, and once you rate that game it tells you how close it was. Open the wish list by itself and the games you would likely enjoy most are shown first. **Your taste** shows the genres, themes and makers your play and ratings lean on, and lets you ask for less or more of any of them, or for shorter or longer, older or newer, lesser or well known, or well-reviewed games: a nudge of at most 8 points of 100, half that when your own ratings say the opposite, and gone in a tap. **A lot** on one of those makes it pull twice as hard (up to 12 points). **Never** on a genre or a theme is the one setting that is no nudge: its games leave the picks, except one you are playing, Keep going, and anything you ask for in words. Say a mood or a scene ("rainy night", "cozy", "dark and tense", "not too hard") and it finds the games that feel like it. Say who's playing (just you, together on the couch, or online). It tells you when to finish a game because the next one, on your wishlist, is about to come out, and leans toward shorter games when you have three stories or more in progress. **More** on a pick, then **Tune your picks**, asks for more or less of what that game is, and shows what your picks would be before you keep it.
  - Each pick says why, with your numbers: "Sessions here run about 40m, fits in 1h", "10h in the last 60 days, nothing in the last 2 weeks", "92% of achievements, 2 left".
  - Not now (a week) and Never set a game aside; Pick again never repeats. Hidden, wishlist, completed and dropped games are never suggested.
  - **Not in my library** shows games you don't have, the ones you would likely rate highest first, out now on what you play on. Add one to your wishlist, say you've played it, or say it's not for you. It needs [IGDB details](#game-metadata-from-igdb-optional). Until your ratings support a guess, it says so and shows the ones IGDB's players rate highest.
- **Apps:** the **Vestigo** iPhone app shows your server's pages with native navigation, or runs the same engine on the phone with no server. The paywalls are removed in both. It can log play with Siri and Shortcuts, find your games in iPhone search, and keep a calendar of your play sessions. **Vestigo on Apple TV** is a big-screen showcase of your stats, read only: pair it with **Settings → API tokens → Pair a TV**, which gives it a read-only token for `GET /api/v1/showcase` and the game pages.
- **Home Assistant:** a real place in [Home Assistant](https://www.home-assistant.io), set up with a six-letter code. Add [the Vestigo integration](https://github.com/cmgfender/vestigo-homeassistant) in HACS as a custom repository; everything on Vestigo's side is under **Settings › Home Assistant**.
  - The game being played as a media player with its cover, your hours, streak, trophies, next release and accounts as sensors, a release calendar, your captures in the media browser, and every tracked day in Home Assistant's own graphs.
  - Triggers for a game that starts or ends, a trophy, a finished game and a release, and ready-made automations for lights, a trophy flash and "that's enough for today".
  - Start, pause and stop the play timer, log play and change a status, from an automation or by voice. Off until you allow changes.
  - A console no service reports, such as a Nintendo 64 on a smart plug: Home Assistant sees it on, and Vestigo asks which game it was. It adds no hours until you answer, and none that an account already counts.
- **Notifications:** messages through ntfy, Gotify, Telegram, [Apprise](https://github.com/caronc/apprise-api) (and the many services it sends to) or a webhook (Discord and Slack formatted). Each is sent once and has its own switch: a milestone reached, a game at 100% (or its platinum), a PlayStation sign-in that ends within a week, and a weekly summary with last week's hours, top games, new games and achievements.
- **Report to other apps:** Vestigo can pass on what you play, from the server or the iPhone. Everything here is off until you turn it on under **Settings › Report to other apps**.
  - **An e-ink display:** [TRMNL](https://trmnl.com) shows your week, your streak and what you played last. [How to set it up](docs/TRMNL.md), with a layout ready to paste.
  - **A list of your games:** a [Notion](https://www.notion.com) database, an [Airtable](https://airtable.com), [Grist](https://www.getgrist.com) or [Baserow](https://baserow.io) table, or a note per game in [Obsidian](https://obsidian.md) (through its Local REST API plugin, from a server only), [Trilium](https://triliumnotes.org) or [SilverBullet](https://silverbullet.md). What you write in a note is left alone.
  - **Other trackers:** [Ryot](https://github.com/IgnisDA/ryot) gets each finished game once, with its hours, dates and rating, and the games you are playing or plan to play; only games with an IGDB match can be sent. [NeoDB](https://neodb.net) gets your shelves and ratings, visible only to you until you say otherwise.
  - **Your own journal:** [Savepoint](https://github.com/josephcy95/savepoint) gets your games with their status, rating and hours for each year. What you write there is left alone, and its export can be imported here.
  - **Slaanesh:** your own [Slaanesh](https://github.com/h-quer/Slaanesh) list gets your games with their status. Hours, rating and date go along once you finish or drop a game, because Slaanesh keeps them with a finished playthrough. What you logged there is left alone. Slaanesh has no sign-in, so keep it off the internet.
  - **A shelf of what you own:** [VideoGameTrackarr](https://github.com/wwwescape/VideoGameTrackarr) gets the games you have on one platform, without hours (from a server only).
  - **Your own Floppy:** [Floppy](https://github.com/dannyvfilms/Floppy) gets your games with their status, hours, rating and dates. A game you already track there keeps its own entry, and a CSV exported there can be imported here. Floppy can also read from Vestigo by itself: see [Works with Floppy](#works-with-floppy).
  - **Your play sessions:** [RomM](https://github.com/rommapp/romm) gets the ones it didn't see itself, for games in its library, and [Questarr](https://github.com/Doezer/Questarr) gets them with their real start and end (both from a server only).
  - **A journal:** [Memos](https://usememos.com) gets a private note for each day you played, with the games, the time and what you finished. What you add to a note is left alone.
  - **A goal:** [Beeminder](https://www.beeminder.com) gets the hours you played each day.
  - **A habit:** [Beaver Habits](https://github.com/daya0576/beaverhabits) ticks a habit of yours on each day you played.
  - **A time tracker:** [solidtime](https://www.solidtime.io) gets your play sessions from the last 30 days as time entries, with their real start and end.
  - **A post when you finish a game:** on [Mastodon](https://joinmastodon.org), [Bluesky](https://bsky.app), [Discord](https://discord.com), [Slack](https://slack.com) or [Matrix](https://matrix.org), or on your own blog through [Micropub](https://micropub.net) (WordPress has [a plugin](https://wordpress.org/plugins/micropub/)), never for anything from before you turned it on.
- **API-first:**
  - REST/JSON for everything, with an auto-generated OpenAPI spec (`/api/openapi.json`) and an in-app docs page.
  - **Calendar link:** your play sessions in Apple Calendar, Google Calendar or Outlook, through a private link you can revoke (**Settings → TV, calendar & API tokens**). A second link shows when the games on your Steam and Vestigo wishlists come out.
  - **Spreadsheet link:** your games, or your play by day, in Google Sheets or Excel, through a private link that keeps itself up to date (**Settings → TV, calendar & API tokens**).
  - **MCP server:** ask Claude, Codex, Cursor or another assistant about your library, with a key that reads only unless you let it make changes ([setup](#connect-an-assistant-mcp)).
  - API tokens, ready-made [Homarr and Homepage widgets](docs/DASHBOARDS.md), a `/api/v1/widget` endpoint for Home Assistant and other dashboards, and Prometheus `/metrics`.
- **Ops:**
  - No dependencies at all: Node 22 plus the built-in SQLite.
  - Optional password, a JSON/CSV export and a one-click SQLite backup.
  - **Yamtrack:** import a [Yamtrack](https://github.com/FuzzyGrim/Yamtrack) CSV export (its games join your library with their time, status, score, notes and IGDB entry), download your games as a CSV Yamtrack imports, or let Vestigo **send them to your Yamtrack server after every sync** (Settings → Yamtrack). Yamtrack has no API to write to, so the send signs in with your Yamtrack username and password and uses its own CSV import in merge mode: time only goes up, nothing you set in Yamtrack is replaced, and only games that changed are sent again.
  - Automatic backups: a copy of the database in `/data/backups` every night (or weekly), the last 7 kept, compressed to about a third of the size, plus a plain copy before an update changes the database (when that copy can't be made, e.g. on a full disk, the update does not start and the library stays as it was). Settings → Export & backups shows them; to restore, stop the container, unpack the backup if its name ends in `.gz` (`gunzip vestigo-….db.gz`; one downloaded from Settings is already unpacked), delete `vestigo.db-wal` and `vestigo.db-shm` if they are there (left by a stop that wasn't clean, they would put the newer data back into the backup), and put the backup in place of `vestigo.db` (or `playtracker.db`).
  - Installable as a mobile web app (PWA).

## Screenshots

<p>
  <img src="docs/screenshots/game.png" alt="Vestigo game page: lifetime hours, tracked and pre-tracking time, sessions and achievements for one game" width="49%">
  <img src="docs/screenshots/year-in-review.png" alt="Vestigo Year in review: hours played, game of the year, longest streak and best month" width="49%">
  <img src="docs/screenshots/activity.png" alt="Vestigo Activity page: playtime per day by platform" width="49%">
  <img src="docs/screenshots/insights.png" alt="Vestigo Insights page: findings from your play" width="49%">
</p>

On a phone (installable as a web app):

<p>
  <img src="docs/screenshots/phone-today.png" alt="Vestigo Today page on a phone, dark theme" width="32%">
  <img src="docs/screenshots/phone-game.png" alt="Vestigo game page on a phone, light theme" width="32%">
  <img src="docs/screenshots/phone-activity.png" alt="Vestigo Activity page on a phone, dark theme" width="32%">
</p>

<sub>All screenshots come from the built-in demo library (<code>npm run demo</code>), with no real accounts.</sub>

<a id="help-test-the-apple-tv-app"></a>

## Help test iOS and Apple TV

I'd love a few more people trying Vestigo on real iPhones, iPads and TVs before the apps reach the App Store. One link covers all of them, and testing is free.

**[Join the beta on TestFlight](https://testflight.apple.com/join/KudQVe3r)**

**On iPhone and iPad**, Vestigo is your whole library in your pocket: add play by typing or with Siri, get a pick for tonight, and look back at your year. Connect it to your server, or run it on the device with no server at all.

**On Apple TV**, it puts your play history on the big screen: what you're playing now, your year, your rarest trophies and your eras. Leave it on and **Frame Mode** turns your play into moving art.

<p>
  <img src="docs/screenshots/tv-now-playing.jpg" alt="Vestigo on Apple TV, Now playing: Elden Ring with a live session timer, this week and all-time hours" width="49%">
  <img src="docs/screenshots/tv-most-played.jpg" alt="Vestigo on Apple TV, Most played: Baldur's Gate 3 as a gold record, one groove for every 24 hours" width="49%">
  <img src="docs/screenshots/tv-trophy-case.jpg" alt="Vestigo on Apple TV, Trophy case: 1,284 achievements and trophies unlocked, with the rarest one" width="49%">
  <img src="docs/screenshots/tv-year.jpg" alt="Vestigo on Apple TV, This year: a calendar of every day played and the top three games" width="49%">
  <img src="docs/screenshots/tv-eras.jpg" alt="Vestigo on Apple TV, Your eras: a timeline of game chapters with three named eras" width="49%">
  <img src="docs/screenshots/tv-frame-mode.jpg" alt="Vestigo on Apple TV, Frame Mode: a year of play drawn as a flower" width="49%">
</p>

<sub>Apple TV screenshots, with the app's sample library.</sub>

### Join on iPhone or iPad

You need iOS or iPadOS 17 or later.

1. Install **TestFlight** from the App Store.
2. Open the [beta link](https://testflight.apple.com/join/KudQVe3r) on the device, tap **Accept**, then install **Vestigo Play Tracker**.
3. Choose how to use it:
   - **With my Vestigo server** shows your server's library.
   - **On this iPhone** (or iPad) needs no server.
   - **Look around with a sample library** if you only want to see it first.

### Join on Apple TV

You need tvOS 18 or later, and an iPhone or iPad to accept the invite.

1. Install **TestFlight** on your iPhone or iPad and on your Apple TV, signed in to the same Apple Account on both.
2. Open the [beta link](https://testflight.apple.com/join/KudQVe3r) on your iPhone or iPad and tap **Accept**.
3. Open TestFlight on the Apple TV and install **Vestigo Play Tracker**.
4. Choose **Try the demo** to look around. To see your own games, choose your server and pair it under **Settings → TV, calendar & API tokens → Pair a TV**. If you use Vestigo on your iPhone without a server, choose your iCloud library instead.

### What helps most

- **On any of them:** anything slow, cut off or confusing, and numbers that don't match your platform or your server.
- **On iPhone and iPad:** connecting accounts, finding your server, large text, and turning an iPad while a page is open.
- **On Apple TV:** anything hard to read from the couch, trouble pairing, and how Frame Mode looks after an hour.

Send feedback from TestFlight, email help@charleschuckcharlie.com, or open a [GitHub issue](https://github.com/cmgfender/playtracker/issues). Include your device model and a screenshot, or a photo of the TV.

## Quick start

### Unraid (zero configuration)

1. **Install it.** In the Unraid web UI, open **Apps** (Community Applications), search for **Vestigo** and click **Install** ([its Community Apps page](https://ca.unraid.net/apps/vestigo-07t8p2q1u7vhq6)). To install by hand instead: go to **Docker → Add Container** and paste the template URL `https://raw.githubusercontent.com/cmgfender/playtracker/main/unraid/vestigo.xml`. Or save [`unraid/vestigo.xml`](unraid/vestigo.xml) to `/boot/config/plugins/dockerMan/templates-user/my-vestigo.xml` and pick it. (Already running PlayTracker? You don't need this: see [Upgrading from PlayTracker](#upgrading-from-playtracker-nothing-to-change).)
2. **Click Apply.** No fields need changing:
   - **Port:** `7720`. It's uncommon, so it won't collide with the usual 8080 apps.
   - **Data:** `/mnt/user/appdata/vestigo`.
   - **User:** the container runs as `99:100` (nobody:users) and fixes the folder's ownership itself.
   - **Timezone:** Unraid passes its timezone in automatically.
3. **Open the WebUI** and go to **Accounts → Connect**.

The container needs nothing else: no setup scripts, no extra packages, no database server. It has a built-in healthcheck and shuts down cleanly when stopped. If you run it with host networking and 7720 is taken, it moves to the next free port and logs the URL.

> The image is published to GHCR by the CI workflow on every push to `main`, as `ghcr.io/cmgfender/vestigo` and, for existing installs, as `ghcr.io/cmgfender/playtracker` (the same build). A new package starts out private: the first time, go to its settings on GitHub (**Packages → vestigo → Package settings**) and set its visibility to **Public** so Unraid can pull it without logging in.

### Docker

```bash
docker run -d --name vestigo -p 7720:7720 --restart unless-stopped \
  -v /path/to/appdata/vestigo:/data \
  -e TZ=America/New_York \
  ghcr.io/cmgfender/vestigo:latest
```

There's also a [`docker-compose.yml`](docker-compose.yml).

### Try it without accounts

```bash
npm run demo -- ./data/vestigo.db && npm start
```

## Upgrading from PlayTracker: nothing to change

Vestigo is PlayTracker under a new name. Update the container the way you always do (Unraid: **Check for updates → Apply update**; Compose: `docker compose pull && docker compose up -d`) and everything keeps working:

- **Image:** `ghcr.io/cmgfender/playtracker:latest` keeps receiving every release. It is the same build as `ghcr.io/cmgfender/vestigo:latest`.
- **Data:** your `/data/playtracker.db` is used where it is. Nothing is renamed or moved. Only new, empty data folders get a `vestigo.db`. If a folder holds both files, the one with more games is used (a tie goes to `vestigo.db`) and the startup log says which and why. The **System** page always shows the file in use.
- **Variables:** every `PLAYTRACKER_*` variable keeps working (see [Configuration](#configuration)).
- **Sign-in and tokens:** you stay logged in. API tokens starting `pt_` keep working; new tokens start `vg_`.
- **Metrics:** `/metrics` still publishes every `playtracker_*` series, next to the same series as `vestigo_*`.
- **Exports and backups:** old exports and `.db` backups still import and restore, and new exports keep the `"format": "playtracker-export"` id that older versions read.
- **Unchanged:** port 7720, the `/data` volume, PUID/PGID, the healthcheck and every API path and payload.

Switching to the new names later is optional:

- **Image:** in the existing container's settings, change the repository to `ghcr.io/cmgfender/vestigo:latest`. The container, its data and its variables stay as they are.
- **Unraid template:** to use [`unraid/vestigo.xml`](unraid/vestigo.xml) instead, stop and remove the old container first, then point **Data** at the old folder (e.g. `/mnt/user/appdata/playtracker`). Never run both containers at once: on one folder they would both write to it, and on two folders your history splits.
- **Compose:** the bundled [`docker-compose.yml`](docker-compose.yml) names the service `vestigo`. Run `docker compose down` *before* switching to it (otherwise the old `playtracker` container keeps running and holds port 7720), and keep the same `./data` folder.
- **Variables:** rename `PLAYTRACKER_X` to `VESTIGO_X` whenever you like. If both are set, `VESTIGO_X` wins.

## How it all works

This part explains Vestigo from the beginning. For steps to follow, go to the [tutorials](#tutorials).

### The idea in one minute

Your platforms know one number per game: hours played in total. Vestigo writes that number down on a schedule and compares it with the last time.

```mermaid
flowchart LR
  A["Your accounts<br>Steam, Xbox, PlayStation…"] -->|"checked every day,<br>or as often as you like"| B["Total per game"]
  B --> C{"Seen before?"}
  C -->|"First time"| D["History<br>dated from clues"]
  C -->|"Total went up"| E["Session<br>the difference"]
  F["You<br>Add play, timer, imports"] --> D
  F --> E
  D --> G["Your library, charts,<br>trophies and stories"]
  E --> G
```

Say Hades was at 41h 20m yesterday and is at 43h today. You played 1h 40m, and that becomes a session. Do that every day for every game and you have a diary of your play that no platform keeps for you.

### Two kinds of hours

This is the one distinction worth knowing, because it explains nearly every number you see.

| | Tracked play | History |
|---|---|---|
| **What it is** | Play since you started using Vestigo | Hours your games already had, and old play you add yourself |
| **How sure the hours are** | Measured | As the platform reports them, or as you typed them |
| **How sure the dates are** | Exact, or within the time between two checks | Worked out from clues, or given by you |
| **How charts draw it** | Solid | Hatched |
| **Counts in your lifetime total** | Yes | Yes |
| **Counts in today, streaks and session counts** | Yes | No |

So on your first day, your lifetime total is already right, and today is still zero. **Hours before Vestigo** on Activity, Insights and the year in review shows or hides the history. **How hours add up** on Today shows both parts of your own total.

### What happens when Vestigo checks an account

1. It asks the platform for your games and their totals.
2. A game it has never seen comes in with its hours as history. A new game you only just started comes in as a session.
3. A total that went up becomes one or more sessions, placed as exactly as the platform allows.
4. A total that went down is ignored, because that is nearly always a glitch.
5. New achievements are read and attached to the session you earned them in.
6. Copies of one game on different platforms are put together as one game.

The default is once a day at 4:00 AM. **Sync all** checks right now.

### How exact the times are

| What Vestigo knew | What you see |
|---|---|
| It saw you playing live | Exact start and end |
| The platform said when you last played | A start and end marked **≈** |
| Only that the total grew between two checks | "Sometime between 9:30 PM and 1 AM" |

Two things make times better: leave **See when you start and stop playing** on for Steam, Xbox and PlayStation, and check more often. The hours are the same either way.

### Where to find everything

| Page | What it is for |
|---|---|
| **Today** | Your last 7 days in a sentence, a pick for tonight, and anything that needs you. **Customize** chooses and orders the cards. |
| **Library** | Every game, with search, filters and sorting. Its second tab, **Tidy up**, fixes hours, dates, duplicates and statuses. |
| **Trophies** | **Trophy case** holds Vestigo's own awards for your play. **Achievements** holds the ones from your platforms. |
| **Activity** | Charts of when you played, and a tab with every session. |
| **You** | **Insights** (what stands out), **Legends** (the stories of your series, consoles and eras) and **Year in review**. |
| **Captures** | Your screenshots and clips, by game. |
| **Settings** | Accounts, schedule, look, import, backups, notifications and everything else. |
| **A game's page** | Its hours and where they come from, its story, sessions, achievements and your progress. **Fix this game** at the bottom corrects anything on it. |

Search opens with `Ctrl K` and finds games, series, pages, settings and actions. On a computer, `N` adds play, `P` asks what to play and `?` lists the other shortcuts.

### Words you will see

| Word | Meaning |
|---|---|
| **Account** | One sign-in to one platform. You can have several on the same platform. |
| **Sync** or **check** | Vestigo reading an account. |
| **Session** | One stretch of play. |
| **Copy** | A game on one platform. A game you have on Steam and PlayStation is one game with two copies, and its hours are the sum. |
| **Vestigo's guess** | Dates worked out from clues. They move as more is learned, until you confirm or change them. |
| **Assumed hours** | An estimate for games whose platform reports no hours, such as Xbox 360. Off unless you turn it on. |
| **Backlog** | You have it and mean to play it. |
| **Playing**, **Paused** | You are in the middle of it, or you put it down for a while. |
| **Beaten** | You finished the main story. |
| **Completed (100%)** | You did everything. It includes Beaten. |
| **Dropped** | You stopped for good. Its hours still count. |
| **Wishlist** | You want it and don't have it. |
| **Era** | A stretch of your life with a name, such as "College", told by what you played in it. |

### Your data

Everything is in one database file in your `/data` folder: games, sessions, settings and the sign-ins you gave. There is no Vestigo account and nothing is sent to the developer. The server talks to the platforms you connect and to the services you turn on, and [the privacy policy](docs/PRIVACY.md) lists each one.

A fix you make in Vestigo can be undone, from the message right after it or later under **Library › Tidy up › Recent fixes** (the last 200 fixes, for up to 120 days). Vestigo only reads your platforms, so nothing you do here changes anything on Steam, Xbox or PlayStation.

## Tutorials

Each one stands on its own. If you are new, do the first three.

**Start:** [Your first ten minutes](#1-your-first-ten-minutes) · [Connect your accounts](#2-connect-your-accounts) · [Set dates for your old hours](#3-set-dates-for-your-old-hours)<br>
**Add play:** [Something you just played](#4-add-something-you-just-played) · [Time a game](#5-time-a-game-while-you-play) · [Games from years ago](#6-add-the-games-you-grew-up-with) · [From another app](#7-bring-in-your-history-from-another-app)<br>
**Keep it right:** [Fix a mistake](#8-fix-a-mistake) · [Duplicates](#9-sort-out-duplicates) · [Statuses](#10-give-your-games-a-status) · [Backups](#11-back-up-restore-and-move)<br>
**Get more from it:** [What to play](#12-decide-what-to-play) · [Eras and reviews](#13-tell-your-story) · [iPhone, iPad and Apple TV](#14-use-it-on-iphone-ipad-and-apple-tv) · [Notifications](#15-get-a-message-when-something-happens) · [Home Assistant and dashboards](#16-connect-home-assistant-or-a-dashboard) · [Away from home](#17-open-it-away-from-home)<br>
**Stuck?** [When something looks wrong](#when-something-looks-wrong)

### 1. Your first ten minutes

<img src="docs/screenshots/guide-first-run.png" alt="A new Vestigo: connect an account, add play, remember old games or import a file" width="100%">

1. Install Vestigo ([Unraid](#unraid-zero-configuration) or [Docker](#docker)) and open `http://your-server:7720`.
2. Choose **Set a password**. Without one, anyone on your network can open and change your library.
3. Choose **Connect an account** and start with the platform you play most.
4. Wait for the first import. A big library can take a while, and achievements and dates keep arriving in the background after the games are in.
5. Look at **Today**. Your lifetime total is there. Today and your streak start from now.
6. Play something, then choose **Sync all** when you're done. A platform can need a few minutes to report it. Your first session appears.

No accounts to connect? Skip step 3 and use tutorials 4 to 7. Vestigo works without any.

### 2. Connect your accounts

<img src="docs/screenshots/guide-connect.png" alt="Connecting Steam: numbered steps for the key, the profile and a Test button" width="60%">

Go to **Settings › Accounts › Connect** and choose a platform. The form shows the steps, and **Test** tells you whether the details work before you save.

**Steam** (about 2 minutes)
1. Open [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey), sign in, type any domain name and register. Steam only gives keys to accounts that have spent at least 5 US dollars.
2. Copy the key into Vestigo and paste the link to your Steam profile below it.
3. In Steam, under **Edit Profile › Privacy Settings**, set both **My profile** and **Game details** to Public.
4. Choose **Connect & import**.

**Xbox** (about 2 minutes)
1. Open [xbl.io](https://xbl.io) and sign in with the Microsoft account you play with.
2. Create an API key there. The free plan is enough.
3. Paste it into Vestigo and choose **Connect & import**.

**PlayStation** (about 1 minute)
1. Sign in at [playstation.com](https://www.playstation.com).
2. In the same browser, open `https://ca.account.sony.com/api/v1/ssocookie`.
3. Copy the 64 letters and numbers after `npsso`, without the quotes, and paste them into Vestigo. Treat them like a password.
4. The sign-in lasts about two months. When it runs out, the account says so and you paste a new one.

**Nintendo** (about 1 minute)
1. Choose **Open Nintendo sign-in** in the form and sign in.
2. On the next page, don't click **Select this account**. Right-click it (press and hold on a phone) and copy the link address.
3. Paste that link into Vestigo within an hour. It works once.

[Connecting platforms](#connecting-platforms) lists what each of the others needs. A second person's account is added the same way and keeps its own name and hours.

**How often to check.** **Settings › Sync schedule** sets it for every account, from hourly to monthly. An account can have its own times under **Edit › Its own check times**.

### 3. Set dates for your old hours

<img src="docs/screenshots/guide-date-old-games.png" alt="Date old games: each game with Vestigo's guess and the years to choose from" width="100%">

Your old hours always count. Dating them puts them in the right years on your charts.

1. Open **Library › Tidy up › Date old games**. The games with the least certain hours come first.
2. Next to **Mostly played in**, choose the year. That answers it.
3. If the guess looks right, choose **The guess is right** and Vestigo keeps it.
4. For anything finer, choose **More choices**: a season, a month, or **Exact dates…**, which shows your achievements and release date next to the date fields.
5. No idea? Choose **Not now**, or **Leave out of charts** under **More choices**.

If you have Steam, open the **Steam dates** tab, copy the table from your Steam licenses page and paste it. Each game it recognizes can then start no earlier than the day you got it.

Do the ten biggest games and stop there. They usually hold most of your hours.

### 4. Add something you just played

<img src="docs/screenshots/guide-add-play.png" alt="Add play: typing “2 hours of Hades last night” fills in the game, the day and the hours" width="60%">

1. Choose **Add play** (or press `N`).
2. Type it the way you'd say it: *2 hours of Hades last night*.
3. Check what Vestigo understood. **What changes** shows your totals before and after.
4. Choose **Add play**.

*30 minutes of Tetris today* works, and so does *Banjo-Kazooie at release, summer, 100 hours*. If you'd rather have fields, choose **Fill in a form instead**.

Don't add play by hand for a game a connected account already counts. It would be counted twice.

### 5. Time a game while you play

For a console or a game no account reports.

1. Open the game, then its **⋯** menu, and choose **Start a timer**. You can also search for "Start a timer".
2. Play. Pause it when you take a break.
3. Stop it when you're done, from any device. The time becomes a session.

The timer runs on the server, so you can close the page. If you forget it overnight, Vestigo asks how long you really played.

### 6. Add the games you grew up with

<img src="docs/screenshots/guide-remember.png" alt="Remember old games: Nintendo 64 games with Played, Beat it and Skip" width="100%">

**Many at once**
1. Open **Library › Tidy up › Remember old games** and pick a console. There are 88.
2. Go down the list and choose **Played** or **Beat it** for each one you remember. Dates and hours are optional.
3. Open **Review**, check your choices and save. One **Undo** takes back the whole batch.

**One game, in detail**
1. If you have the game already, open it and choose **Add past play**. It asks where, when and roughly how long.
2. If you don't, go to **Library › Add game**, then fill in the console, the hours and the year.

Old play is history. It never lands on today, and it never changes your streak.

### 7. Bring in your history from another app

1. Go to **Settings › Import**.
2. Open the section you're moving from (a launcher or emulator, a play time tracker, or another tracker) to see which file or folder it needs.
3. Choose the file. You see how your library would change, and nothing is saved yet.
4. If it looks right, import it.

For a spreadsheet, include a `title` column and any of `platform`, `playtime_hours`, `last_played`, `status` and `rating`. [Importing history](#importing-history) has an example and every app Vestigo reads.

Importing a newer copy of the same file later adds only what is new.

### 8. Fix a mistake

Everything can be fixed from the game's own page, under **Fix this game** at the bottom.

| What's wrong | What to do |
|---|---|
| A session has the wrong day or time | Choose the session. Hours from a platform stay as reported, and you can set when they happened. |
| A session shouldn't count on that day | Open the session and choose **Lifetime total only**. |
| Old hours are in the wrong years | **When you played it** |
| The name or cover is wrong | **Name and cover** |
| IGDB matched the wrong game | **Wrong game?** in the About card |
| Two entries are one game | **Same game as another** |
| You never want to see it | **Hide or delete** |
| The start or finish date is wrong | Choose the date under **Your progress** |

Each fix shows **What changes** before you save. To take one back later, open **Library › Tidy up › Recent fixes**.

### 9. Sort out duplicates

1. Open **Library › Tidy up › Duplicates**.
2. **Possibly counted twice** comes first, because it affects your hours: usually an import next to the live account for the same game. Choose which one counts.
3. **Merge suggestions** are two names for what may be one game. Choose **Merge** or **Not the same**. Vestigo remembers your answer.

A game you own on two platforms isn't a duplicate. You played both, and both count.

### 10. Give your games a status

- **One game:** choose **Playing**, **Beaten** or another under its cover. Vestigo dates it to your last play, or asks.
- **Many games:** in **Library**, choose **Select**, tick the games, then **Status**. Rating, favorite and hidden work the same way.
- **Let Vestigo suggest them:** open **Library › Tidy up › Fill in dates and statuses**. It reads your recent play and achievements, and you check the list before anything changes.

### 11. Back up, restore and move

<img src="docs/screenshots/guide-tidy-up.png" alt="Tidy up: check hours, remember old games, date old games, duplicates and dates and statuses" width="100%">

- **Backups are automatic.** Vestigo makes one every night and keeps the last 7. Change that in **Settings › Export & backups**, where **Back up now** makes one on the spot. They hold your sign-ins, so keep them private.
- **Keep a copy somewhere else.** They sit in `/data/backups`, on the same disk as your library. Include that folder in your usual backup.
- **Go back to an earlier day.** Open **Restore points** in **Settings › Export & backups** and preview a copy. You see what would change first, and Vestigo saves a safety copy before it restores. Your accounts and settings stay as they are.
- **Move to another machine.** Stop the container, copy the whole `/data` folder, and start Vestigo there with that folder. Don't run both at once.
- **Update.** Update the container as you do any other. Your data stays in `/data`.

### 12. Decide what to play

1. Press `P`, or find **What should I play?** on Today.
2. Choose how long you have, and a mood if you like: **Quick fix**, **Finish something**, **Start something new**.
3. Read why it picked that one. **Pick again** gives another, **Not now** sets it aside for a week, and **Never** stops suggesting it.

It gets better with two things: ratings, and [IGDB details](#game-metadata-from-igdb-optional), which tell it how long games take.

### 13. Tell your story

- **Name an era.** **You › Legends › Add an era**. Give it a name and two dates, such as College, September 2008 to June 2012. Vestigo tells you what defined it. It also finds eras in your play and offers them.
- **Look back at a year or a month.** **You › Year in review**. **Share** makes a picture of it.
- **Follow a series.** Open any series in **Legends** to see every game in it, what you've played and what to play next.

These pages read the dates of your old hours, so do [tutorial 3](#3-set-dates-for-your-old-hours) first.

### 14. Use it on iPhone, iPad and Apple TV

**iPhone and iPad, with your server**
1. Install Vestigo Play Tracker. It is in beta: [how to join](#help-test-ios-and-apple-tv).
2. Choose **With my Vestigo server** and allow local network access. The app looks for your server. If it doesn't find it, type the address you use in a browser.
3. Say "Log Hades in Vestigo" to Siri to add play.

**iPhone and iPad, without a server.** Choose **On this iPhone**. The same engine runs on the phone and checks your accounts while the app is open, and in the background when iOS allows. This library is separate from a server's.

**Apple TV ([in beta](#help-test-ios-and-apple-tv))**
1. Open Vestigo on the TV and choose your server. If your server has a password, the TV shows six letters.
2. On your computer or phone, go to **Settings › TV, calendar & API tokens › Pair a TV** and type them.

**Any other phone.** Open your server in the browser and choose **Add to Home Screen**. A full install outside iPhone needs HTTPS.

### 15. Get a message when something happens

1. Go to **Settings › Notifications** and choose where: Discord or Slack, ntfy, Gotify, Telegram or Apprise.
2. Fill in its address. The form says where to find it.
3. Turn on what you want: milestones, games at 100%, a sign-in about to end, a weekly summary, or errors only.
4. Choose **Send last week's now** to see that it arrives.

If you turn on only one, make it **Sign-ins about to end**. It warns you a week before PlayStation stops syncing.

### 16. Connect Home Assistant or a dashboard

**Home Assistant**
1. In HACS, add [vestigo-homeassistant](https://github.com/cmgfender/vestigo-homeassistant) as a custom repository, install **Vestigo** and restart.
2. Under **Settings › Devices & services**, add Vestigo. It usually finds your server and shows six letters.
3. In Vestigo, open **Settings › Home Assistant**, type the letters and choose **Connect**. Allow changes if you want to start the timer or log play from there.

**Homarr or Homepage:** make a **Read only** token in **Settings › TV, calendar & API tokens**, then follow [docs/DASHBOARDS.md](docs/DASHBOARDS.md).

**A calendar or a spreadsheet:** the same settings page makes a private link for Apple Calendar, Google Calendar, Outlook, Google Sheets or Excel. Anyone with the link can read it, and you can turn it off there.

**An AI assistant:** see [Connect an assistant (MCP)](#connect-an-assistant-mcp).

**Your own script:** see [API](#api).

### 17. Open it away from home

Set a password first. Then pick one:

- **A VPN** such as Tailscale or WireGuard. This is the simpler and safer choice, because Vestigo is never on the public internet.
- **A reverse proxy** with HTTPS. Set `VESTIGO_SECURE_COOKIE=true` and `VESTIGO_TRUST_PROXY=true`, and restart. [Configuration](#configuration) explains both.

Don't forward port 7720 straight from your router. The connection would not be encrypted.

### When something looks wrong

| What you see | Why, and what to do |
|---|---|
| **Today says zero but I just played** | Vestigo hasn't checked yet, or the platform hasn't reported it. Steam reports when the game closes, and PlayStation about 15 minutes after. Choose **Sync all** a little later. |
| **No Steam games come in** | **Game details** isn't Public in Steam's privacy settings. |
| **An account shows a sign-in problem** | The sign-in ran out or was revoked. Open the account's **Edit** and paste a new key or token. Your history stays. |
| **Xbox is still importing** | A large library takes several syncs, because OpenXBL limits requests per hour. It continues by itself. |
| **An Xbox 360, PS3 or Vita game shows 0h** | Those platforms report achievements but no hours. Type the hours in, or turn on **Settings › Games with no hours**. |
| **A game's total is too high** | It may be counted twice. Look in **Tidy up › Duplicates**. |
| **A big block of hours sits in the wrong year** | That is history with a rough guess. [Set its dates](#3-set-dates-for-your-old-hours). |
| **Sessions only say "sometime between…"** | Checks are far apart and live play wasn't seen. Turn on **See when you start and stop playing**, or check more often. |
| **Times are off by some hours** | The container's `TZ` is wrong. The **System** page shows which one is in use. |
| **I forgot my password** | Set `VESTIGO_PASSWORD` on the container and restart. That one is used in place of the one in Settings. |
| **A 403 at my own domain name** | Without a password, Vestigo only answers to local names. Set a password, or list the name in `VESTIGO_ALLOWED_HOSTS`. |
| **Something else** | Open **Settings › System** for the error log and **Diagnostics**, then see [Help & contact](#help--contact). |

## Connecting platforms

| Platform | What you need | Notes |
|---|---|---|
| **Steam** | A [Web API key](https://steamcommunity.com/dev/apikey) and your SteamID64, vanity name or profile URL | Profile → Privacy → *Game details* must be **Public**. Reports lifetime minutes, last-2-weeks minutes and the last played time. |
| **Nintendo** | A sign-in link: **Open Nintendo sign-in** in the account form, sign in, then copy the link of "Select this account" (right-click, or long-press on a phone; don't click it: the link opens Nintendo's phone app, so a browser does nothing with it) | It's exchanged for a session token that lasts about 2 years. Covers Switch and Switch 2 play history: total minutes, first/last played, and the last 7 days day by day. If your console is linked to Nintendo's free Parental Controls app, a second sign-in in the same form adds the days before that. No live presence or achievements. |
| **PlayStation** | An NPSSO token: sign in on playstation.com, then open `https://ca.account.sony.com/api/v1/ssocookie` | It's exchanged for a refresh token, which lasts about 2 months; re-enter the NPSSO when it expires. Covers PS4 and PS5 titles with play duration and first/last played times. |
| **Xbox** | An [OpenXBL](https://xbl.io) API key (sign in with your Microsoft account) | Reads title history and the `MinutesPlayed` stat for each title. Only titles whose last-played time changed are looked up again, which keeps you under OpenXBL's free rate limits. A large first import can take a couple of syncs. |
| **RetroAchievements** | Your username and the Web API Key from your [settings page](https://retroachievements.org/settings) | For retro games played in an emulator that is signed in to RetroAchievements. Reads time played, last played, the console and your achievements. A large first import takes a few syncs, two minutes apart. |
| **RomM** | Your server's address and a client API token (RomM's menu → Client API Tokens) with `me.read`, `roms.read`, `roms.user.read` and `devices.read` | For retro games played through your own [RomM](https://github.com/rommapp/romm) server. Reads every play session with its real start and end, the console, covers and what you are playing now. |
| **GameVault** | Your server's address and your username and password there | For DRM-free PC games started from the [GameVault](https://gamevau.lt) app. Reads time played, last played and covers. Vestigo signs out after each check. |
| **itch.io** | An API key from your [itch.io settings](https://itch.io/user/settings/api-keys) | Games started from the [itch app](https://itch.io/app): time played and last played. Play in the browser or outside the app is not timed. A free game is found when it is in one of your collections. From a server only, not the iPhone app. |
| **Lichess** | Your username | All your chess on [lichess.org](https://lichess.org) as one game: total time playing, your last game and whether you are in one now. No key or password: it is on your public profile. |
| **Chess.com** | Your username | Every live game on [Chess.com](https://www.chess.com), with its real start and end, as one game. No key or password. Daily games are left out. Vestigo is not affiliated with Chess.com. |
| **Online-Go** | Your username | Every live game of Go on [Online-Go.com](https://online-go.com), with its real start and end, as one game. No key or password. Correspondence games are left out. |
| **ActivityWatch** | The address of [ActivityWatch](https://activitywatch.net) on your PC, and which program is which game | Play sessions of any PC game, from any store, with their real start and end: the time its window was in front. Games another of your accounts already reads are left out. From a server only, not the iPhone app. |
| **Home Assistant** | Its address, a long-lived access token, and the sensors to read | Any game a sensor there sees, from any store, with real start and end times: a sensor that says which game is on, or one that is on while a game runs. Games another of your accounts already reads are left out. |
| **RescueTime** | An API key from [RescueTime](https://www.rescuetime.com), and which program is which game | Play sessions of any PC or Mac game, to within five minutes, from the last three months on. Games another of your accounts already reads are left out. From a server only, not the iPhone app. |
| **Tachi** | Your username on [Kamaitachi](https://kamai.tachi.ac) or [Bokutachi](https://boku.tachi.ac) | Rhythm games whose scores you send there: every session, from its first score to its last. No key or password. From a server only, not the iPhone app. |
| **Lishogi** | Your username | All your shogi (Japanese chess) on [lishogi.org](https://lishogi.org) as one game: total time playing, your last game and whether you are in one now. No key or password. From a server only, not the iPhone app. |
| **muOS** | The address of your handheld's Web Dashboard | Retro games on a handheld with [muOS](https://muos.dev) Andromeda (2606.0) or later: every session with its real start and length, and the totals from before it kept sessions. Read over your home network while the handheld is on. Games your RetroAchievements account already reads are left out. From a server only, not the iPhone app. |
| **Zaparoo** | The address of the MiSTer, handheld or PC that runs [Zaparoo](https://zaparoo.org), and this server's address in its settings file | Every session with its real start and end, and the console of each game. Most devices other than a MiSTer also need an API key you make up. Games your RetroAchievements account already reads are left out. From a server only, not the iPhone app. |
| **GameScrobbler** | A personal token from [GameScrobbler](https://gamescrobbler.com/dashboard/hub/settings/developer/tokens) (Settings › Developer › Tokens) with the profile, library and activity permissions | Play on Epic, GOG, EA, Ubisoft and Battle.net that it tracks, such as through its Playnite add-on: sessions with their real times, and the total from before it was watching. Games another of your accounts already reads are left out. Its tokens expire, so you paste a new one now and then. |
| **TETR.IO** | Your username | All of [TETR.IO](https://tetr.io) as one game: the total time you have played, on and offline. Your play time has to be visible on your profile. |
| **Drop** | Your [Drop](https://droposs.org) server's address and an API token from your account there (read, collections:read) | Time played for each game in your Drop library, started from the Drop app. |
| **Gaseous** | Your server's address and your username and password there | For retro games played in the browser on your [Gaseous](https://github.com/gaseous-project/gaseous-server) server, version 2 or later. Reads time played and last played for the games it has matched. |
| **Destiny (Bungie)** | Your Bungie name and a free API key from [bungie.net](https://www.bungie.net/en/Application) | What Destiny 2 and the first Destiny counted about you (activities finished, enemies defeated, matches won), on their pages and the Destiny series page. No hours come from it: Steam, Xbox or PlayStation already count those. From a server only, not the iPhone app. Vestigo is not affiliated with Bungie. |
| **Guild Wars 2** | An API key with `characters` from [your ArenaNet account](https://account.arena.net/applications) | The time played, added up over your characters. A character you delete later keeps its time here. |
| **Questarr** | Your server's address, username and password | The play sessions of your own [Questarr](https://github.com/Doezer/Questarr) server: its timer, ones added by hand and ones Playnite sent, with their real start and end. Games another of your accounts already reads are left out, so nothing counts twice. |
| **Custom** | Nothing | Push lifetime totals to `POST /api/v1/accounts/:id/report`. They are compared with the previous report exactly like a platform sync. |

> **Sync frequency vs precision:** you can only see what happened between two snapshots. Daily syncs (the default) give per-day sessions. Hourly syncs give near-exact sessions plus time-of-day stats. Weekly or monthly syncs still work: the minutes are spread across the window, and Steam's 2-week counter or the platform's last-played time narrows it down when available. Each account can override the global schedule.

## Smart handling of your existing playtime

Importing a library with 3,000 hours would normally make "today" look like a 3,000-hour day. Vestigo never records pre-tracking time as play. Instead it **dates** it from everything the platforms report:

- **PlayStation:** first played, last played, launch count and trophy earned times.
- **Steam:** last played, the 2-week counter, achievement unlock times, and purchase dates pasted from your licenses page.
- **Xbox:** last played, achievement unlock times, and screenshot / game clip dates.
- **Bounds:** release dates, account creation date, and dates added from CSV imports.

It then spreads the time over that period:
- **Your own play pattern.** Once a few games have been tracked from first session to last, Vestigo learns how *you* spread play over a game (an early binge, steady evenings, a long tail) and dates history the same way, using your most similar games. Until then it uses a default shape: a burst after starting a game, a taper, and a bump near the last session.
- Each game is capped at 10 hours a day.
- All games together are capped at 12 hours a day, shared across the whole library.

The result:

- **Charts and year-in-review** show this **estimated history** hatched, with a confidence of high, medium or low per game. Turn it on or off on the Activity page.
- **Today, this week, streaks, session counts and averages** only ever use **tracked** play.
- **Time that can't be dated** stays as undated history (lifetime totals only).
- **Games with no playtime at all (optional):** Xbox 360, PS3 and PS Vita games report achievements and a last-played date, and no hours. With **Settings › Games with no playtime › Assume their hours** on (off by default), each gets a guess from what its unlock times show of the play (how many sittings, how long they ran, over how many days, how rare the achievements are) and the kind of game it is, weighed with IGDB's typical time for the game × the share of its achievements you unlocked where IGDB knows one. Tested on 473 games that do report hours, the guess was within a factor of two for two in three; each game's page shows the range its hours likely fall in. Once a platform has 40 games with real hours and achievements, those tune its guesses to how you play: when your real hours usually run 15% or more over or under such a guess, the guesses move with them (between half and twice). The unlock times date it. An Xbox 360 game Xbox does report time for gets a guess too, for its years on the 360: that time is only the play on a newer console. These **assumed hours** are entries of their own with their own pattern and name in every chart and total; nothing a platform reported is changed, and with the setting off none are left. `GET /api/v1/history/assumed` says what the setting adds, or would add.
- **Corrections:** the **Date old games** page (Library › Tidy up) lists the least certain games first. Answer "mostly played in 2023, Apr–Jun" with two taps per game (spread evenly over that period), or choose "Leave out of charts". It also shows how much of your history is solidly dated, and takes the Steam licenses paste.
- **Context for every answer:** each game shows what is known about it: the release date (store or IGDB), the day it was added to your library, first and last played, the first and last achievement before tracking (with their names), the unlocks by month, the first tracked session, and the other platforms' history of the same game. **When did you play this?** (**When you played it** under a game's **Fix this game**, or **Exact dates…** on Date old games) puts all of it beside the date fields, with "Start here" / "End here" on each date and **Use the evidence** for the whole span.
- **Check your dates:** dates you set, or estimates you confirmed, that achievements or the platform's own dates disagree with ("21 achievements unlocked before this start", "Xbox says it was last played after this end") are listed on Date old games and on the game page, until you fix them, let Vestigo date them, or keep yours.

Each platform also *reports* history differently:
- Steam writes totals when a game closes and stamps last-played at **launch**.
- PlayStation reports about 15 minutes late, with launch counts.
- Xbox flushes minutes **during** play.

These differences are declared as per-platform **history models** that drive the sync engine. Presence observations **self-calibrate** them. They are verified by a ground-truth simulator: totals are exact in every scenario, and with presence fewer than 0.3% of minutes land on the wrong day.

Every platform's advantages and limits, and exactly how each is used, are documented in **[docs/PLATFORMS.md](docs/PLATFORMS.md)**. The same information is shown in the app under Accounts → "What each platform reports".

## Game metadata from IGDB (optional)

With a free Twitch app, Vestigo adds IGDB's metadata to your games: genres, themes, modes, perspectives, series, developers, publishers, release dates, ratings and typical times to beat. New parts of the UI appear once games are matched, and fill in while matching runs:

- **Insights:** Genres, makers & engines (genres over time, developers, engines, your pace against the typical time to beat), and the findings that need them.
- **Legends:** makers beyond the built-in list, and console generations told by the platforms a game came out on.
- **Activity:** a Genres card.
- **Library:** Genre, Length and Released filters, and sorts by length, release date and IGDB rating.
- **Game page:** an About card with links and the time to beat against yours.
- **A game's story:** every game page leads with where the game stands in your career (its place among everything you played, its share of all your time, the years it was your most played, its place in its series) and tells it in a few sentences: how it began, where it stands, its years, how you played it, what it left, where it is now. The four figures under the cover are chosen from what is known of the game: tracked sessions when there are any, its place and years when its hours come from history, its achievements when its platform reported no time.
- **What should I play?:** "Finish something" also uses how much of a main story is left.

To set it up:

1. Sign in at [dev.twitch.tv/console/apps](https://dev.twitch.tv/console/apps). The Twitch account needs two-factor authentication.
2. Register an application: any name, OAuth redirect URL `http://localhost`, category Application Integration, client type Confidential.
3. Copy the Client ID, create a secret, and paste both under **Settings → Game details** (or set `VESTIGO_IGDB_CLIENT_ID` and `VESTIGO_IGDB_CLIENT_SECRET`).

How matching works:

- Steam games are matched by their app id. Others are matched by title, and only when IGDB has the same title (or an alternative name of it). An Xbox 360 game's shortened name is read too ("Castlevania LoS", "Enslaved"), when only one Xbox 360 game fits it.
- Games without a safe match are tried again later. **Wrong game?** on a game page lets you pick the match yourself, and that choice is kept.
- **Also look on Wikidata** (Settings › Game details, off until you turn it on) looks for the games IGDB's search does not find through [Wikidata](https://www.wikidata.org), which lists a game's names in many languages and its Steam and IGDB ids. A game is matched only when one game alone has that name.
- Only titles and Steam app ids are sent to IGDB, and to Wikidata when you turn that on. **Not in my library** in What should I play? asks IGDB for well-known games on the platforms you play on, and sends nothing about your library but those. Words you type there are looked for in all of IGDB, so the genres, years and other words in them are sent; words you type for your own library are not. Requests stay under IGDB's limit of 4 a second.
- An IGDB cover is used only for games that have none.

## Steam reviews

Each game on Steam gets the share of its Steam reviews that are positive, and how many there are, from Valve's own review service. It needs no key and is on from the start; turn it off under **Settings → Game details**.

- **Game page:** a Steam reviews line in About, linked to the reviews. When the last three months went clearly better or worse than the whole, it says so.
- **What should I play?:** a game new to you says how many of its reviews recommend it, and warns when the last three months went much worse. Where IGDB has no score, the reviews stand in for it in the guess at your rating. The tags Steam's players give a game say how it feels: that is how the search finds "rainy night" or "cozy".
- **Library:** sort by **Best Steam reviews**. A share from a handful of reviews counts for less than the same share from thousands.
- **Insights › Your library:** the games you liked more or less than most of Steam's players, and the best reviewed games you never opened. The comparison starts at 20 rated games.
- A game you own elsewhere gets its reviews too when IGDB knows its Steam page.
- As on Steam's own pages, only people who bought the game on Steam count. For a free game everyone who reviewed it does.
- The reviews come in slowly in the background, your most played games first, and are read again about once a month (weekly for new games). Only Steam app ids are sent, never your key or account.

## How sessions are computed

```
sync N-1: Hades = 6 000 min      sync N: Hades = 6 090 min
→ session: 90 min, window [sync N-1, sync N], ended ≈ last_played_at
```

1. **First time a game is seen during an account's first sync:** its lifetime total becomes **history**, dated as described above. It is never recorded as play.
2. **A new game shows up in a later sync:**
   - If its playtime fits in the time since the last sync (and PSN doesn't say it was first played earlier), all of it is a session.
   - Otherwise, Steam's 2-week counter decides how much is new, and the rest is history.
3. **Turning a delta into sessions:**
   - **Presence spans:** exact sessions.
   - **PSN launch-count increase:** that many sessions.
   - **Up to 6 hours with a last-played time:** one session pinned to it.
   - **Larger deltas over multi-day windows:** spread over the days.
   - **Steam:** the session is tagged with the device (Deck, Windows…).
4. **Deltas smaller than "minimum session" (default 2 min)** are held back and build up until they're big enough.
5. **Deltas larger than the elapsed time** (offline play or platform back-fill) are capped at the elapsed time. The excess goes to undated history.
6. **Playtime that goes down** is ignored: the total keeps its highest value and no session is created. A lower total is almost always a glitch (an empty stat, a bad report) that comes back later, and following it would count that time again on recovery. Only play above the highest total is new. (A refunded game drops out of the library instead and is marked "no longer in library".)

Synced sessions can be moved to history: delete them, or untick "count in stats". Lifetime totals always come from the platform, so they never change. Manual and imported sessions can be fully edited or deleted.

## Screenshots and clips

Open **Captures** in the menu (under **More** on a phone), or choose **Captures** on a game. The server folder is optional.
Everyone who can open the library can view the media in that folder. Use a dedicated folder
and set a library password before enabling it on a shared network.

* In Unraid, map **Game captures** to your folder read-only, then set **Captures folder** to `/captures`.
  For an older template, add a read-only path to `/captures` and a variable `VESTIGO_CAPTURES_DIR=/captures`.
* In Compose, uncomment the two capture lines and set your host path. For Node, set
  `VESTIGO_CAPTURES_DIR` to an absolute folder path. Restart the server and select **Refresh**.
* The iPhone app can also use an album on **This iPhone** in either library
  mode. The app reads the game catalog when you use an album. No capture folder is needed.
  Photos, filenames, timestamps and match choices stay on the phone. Vestigo keeps references
  to Photos items and never copies the media. An item that is only in iCloud is downloaded by Photos when you
  open it and ask for it, never by itself.
  The iPhone checks the current server game list and platforms before assigning a match.
  No selection is sent. If a title or platform changed, check the updated entry and choose again. **Open server folder** is a separate choice.
  Use **Close server folder** to clear the selection and return to **Open iPhone captures**.
  A shared change already submitted can still finish. If the connection drops, refresh
  the folder and check the result before trying to save it again.

Use JPG, PNG, WebP, AVIF, GIF, BMP, MP4, M4V, MOV or WebM. Playback depends on the browser and codec. Preserve the
Steam `remote/<app id>/screenshots` structure when copying files. Vestigo also recognizes game titles
in filenames from Xbox, PlayStation, NVIDIA and Windows. When a name carries only a time, as on Nintendo Switch, that time decides if it falls inside one tracked session or
within five minutes of an achievement, and no other game was played within the hour. Anything less certain waits in
**Review**, where captures that probably show the same game, or were taken together, can be answered at once. A capture taken between
two others of one game, each within half an hour, takes that game too. A modified date can
change when you copy a file, so it only suggests a game. Choose **Select** on several items
to assign them together. **Not from a game** keeps the item in **All** and removes it from
**Review** until you restore automatic matching. Search by title and platform together,
such as **GoldenEye N64**. If someone changes one of your selected matches, refresh the
folder and review the selection again. A changed game or platform also stops the entire batch. Use **Refresh folder** to see the latest entries.

The server scans when you open the server folder and caches its index for five minutes. It skips symlinks,
hard links, dotfiles and thumbnail folders. It stops at 10,000 files, 30,000 entries or 10 levels
of folders. Time suggestions use up to 50,000 recent records. Files stay on disk. Only corrections
are saved in the library database. A choice stays with its file through a restart, Unraid's mover
or a new host path, and with its game when you rename it, merge it or add a platform. Renaming,
moving within the folder or replacing a file can require a new match. Clear the variable and
restart to disable folder access.

## Importing history

Go to **Settings → Import** and upload a CSV or JSON file (or `POST /api/v1/import`).

```csv
title,platform,playtime_hours,last_played,status,rating
Hades,switch,42,2025-11-02,completed,10
Celeste,import,12.5,,beaten,
```

Optional columns `first_played`, `date_added` and `play_count` help date the hours (see *Smart handling of your existing playtime*).

JSON can include individual sessions, which are tracked as real sessions:
```json
{ "games": [ { "title": "Zelda: TotK", "platform": "switch", "playtime_minutes": 9000,
  "sessions": [ { "date": "2026-03-01", "minutes": 120 } ] } ] }
```

Totals not covered by sessions are filed as history and dated from those columns. Re-importing the same file is safe: it is idempotent. If the same games are also on a synced account, the **Duplicates** page flags them so they aren't counted twice.

Other sources, also under **Settings → Import**:
- **RetroArch, Batocera, ES-DE, LaunchBox and Heroic:** choose the folder the app keeps its play time in. Vestigo reads each game's hours, last play and console, and leaves out games you never played. Heroic's folder must include `store` and `store_cache`.
- **Lutris, Cemu, Prism Launcher and MultiMC:** choose the output of `lutris -lj`, Cemu's `settings.xml` or the launcher's `instances` folder. Minecraft instances are added up as one game.
- **Nintendo Switch:** the JSON file the NX Activity Log homebrew app exports, with every session the console logged. If several people play on the console, only the one who played most is included.
- **PCSX2, DuckStation, Dolphin, PPSSPP, RPCS3 and OpenEmu:** choose the emulator's data folder. Each keeps one total per game. All but OpenEmu keep it by the number on the disc, so the name comes from the emulator's own game list or from your saves, and a game with no name in either is left out and listed.
- **Gaming Gaiden, Vaultime, Onion, GameDiary and the Steam Deck's PlayTime plugin:** choose `GamingGaiden.db`, Vaultime's JSON or CSV export, Onion's `play_activity_db.sqlite`, GameDiary's `backup.json` or PlayTime's `storage.db`. Each session comes in with its date. Steam's own games in PlayTime stay out, because Steam already has their hours.
- **World of Warcraft:** Blizzard does not share how long you played, but the add-ons Broker Played Time, SavedInstances and Altoholic (DataStore) save it. Log in with each character once, close the game and choose the `_retail_`, `_classic_`, `_classic_era_` or `_anniversary_` folder in your World of Warcraft folder. Your characters are added up as one game, Classic apart from the current game, and nothing else in the folder is read. A character you renamed or moved to another realm counts under both names while the add-on still lists the old one.
- **LiveSplit:** choose your `.lss` files. Attempts less than 15 minutes apart become one session, without pauses. A game one of your accounts already counts stays out, so its hours never count twice.
- **Call of Duty:** the web page or ZIP Activision sends when you [ask for your data](https://support.activision.com/privacy). Matches less than 10 minutes apart become one session, and Warzone is a game of its own. Where an account already counts the hours, the matches only add dates. Your browser sends Vestigo the match times and consoles, and leaves out everything else in the report. Only time in matches is in it, not menus or lobbies.
- **Overwatch:** the web page Blizzard sends when you [ask for your data](https://www.blizzard.com/en-us/privacy). Your most played heroes, matches won, eliminations and time in ranked show on the game's page and its series page. Blizzard's hours cover all platforms together, so they are added only when none of your accounts counts Overwatch. Your browser sends Vestigo those numbers and leaves out everything else in the page, such as chats and purchases.
- **Gamery:** its CSV export, with progress, scores, reviews and dates. Gamery keeps no hours.
- **HowLongToBeat:** the CSV exported from your profile, with your times, statuses, scores and notes.
- **GOG Galaxy:** exit Galaxy, then choose `galaxy-2.0.db` in `C:\ProgramData\GOG.com\Galaxy\storage`. Each game's hours and last play come in, also for Epic and other stores you connected to Galaxy. The file also holds Galaxy's sign-ins: it goes only to your own server, which reads play times and names from it and does not keep it. Vestigo never contacts GOG. With several people on one computer, only the one who played most is included, and the same one next time. A database over 64 MB is too large: use the export script. A game you rename in Galaxy comes in as another game next time.
- **Playnite, GOG Galaxy's export script and Grouvee:** choose the CSV. For Playnite use the Library Exporter Advanced add-on with Playnite in English. Games a linked account already tracks keep the account's hours.
- **GameTrack** (iOS/macOS): upload its export ZIP. Its hours mostly mirror Steam, Xbox and PlayStation, so they are used as evidence (unlock times, diary sessions) and never counted twice; games no account here tracks are imported as history, and its statuses, ratings and wish list fill in where Vestigo has none.
  After that, **Settings › GameTrack** can follow your public GameTrack profile by its username: a game you finish or rate there gets its finish date, rating and Beaten here within about an hour. Only gaps are filled, and no hours or games are added. GameTrack lists your 50 latest finishes and doesn't say which were 100%, so the ZIP stays the way to bring your full history. A private GameTrack account can't be read.
- **TrueAchievements:** Xbox lists only your 1000 most recently played titles, so old Xbox 360 games drop off. The TrueAchievements tool on the import page copies your collection from trueachievements.com, and `POST /api/v1/import/trueachievements` adds the missing games and unlock times without changing the hours Xbox reports.
- **Savepoint:** its JSON export, with your statuses, ratings, hours, dates and what you wrote. Hours Vestigo sent there stay out.
- **Slaanesh:** open `/api/games` at its address, save the page as a file and choose it. Your statuses, playthroughs with their hours and dates, ratings and comments come in. What Vestigo sent there stays out.
- **Yamtrack** and **Floppy:** their CSV export (see *Ops* above).

Importing a newer copy of any of these files adds only the new time.

## Works with Floppy

[Floppy](https://github.com/dannyvfilms/Floppy) is a self-hosted tracker for movies, shows, books, music and games. It has Vestigo built in, so your games can sit beside everything else you track. It reads each game's status, time played, rating, notes and dates, and never changes anything in Vestigo. Hours Vestigo only assumes stay out.

You need the `ghcr.io/dannyvfilms/floppy:latest` image, from December 28, 2026 or later.

1. In Vestigo, go to **Settings › API tokens, TV & calendar** and choose **New token**. Turn on **Read only**, create it and copy it.
2. In Floppy, go to **Settings › Providers › Vestigo** and open **Connection**.
3. Enter your server's address, such as `http://192.168.1.20:7720`, paste the token, and choose how often to sync (every 5 to 60 minutes).

What you change in Floppy, such as a rating or a note, stays. A game Vestigo has no IGDB match for is looked up with Floppy's own IGDB keys.

Vestigo can also send your games to Floppy, under **Settings › Report to other apps**. You need only one of the two. Floppy reads from a Vestigo server, so if you use Vestigo only on your iPhone, send from there instead.

## API

Create a token under **Settings → API tokens**. Browse the docs in the app at `/api`, or read the raw OpenAPI spec at `/api/openapi.json`.

A token can be **read only**: it reads stats, the library and what is being played (`/summary`, `/showcase`, `/widget`, `/stats/*`, `/games`, `/sessions`, …) and gets a 403 for everything else. Use one for dashboards. A device with no keyboard, such as a TV, can pair instead: it calls `POST /api/v1/pair`, shows the six-letter code it gets, and polls `GET /api/v1/pair/{id}`; you type the code under **Settings → API tokens → Pair a TV**, and the device receives a read-only token.

```bash
# dashboard numbers
curl -H "Authorization: Bearer vg_…" http://host:7720/api/v1/widget

# push totals for a custom account
curl -X POST http://host:7720/api/v1/accounts/4/report -H "Authorization: Bearer vg_…" \
  -H "Content-Type: application/json" \
  -d '{"games":[{"id":"totk","title":"Zelda: TotK","playtime_minutes":5230}]}'

# log a session
curl -X POST http://host:7720/api/v1/sessions -H "Authorization: Bearer vg_…" \
  -H "Content-Type: application/json" -d '{"game_id":12,"minutes":45,"note":"Chapter 3"}'

# trigger a sync and wait for the result
curl -X POST "http://host:7720/api/v1/accounts/1/sync?wait=true" -H "Authorization: Bearer vg_…"
```

**Pausing a custom tracker** keeps the games and hours already in Vestigo. While paused, the tracker’s report, presence and single-entry playtime requests return HTTP 409. Vestigo does not queue them. Resume the account in Accounts, then send the latest lifetime totals once. Send only current activity for presence. Resuming can include playtime earned during the pause because trackers report cumulative totals.

Main endpoints:
- **Library:** `games`, `games/:id`, `games/:id/merge`, `entries/:id` (exclude, split, move, push playtime)
- **Achievements:** `games/:id/achievements` (the full list, each with its session), summaries on `games/:id`, `achievements` on every session, `stats/achievements`
- **Sessions and stats:** `sessions` (list, create, edit, bulk), `stats`, `stats/heatmap`, `stats/year/:year`
- **Charts and insights:** `stats/punchcard`, `stats/session-lengths`, `stats/platforms` (or `?by=device`), `stats/timeline`, `games/:id/stats`, `stats/library`, `stats/year-over-year`, `stats/records`, `stats/style` (focus, the games started, comebacks), `stats?compare=true&highlights=true` (the previous period and a range's highlights) (tracked play and estimated history always apart; shapes in `/api/openapi.json`)
- **Findings, milestones and legends:** `stats/findings?range=365d` (what stands out in a range, the most telling first), `stats/milestones`, `legends` (the home: career, eras, series, makers, generations, trends, platforms), `legends/:kind/:id` (a story in chapters; kind = series, maker, generation, trend, platform, era or career), `legends/eras` (add, change and remove eras of your own), `franchises`, `franchises/:key`
- **Weekly summary:** `summary/week?weeks_ago=1`, `summary/week/send`
- **IGDB metadata:** `igdb/status`, `igdb/test`, `igdb/run`, `igdb/search`, `games/:id/meta` (match by hand), `tags`, `stats/tags?kind=genre`, `stats/pace`, `games?tag=genre:Indie|mode:Co-operative`, `games?sort=released`
- **Steam reviews:** `games?sort=reviews`, `steam_reviews` in `games/:id`, `stats/reviews`
- **Duplicates:** `duplicates`
- **What should I play?:** `suggest?minutes=60&mode=finish` (picks with reasons), `suggest/feedback` (not now, never, not for me, a pick taken up and what came of it, reset), `suggest?mode=outside` and `suggest/outside` (games you don't have: wish for one, or not for me), `suggest/taste` (what you go for, and more or less of it), `suggest/taste/preview` (what the picks would be with other settings; keeps nothing)
- **Accounts and syncing:** `accounts`, `accounts/:id/sync`, `accounts/:id/report`, `syncs`
- **Admin:** `settings`, `tokens`, `import`, `export`, `backup` (download one now), `backups` (the automatic ones: list, back up now, download, delete)

## Connect an assistant (MCP)

Vestigo is also an [MCP](https://modelcontextprotocol.io) server, so an AI assistant can answer from your library: "How long did Hades take me?", "What did I play in March?", "I have 45 minutes, what should I finish?"

1. In Vestigo, go to **Settings › TV, calendar & API tokens** and choose **MCP key**.
2. Leave **Let it make changes** off if it should only read. Turned on, it can also log play and set a game's status or rating. You can undo each of those under **Recent fixes**.
3. Choose **Make the key**, then copy the address (`http://YOUR-SERVER:7720/mcp`) and the key into your app:

**Claude Code**

```bash
claude mcp add --transport http --scope user vestigo http://YOUR-SERVER:7720/mcp \
  --header "Authorization: Bearer vg_…"
```

**Claude Desktop, with a server at home.** This needs [Node.js](https://nodejs.org) on the computer. In **Settings › Developer › Edit Config**, add this and restart the app:

```json
{
  "mcpServers": {
    "vestigo": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://YOUR-SERVER:7720/mcp", "--allow-http", "--header", "Authorization:${VESTIGO_AUTH}"],
      "env": { "VESTIGO_AUTH": "Bearer vg_…" }
    }
  }
}
```

**Codex:** in `~/.codex/config.toml`, with the key in the environment variable `VESTIGO_TOKEN`:

```toml
[mcp_servers.vestigo]
url = "http://YOUR-SERVER:7720/mcp"
bearer_token_env_var = "VESTIGO_TOKEN"
```

**Cursor:** in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "vestigo": {
      "url": "http://YOUR-SERVER:7720/mcp",
      "headers": { "Authorization": "Bearer vg_…" }
    }
  }
}
```

**VS Code (Copilot):** in `~/.copilot/mcp-config.json`, the same as for Cursor, with `"type": "http",` above `"url"`.

**An assistant on a website**, such as a custom connector on claude.ai, calls your server from the internet. It needs an `https` address that is [reachable from outside](#17-open-it-away-from-home), and a way to send the `Authorization: Bearer` header. Vestigo has no OAuth sign-in, so an app that offers only that can't connect.

**What it can read:** your games with their hours, dates, status, rating and achievements, play sessions, statistics, the year in review, records, series, upcoming releases, what you are playing now, and the picks of What should I play?. What it looks up goes to the company that runs the assistant. Your notes, hidden games, account names and settings are never sent.

**Its key** works at `/mcp` only and can't open the API, and no other token opens `/mcp`. Until you make one, `/mcp` is closed, even on a server with no password. In a household, each person's key reads only their own library, and a child has none. A new password revokes the keys that can make changes. The endpoint speaks MCP 2026-07-28 and the versions back to 2025-03-26, over Streamable HTTP. The iPhone app without a server has no MCP server.

## Logging, errors & diagnostics

- **Console output:** stdout/stderr, which is what `docker logs` and Unraid's log viewer show. Timestamped, levelled and tagged by source (`sync`, `presence`, `api`, `rollup`).
- **Error log:** warnings and errors are also stored in the database for 30 days. Browse, filter and expand stack traces on the **System** page, or call `GET /api/v1/logs`. The sidebar badge shows errors from the last 24 hours, and the dashboard warns about them.
- **Release notes** are in **System**, also linked from **Settings → Help & contact → Version**. The installed notes come from the Unraid changelog and work offline. Choose **Check for updates** to read the latest published notes from GitHub. Checks are manual, shared across tabs and cached for five minutes. Update through your usual server host.
- **System page / `GET /api/v1/system`:** health at a glance.
  - **Per account:** last sync and its duration, failures in the last 7 days, and API calls this hour and in the last 24 hours, against the rate limit.
  - **Presence:** status of the live "currently playing" checks.
  - **History dating:** how many titles are still queued for background lookups.
  - **Server:** request and failure counts, slow requests, and database size.
  - **Console:** recent console output.
  - **Diagnostics download:** a JSON bundle to attach to bug reports.
- **Sync history:** every sync records its API calls, rate-limit hits, warnings, duration and errors.
- **Crashes:** uncaught exceptions are logged before exiting, so the container restarts cleanly. Unhandled promise rejections are logged, not fatal.
- **Webhooks** can be set to fire on errors only.
- **Prometheus metrics** are at `/metrics` (a login or an API token is needed when a password is set): `vestigo_playtime_minutes_total`, `vestigo_playtime_minutes{platform}`, `vestigo_tracked_minutes_total`, `vestigo_sessions_total`, `vestigo_games_total` and `vestigo_account_last_sync_seconds{id,platform,status}`. Each series is also published under its old `playtracker_` name so existing dashboards keep working. Those names are deprecated and stay until 2.0; switch your queries to `vestigo_` when convenient.

| Variable | Default | |
|---|---|---|
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `LOG_FORMAT` | text | Set to `json` for structured logs (Loki or ELK) |
| `VESTIGO_LOG_FILE` | | Also write to a rotating file (5 MB × 2), e.g. `/data/vestigo.log` |
| `LOG_REQUESTS` | `false` | Log every API request. Requests over 3 s are always logged as slow. |

## Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `7720` | HTTP port |
| `TZ` | `UTC` | Timezone for daily buckets and scheduled sync times: a name such as `America/New_York`. The System page says so when it is not one |
| `VESTIGO_DATA` | `/data` | The data folder. It holds `vestigo.db`, or the `playtracker.db` an earlier version created (used in place). |
| `VESTIGO_DB` | | Full path to the database file instead (overrides `VESTIGO_DATA`) |
| `VESTIGO_BACKUP_DIR` | `<data>/backups` | Where automatic backups go. In a household, each added member's go into a folder of their own in there (`household/…`) |
| `VESTIGO_CAPTURES_DIR` | | The folder of screenshots and clips to show under Captures, an absolute path, e.g. `/captures` (see [Screenshots and clips](#screenshots-and-clips)) |
| `VESTIGO_IGDB_CLIENT_ID` / `VESTIGO_IGDB_CLIENT_SECRET` | | A Twitch app's id and secret for IGDB metadata, instead of Settings (see above) |
| `VESTIGO_PASSWORD` | | Password for the UI and API. You can also set one in Settings. With no password, access is open (fine on a trusted LAN). |
| `VESTIGO_SECURE_COOKIE` | `false` | Set to `true` when served over HTTPS |
| `VESTIGO_TRUST_PROXY` | `false` | Set to `true` behind a reverse proxy, so wrong-password lockouts count per visitor (from `X-Forwarded-For`), not for everyone at once. Only with a proxy in front: without one, the header can be faked |
| `VESTIGO_CORS_ORIGIN` | | Lets another origin call the API from a browser |
| `VESTIGO_ALLOWED_HOSTS` | | Only matters without a password. Such an instance answers only to IP addresses, `localhost`, single-label names (`tower`) and local domains (`.local`, `.lan`, `.home`, `.home.arpa`, `.internal`, `.localdomain`, `.fritz.box`), so a website cannot reach it through DNS rebinding. Reach it by another name (a reverse proxy with its own domain)? List that name here, comma separated: `vestigo.example.com`, or `.example.com` for a domain and its subdomains, or `*` for any name. A refused name gets a 403 and one warning in the log that names it. The host of `VESTIGO_CORS_ORIGIN` and requests with an API token are always allowed. |
| `PUID` / `PGID` | `99` / `100` | User and group the container runs as. It starts as root, fixes `/data` ownership, then drops to this user. |
| `VESTIGO_PORT_FALLBACK` | `true` | With host networking, move to the next free port if the chosen one is taken |
| `VESTIGO_MDNS` | `true` | Advertise the server on the local network (Bonjour, `_vestigo._tcp`) so the iPhone app finds it. Needs host networking; in a bridge network the app finds the server on port 7720 instead. Set to `false` to turn it off. |
| `VESTIGO_KEEP_ANSWERS` | `true` | Keep the slow answers (milestones, legends, the Apple TV showcase) in `vestigo.db.answers` beside the library, so the first page after a restart or an update is quick on a big library. They are used only while the library is unchanged. Set to `false` to turn it off. |
| `VESTIGO_MEMORY_MB` | measured | How much memory the server should plan for, in MB, when that is less than the container's limit or the machine has (see [Small machines](#small-machines)). Docker image only |
| `VESTIGO_UMASK` | `077` | Who else can read the database, its backups and the log, which hold your platform sign-ins: nobody by default. `027` lets the group read them, e.g. to copy backups from a share |
| `VESTIGO_UPGRADE_WITHOUT_BACKUP` | | Set to `1` to let an update change the library even when the copy it saves first can't be made. Take it out again afterwards |

Every `VESTIGO_` variable (here and in the logging table above) also works under its PlayTracker name, so existing containers need no change:

| Variable | Also read as |
|---|---|
| `VESTIGO_DATA` | `PLAYTRACKER_DATA` |
| `VESTIGO_DB` | `PLAYTRACKER_DB` |
| `VESTIGO_BACKUP_DIR` | `PLAYTRACKER_BACKUP_DIR` |
| `VESTIGO_IGDB_CLIENT_ID` / `_SECRET` | `PLAYTRACKER_IGDB_CLIENT_ID` / `_SECRET` |
| `VESTIGO_CAPTURES_DIR` | `PLAYTRACKER_CAPTURES_DIR` |
| `VESTIGO_PASSWORD` | `PLAYTRACKER_PASSWORD` |
| `VESTIGO_SECURE_COOKIE` | `PLAYTRACKER_SECURE_COOKIE` |
| `VESTIGO_TRUST_PROXY` | `PLAYTRACKER_TRUST_PROXY` |
| `VESTIGO_CORS_ORIGIN` | `PLAYTRACKER_CORS_ORIGIN` |
| `VESTIGO_ALLOWED_HOSTS` | `PLAYTRACKER_ALLOWED_HOSTS` |
| `VESTIGO_PORT_FALLBACK` | `PLAYTRACKER_PORT_FALLBACK` |
| `VESTIGO_MDNS` | `PLAYTRACKER_MDNS` |
| `VESTIGO_KEEP_ANSWERS` | `PLAYTRACKER_KEEP_ANSWERS` |
| `VESTIGO_UMASK` | `PLAYTRACKER_UMASK` |
| `VESTIGO_LOG_FILE` | `PLAYTRACKER_LOG_FILE` |

When both names are set, the `VESTIGO_` one wins. An empty value counts as not set (Unraid passes a template's empty fields as empty variables).

Everything else (schedule, detection thresholds, webhook, theme) lives in **Settings**.

## Big libraries

Vestigo is built for libraries with tens of thousands of games and years of hourly syncs:

- **Pre-aggregated stats:** every session's minutes are split into per-day and per-hour rollup rows when the session is written. Database triggers queue every change, so edits, merges, exclusions and deletes stay consistent. Stats, charts, streaks, heatmaps and the library are then served from covering indexes, never by scanning raw sessions.
- **Paging:** the library pages from the server with infinite scroll. Sessions use keyset paging (`?before=<next>`), so page 1000 is as fast as page 1.
- **Caching:** results are cached until the next write.
- **Streaming:** exports stream, and imports take bodies up to 256 MB.
- **Duplicate detection** compares each title with its neighbours in sorted order (O(n), not O(n²)).

`npm run bench -- 20000 500000` seeds 20k games across three accounts plus 500k sessions, then times the API. Typical results on a small VM:

| Endpoint | Cold | Cached |
|---|---|---|
| Dashboard `/summary` | ~0.4 s | ~45 ms |
| Library page (any sort/offset) | 30–60 ms | |
| Stats, 30 days / 12 months / all time | 0.1 / 0.2 / 1 s | ~5 ms |
| Sessions page | ~60 ms | |
| Follow-up sync of a 20k-game account | ~0.4 s | |
| Streamed export of everything (79 MB) | ~5 s | |

On upgrade, or if the container's `TZ` changes, the rollups are rebuilt once at startup. That takes about 10 s per 500k sessions.

## Small machines

An old computer, a Raspberry Pi or a small container is enough. The image measures the memory it may use (the container's limit, or the machine's) and keeps within it. Measured with everything opened at once and a backup running:

| Library | Container limit |
|---|---|
| A few hundred games | 96 MB |
| 2,500 games | 128 MB |
| 5,000 games | 160 MB |

With less than about 440 MB the server keeps fewer finished answers in memory, so some pages take longer after a change. Set a limit with `--memory=128m` (`mem_limit: 128m` in Compose), or set `VESTIGO_MEMORY_MB` when other programs need most of the machine.

## Development

```bash
npm start          # http://localhost:7720 (data in ./data)
npm run dev        # restart on change
npm test           # node:test suite: engine, platform simulations, 6-month long run, imports, API, plus test/suite
                   # (its browser UI tests need Playwright + Chromium and are skipped without them)
LONGRUN_REPORT=1 LONGRUN_TZ=Europe/London node --test test/longrun.test.js   # print accuracy figures
```

The app is plain Node 22 with no dependencies and no build step:
- `src/services/sync.js` is the session engine; `src/services/*` holds the rest (stats, insights, history, imports, legends).
- `src/api/routes.js` registers every `/api/v1` route: the files in `src/api/routes/` hold them by area (games, sessions, stats, accounts, …) and `routes/common.js` the helpers they share. `src/services/sync.js` reads an account (`applyItems`), in phases kept in `src/services/sync/` (`run.js`: set up and finish; `delta.js`: new minutes into sessions). `src/db.js` holds the schema and its migrations.
- `src/providers/*` contains the Steam, Xbox, PSN, Nintendo, RetroAchievements, RomM, GameVault, Lichess, Guild Wars 2, Questarr, Chess.com, ActivityWatch, GameScrobbler, TETR.IO, Drop, Gaseous, Online-Go, Home Assistant, RescueTime, Zaparoo, muOS, Lishogi, Tachi and itch.io clients.
- `public/` holds the vanilla-JS single-page app.

The same `src/` also runs inside the iPhone and Apple TV apps (bundled for JavaScriptCore by the private `vestigo-ios` repo). CI builds that bundle and runs its tests on every push when the `VESTIGO_IOS_READ` secret is set, so a change that would break the phone fails here first.

## Support the project

Vestigo is free and open source. There are no ads, no sign-up and no tracking, and your data stays on your own server. If it's useful to you, you can support it on **[Patreon](https://www.patreon.com/cw/charleschuckcharlie)**.

Why it helps:

- **Platforms change without warning.** Only Steam and RetroAchievements have an official API for this. Xbox, PlayStation and Nintendo are read through unofficial routes that can change at any time, and when one does, Vestigo has to be fixed quickly to keep your history right.
- **Testing takes real time.** Each release has to pass more than 6,000 automated tests and checks against real libraries before it ships (see [How Vestigo is made](#how-vestigo-is-made-ai-disclosure)).
- **It stays independent.** Support pays for development time and the tools behind it, so the server doesn't need ads or data deals.

Not able to give? A GitHub star, a bug report or telling a friend helps too.

## How Vestigo is made (AI disclosure)

Vestigo is written with the help of AI coding assistants (Anthropic's Claude), directed and reviewed by its maintainer, who decides what ships.

Nothing reaches the published image without passing the checks:

- **More than 6,000 automated tests** run on every change in CI (`npm test`): the session engine, imports, migrations, backups and restores, sign-in and API security, and every page in a real Chromium browser at phone and desktop sizes. CI fails if the browser tests were skipped.
- **The same engine on the iPhone:** the iPhone app runs this server's code on the phone, and CI runs its engine tests against every change here, so the numbers match everywhere.
- **Data checks against the platforms:** Vestigo's totals and dates are compared with what Steam, Xbox, PlayStation and Nintendo report themselves, using real libraries and seeded test worlds that simulate years of play across time zones and clock changes.
- **Adversarial release checks** before each release try to break sync, imports, undo and the upgrade path from PlayTracker.

The code is open source under the MIT license, so all of it can be read and checked.

## FAQ

**What is Vestigo?**
A free, open-source, self-hosted game playtime tracker. It reads your lifetime playtime from Steam, Xbox, PlayStation, Nintendo Switch, RetroAchievements and [a dozen more services](#connecting-platforms) on a schedule and turns the difference into dated play sessions, stats and achievements.

**How do I install Vestigo on Unraid?**
Open **Apps** in the Unraid web UI, search for **Vestigo** and click **Install** ([Community Apps listing](https://ca.unraid.net/apps/vestigo-07t8p2q1u7vhq6)). No fields need changing. Then open the WebUI on port 7720.

**Can I run it without Unraid?**
Yes. Any machine with Docker works: see [Docker](#docker). It is a single container with no database server.

**Does it track Nintendo Switch playtime?**
Yes, through a Nintendo Account sign-in, using the play history the Nintendo Store app shows.

**What about Epic, GOG, emulators and older consoles?**
Emulator play comes in through RetroAchievements, RomM or Gaseous, or by importing from RetroArch, Batocera and other launchers. Epic, GOG and other PC stores come in through GameScrobbler or ActivityWatch, or by importing from GOG Galaxy (Epic too, once connected there), Heroic or Playnite. For a real cartridge on a real console, use the play timer or type in the hours you remember.

**Does it work with Home Assistant?**
Yes. Add [the Vestigo integration](https://github.com/cmgfender/vestigo-homeassistant) in HACS as a custom repository, then type the code it shows under **Settings › Home Assistant**. From the iPhone app without a server, paste the private link it shows instead: that one shows what you play, and can change nothing.

**Is there an iPhone or Apple TV app?**
Yes. [Vestigo Play Tracker](https://charleschuckcharlie.com/vestigo) runs on iPhone, iPad and Apple TV, with your server or without one. The paywalls are removed, so every feature is open. Both apps are in beta: see [Help test iOS and Apple TV](#help-test-ios-and-apple-tv).

**Is it free?**
The server is free and MIT-licensed, and the paywalls are removed from the iPhone, iPad and Apple TV apps. There are no ads, no sign-up and no tracking, and your data stays with you.

**What happened to PlayTracker?**
It was renamed Vestigo. Existing installs keep updating with nothing to change: see [Upgrading from PlayTracker](#upgrading-from-playtracker-nothing-to-change).

## Help & contact

- Help with Vestigo: help@charleschuckcharlie.com (attach the file from System › Diagnostics after looking it over)
- Everything else: info@charleschuckcharlie.com
- Bugs and ideas can also go in [GitHub issues](https://github.com/cmgfender/playtracker/issues).
- Unraid users: the [support thread on the Unraid forum](https://forums.unraid.net/topic/201657-support-vestigo-play-tracker-formerly-playtracker-self-hosted-game-playtime-tracker/).
- Unraid: the Community Apps listing links here; the template is [`unraid/vestigo.xml`](unraid/vestigo.xml) and the repository profile is [`ca_profile.xml`](ca_profile.xml).

## License

MIT
