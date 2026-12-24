# Privacy policy: Vestigo Play Tracker

_Last updated: December 23, 2026_

This policy covers Vestigo Play Tracker (the iPhone and iPad app, and the Apple TV app) and the Vestigo server.

## The short version

There is no Vestigo account, and nothing about you or your games is sent to the developer unless you email us yourself. Your library lives where you choose to keep it: on your own Vestigo server, or on your iPhone and in your own private iCloud.

## What the app stores, and where

- **Your library**: games, playtime, play sessions, stats, notes, and the platform accounts you connect.
  - With a Vestigo server, it is stored on that server, which you run yourself.
  - With "On this iPhone", it is stored on the device and saved to your private iCloud database (CloudKit) so it reaches your other devices. Apple holds that copy under your Apple Account. The developer cannot read it.
- **Platform sign-ins** (a Steam Web API key, an OpenXBL key, a PlayStation sign-in token, a Nintendo Account session (and a second one if you add older days from Parental Controls), a RetroAchievements web API key, a Guild Wars 2 API key, a GameScrobbler, RomM or Drop token, the username and password of your own GameVault, Gaseous or Questarr server, or an ActivityWatch key), and the keys and addresses of apps you choose to report to: stored with your library, and used only for the services they belong to.
  - On a Vestigo server they are in its database, so they are in the backups it makes and the ones you download too. The JSON and CSV exports leave them out.
  - With "On this iPhone" they are taken out of the library before it is saved to iCloud and kept in your iCloud Keychain instead. An Apple TV that opens your iCloud library does not get them, and a backup you share from the phone leaves them out.
- **Screenshots and clips**, only if you turn on Captures. With a server folder, the files stay in the folder you choose and the server only reads them. Anyone who can open your library can see them. With an iPhone album, the photos stay in Photos: their names, times and the games you match them to are kept on the phone and are not sent to your server or to us.
- **Calendar on your iPhone**, only if you turn it on in App settings. Vestigo makes a calendar of its own, called Vestigo, and keeps your play sessions in it: the game's title, when you started and stopped, and how long you played. It adds, changes and deletes only its own events, and does not read or change your other calendars. iOS keeps the calendar in the account your new events go to, often iCloud, and apps you let read your calendars can see it.
- **Siri, Shortcuts and Search**: the app gives iOS the titles of your games, so you can say a game's name to Siri or find it in Search. iOS keeps them on the device. They are not sent to us.
- **App settings**: the mode you chose, your server's address, and whether you've seen the introduction, kept on the device.
- **On Apple TV**: the TV only reads. It opens your library from your server (with a read-only token you approve) or from your private iCloud, and shows a summary in Top Shelf on the Home screen. It stores the last showcase on the TV so it can show it while the server is unreachable.

## Who the app talks to

- **GitHub**, only when you choose **Check for updates** in System. Your server requests the public release notes. GitHub sees the server’s IP address. Vestigo sends no library data, account details or installed version.
- **Your Vestigo server**, at the address you give it or the one it finds on your home network.
- **The platforms you connect**, to read your own library and playtime, and the release dates of games on your Steam wishlist: Valve (Steam), OpenXBL (Xbox), Sony (PlayStation), Nintendo, RetroAchievements, Lichess, Lishogi, Chess.com, GameScrobbler, TETR.IO, Online-Go.com, Tachi (Kamaitachi or Bokutachi) and ArenaNet (Guild Wars 2), and RescueTime, which is asked only for the programs you name. Each has its own privacy policy. A RomM, GameVault, Drop, Gaseous, Questarr, Zaparoo or muOS device or server you connect is your own, at the address you give, and so is ActivityWatch on your PC, which is asked only for the programs you name, and Home Assistant, which is asked only for the sensors you name.
- **IGDB** (by Twitch), only if you add your own IGDB keys, to look up game details such as covers and release dates.
- **Wikidata** (by the Wikimedia Foundation), only if you turn it on, to look for games IGDB has no match for: their titles and Steam app ids.
- **Apple**, for iCloud (your library copy) and the App Store (subscriptions).

### Images

Game covers, achievement icons and platform art load straight from where they are hosted: Valve's, Microsoft's, Sony's, Nintendo's and RetroAchievements' image servers, and IGDB's. That happens in the browser, on the iPhone and on the Apple TV, so those services see your device's IP address when an image loads, as they would on their own sites. A cover address that comes from a file you import, or from a RomM, GameVault or Questarr server you connect, loads from whatever site it names.

### Optional services you set up

Only if you turn them on in Settings, the server also talks to:

- **Your Yamtrack server**, at the address you give, to send your games and playtime there.
- **Apps you choose to report to**, only after you set one up, each at the address or page you give: Ryot, Notion, Airtable, Grist, Obsidian and NeoDB (your games with their status, dates and rating, and hours where the app has a place for them), RomM and Questarr (play sessions with their start and end), Beeminder (the hours you played on each of the last 30 days), Mastodon, Bluesky, or a Discord or Slack channel or Matrix room (a post with the title, hours and rating of each game you finish, which others can see). Notion, Airtable, Beeminder, Bluesky, Discord and Slack, and most Grist, Matrix, NeoDB and Mastodon sites, are run by others, with their own privacy policies. Hidden games are never named.
- **Your Home Assistant**, after you connect it with a code or a private link, at its own address. It gets what you are playing now, the last game you played, your totals, streak and hours by day and platform, recent trophies and finished games, the next release on your wishlist, the suggestion for tonight, and whether each linked account still syncs. With a code it can also show your captures, and it tells Vestigo when a console you chose was on. It can start the play timer, log play or change a status only if you allow changes. Its key opens nothing else in Vestigo and can be ended in Settings. Home Assistant keeps its own history of what it was told.
- **Apps you choose to report to**, only after you set one up, each at the address or page you give: Ryot, Notion, Airtable, Grist, Baserow, Obsidian, Trilium, SilverBullet, Savepoint, Floppy, Slaanesh and NeoDB (your games with their status, dates and rating, and hours where the app has a place for them), your own VideoGameTrackarr server (the games you have on a platform), RomM, Questarr and solidtime (play sessions with their start and end), Beeminder (the hours you played on each of the last 30 days), Beaver Habits (which of the last 30 days you played on), your own Memos server (the games you played on each of the last 30 days, for how long, and what you finished), Mastodon, Bluesky, and a Discord or Slack channel, Matrix room or your own blog through Micropub (a post with the title, hours and rating of each game you finish, which others can see), a TRMNL display (your hours today, in the last 7 days and in all, your streak, and the last five games you played), or Home Assistant (what you are playing now, the last game you played, and your totals and streak). Notion, Airtable, Beeminder, TRMNL, Bluesky, Discord and Slack, and most Grist, Baserow, Matrix, NeoDB and Mastodon sites, are run by others, with their own privacy policies. Hidden games are never named.
- **Apps you choose to report to**, only after you set one up, each at the address or page you give: Ryot, Notion, Airtable, Grist, Baserow, Obsidian, Trilium, Savepoint, Floppy and NeoDB (your games with their status, dates and rating, and hours where the app has a place for them), RomM and Questarr (play sessions with their start and end), Beeminder (the hours you played on each of the last 30 days), Habitica (that you played on a day, or finished a game, without saying which), your own Memos server (the games you played on each of the last 30 days, for how long, and what you finished), Mastodon, Bluesky, and a Discord or Slack channel or Matrix room (a post with the title, hours and rating of each game you finish, which others can see), or Home Assistant (what you are playing now, the last game you played, and your totals and streak). Notion, Airtable, Beeminder, Habitica, Bluesky, Discord and Slack, and most Grist, Baserow, Matrix, NeoDB and Mastodon sites, are run by others, with their own privacy policies. Hidden games are never named.
- **Notifications**, through a webhook you choose (for example Discord or Slack), ntfy, Gotify or Telegram. The service you pick receives sync results, a weekly summary, milestones, games you took to 100% and a reminder that a sign-in is about to end: game titles, play time and the name you gave the account, never the sign-in itself. ntfy.sh and Telegram are run by other companies, with their own privacy policies.
- **Apps you choose to report to**, only after you set one up, each at the address or page you give: Ryot, Notion, Airtable, Grist, Obsidian and NeoDB (your games with their status, dates and rating, and hours where the app has a place for them), RomM and Questarr (play sessions with their start and end), Beeminder (the hours you played on each of the last 30 days), Mastodon, Bluesky, and a Discord or Slack channel or Matrix room (a post with the title, hours and rating of each game you finish, which others can see), or Home Assistant (what you are playing now, the last game you played, and your totals and streak). Notion, Airtable, Beeminder, Bluesky, Discord and Slack, and most Grist, Matrix, NeoDB and Mastodon sites, are run by others, with their own privacy policies. Hidden games are never named.
- **Notifications**, through a webhook you choose (for example Discord or Slack), ntfy, Gotify, Telegram or your own Apprise server, which passes it on to the services you saved there. The service you pick receives sync results, a weekly summary, milestones, games you took to 100% and a reminder that a sign-in is about to end: game titles, play time and the name you gave the account, never the sign-in itself. ntfy.sh and Telegram are run by other companies, with their own privacy policies.
- **A spreadsheet**, if you make a spreadsheet link. Anyone who has the link can read your games or your play as a table. Google Sheets and Excel keep their copy where you keep the sheet. You can revoke the link in Settings, but a sheet may keep what it has already read.
- **A calendar app**, if you make a calendar link. Anyone who has the link can read your last two years of play sessions: game titles, times and platforms, not your notes. A link for upcoming releases shows only the games on your wishlists and their release dates. Google Calendar and Outlook.com keep their copy on their own servers. You can revoke the link in Settings, but a calendar may keep what it has already read.

## Local network

The app asks for Local Network access so it can find a Vestigo server on your home network (Bonjour, and port 7720 on your Wi-Fi network). It only checks whether a Vestigo server answers there. With "On this iPhone", the app also uses your network to reach a server of your own that you connected, such as Home Assistant, at the address you gave. A Vestigo server announces itself on your home network the same way (Bonjour), so the app can find it; set VESTIGO_MDNS=false to turn that off.

## What the app does not do

- No analytics, advertising, tracking or third-party SDKs.
- No data sold or shared.
- Nothing is sent to the developer unless you email us yourself (see Sending diagnostics).
- No account with the developer, so there's nothing to delete with us. Deleting the app removes the on-device library. To remove the iCloud copy, go to Settings › [your name] › iCloud › Manage Account Storage › Vestigo Play Tracker › Delete Data. On a server, your data is wherever you run it.

## Sending diagnostics (only when you choose to)

If something goes wrong you can send diagnostics from the iPhone app (App settings › Help › Send diagnostics). Nothing is sent automatically. The app first shows you the whole report, and it is sent as an ordinary email from your own Mail app to help@charleschuckcharlie.com, so you can read, change or cancel it before it goes. The report holds:

- the app's version and build, the iOS version and device model, your time zone, and whether your library is on a server or on the iPhone;
- iCloud and subscription status (active or not, never payment details);
- on the iPhone, recent errors and warnings and the last syncs: when, which platform, whether they worked and how many games and minutes they changed.

Before you see it, the app removes keys, tokens, passwords, cookies, web and server addresses, IP addresses, email addresses, account ids and file paths. Error messages may still name a game; you can see that in the preview and remove it. We use a report only to answer you and fix the problem, and delete it when the conversation is over.

On a Vestigo server, System › Diagnostics downloads a similar file for you to look over and attach yourself.

## Subscriptions

Purchases are handled by Apple. The developer receives no payment details. You can manage or cancel a subscription in Settings › [your name] › Subscriptions.

## Children

The app is not directed at children under 13 and collects no personal data from anyone.

## Contact

- Help with the app: help@charleschuckcharlie.com
- Everything else: info@charleschuckcharlie.com
- Or open an issue at https://github.com/cmgfender/playtracker/issues.
