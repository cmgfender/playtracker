# Privacy policy: Vestigo Play Tracker

_Last updated: December 11, 2026_

This policy covers Vestigo Play Tracker (the iPhone and iPad app, and its Apple TV app with its Top Shelf), and the Vestigo server.

## The short version

There is no Vestigo account, and nothing about you or your games is sent to the developer unless you email us yourself. Your library lives where you choose to keep it: on your own Vestigo server, or on your iPhone and in your own private iCloud.

## What the app stores, and where

- **Your library**: games, playtime, play sessions, stats, notes, and the platform accounts you connect.
  - With a Vestigo server, it is stored on that server, which you run yourself.
  - With "On this iPhone", it is stored on the device and saved to your private iCloud database (CloudKit) so it reaches your other devices. Apple holds that copy under your Apple Account. The developer cannot read it.
- **Platform sign-ins** (a Steam Web API key, an OpenXBL key, a PlayStation sign-in token, a Nintendo Account session): stored with your library in the same place, and used only to read your own play activity from those services. They travel with the library: with "On this iPhone" they are in the iCloud copy, and in the copy your Apple TV downloads from it. On a server they are in its database and its backups, which only the server's own user can read.
- **Optional services you set up on a server**: a Yamtrack address, username and password, an IGDB key, and a webhook address, stored on the server with your library. A saved Yamtrack password is only ever sent to the address and username it was saved for: change either and Vestigo asks for it again.
- **On the Apple TV**: the server address and its read-only pairing key (kept in the TV's Keychain), or the iCloud copy of your library, and the numbers the Top Shelf shows.
- **App settings**: the mode you chose, your server's address, and whether you've seen the introduction, kept on the device.

## Who the app talks to

- **Your Vestigo server**, at the address you give it or the one it finds on your home network. The Apple TV app talks to it too, once you pair it with a code.
- **The platforms you connect**, to read your own library and playtime: Valve (Steam: api.steampowered.com, steamcommunity.com, store.steampowered.com), OpenXBL for Xbox (xbl.io), Sony (PlayStation: m.np.playstation.com, ca.account.sony.com) and Nintendo (accounts.nintendo.com, api.accounts.nintendo.com, app-api.znej.nintendo.com). On a server it is the server that contacts them. Each has its own privacy policy.
- **IGDB** (by Twitch: api.igdb.com and id.twitch.tv), only if you add your own IGDB keys, to look up game details such as covers and release dates.
- **Apple**, for iCloud (your library copy, also read by the Apple TV app) and the App Store (subscriptions).

### Pictures of games

Covers, icons and achievement pictures are not stored by Vestigo: your browser, the iPhone app and the Apple TV app load them straight from the image servers of the platforms and of IGDB, for example cdn.cloudflare.steamstatic.com, shared.cloudflare.steamstatic.com and media.steampowered.com (Valve), image.xboxlive.com, images-eds-ssl.xboxlive.com and store-images.s-microsoft.com (Microsoft), image.api.playstation.com (Sony), Nintendo's image servers, and images.igdb.com. Like any web page loading a picture, that tells those servers your IP address and which picture was asked for. The Apple TV's sample screen, shown before you connect a library, loads Steam pictures this way too.

A game you import from a file (a CSV, JSON or Yamtrack export) can carry a picture address of its own. Vestigo shows that picture from wherever the address points, so only import files you trust.

### Services you choose to add (server)

- **Yamtrack**: if you connect your own Yamtrack server, Vestigo signs in to it with the username and password you gave and sends each game's title, time played, status, rating and notes.
- **Webhooks**: if you add a webhook address (for example a Discord or Slack channel), Vestigo posts sync results and the weekly summary there: account names, game titles and time played. That service then holds those messages under its own privacy policy.

Nothing else is contacted, and none of these is used unless you set it up.

## Local network

The app asks for Local Network access so it can find a Vestigo server on your home network (Bonjour, and port 7720 on your Wi-Fi network). It only checks whether a Vestigo server answers there.

The Vestigo server announces itself on your home network by Bonjour (its name, port and version), so the app can find it. Set `VESTIGO_MDNS=false` to turn that off.

## What the app does not do

- No analytics, advertising, tracking or third-party SDKs.
- No data sold or shared.
- Nothing is sent to the developer unless you email us yourself (see Sending diagnostics).
- No account with the developer, so there's nothing to delete with us. Deleting the app removes the on-device library. To remove the iCloud copy, go to Settings › [your name] › iCloud › Manage Account Storage › Vestigo Play Tracker › Delete Data. On a server, your data is wherever you run it.

## Sending diagnostics (only when you choose to)

If something goes wrong you can send diagnostics from the iPhone app (App settings › Help › Send diagnostics). Nothing is sent automatically. The app first shows you the whole report, and it is sent as an ordinary email from your own Mail app to help@philappdelphia.com, so you can read, change or cancel it before it goes. The report holds:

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

- Help with the app: help@philappdelphia.com
- Everything else: info@philappdelphia.com
- Or open an issue at https://github.com/cmgfender/playtracker/issues.
