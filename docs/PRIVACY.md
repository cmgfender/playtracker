# Privacy policy: Vestigo Play Tracker

_Last updated: December 6, 2026_

This policy covers Vestigo Play Tracker (the iPhone and iPad app) and the Vestigo server.

## The short version

There is no Vestigo account, and nothing about you or your games is sent to the developer. Your library lives where you choose to keep it: on your own Vestigo server, or on your iPhone and in your own private iCloud.

## What the app stores, and where

- **Your library**: games, playtime, play sessions, stats, notes, and the platform accounts you connect.
  - With a Vestigo server, it is stored on that server, which you run yourself.
  - With "On this iPhone", it is stored on the device and saved to your private iCloud database (CloudKit) so it reaches your other devices. Apple holds that copy under your Apple Account. The developer cannot read it.
- **Platform sign-ins** (a Steam Web API key, an OpenXBL key, a PlayStation sign-in token, a Nintendo Account session): stored with your library in the same place, and used only to read your own play activity from those services.
- **App settings**: the mode you chose, your server's address, and whether you've seen the introduction, kept on the device.

## Who the app talks to

- **Your Vestigo server**, at the address you give it or the one it finds on your home network.
- **The platforms you connect**, to read your own library and playtime: Valve (Steam), OpenXBL (Xbox), Sony (PlayStation) and Nintendo. Each has its own privacy policy.
- **IGDB** (by Twitch), only if you add your own IGDB keys, to look up game details such as covers and release dates.
- **Apple**, for iCloud (your library copy) and the App Store (subscriptions).

## Local network

The app asks for Local Network access so it can find a Vestigo server on your home network (Bonjour, and port 7720 on your Wi-Fi network). It only checks whether a Vestigo server answers there.

## What the app does not do

- No analytics, advertising, tracking or third-party SDKs.
- No data sold or shared.
- No account with the developer, so there's nothing to delete with us. Deleting the app removes the on-device library. To remove the iCloud copy, go to Settings › [your name] › iCloud › Manage Account Storage › Vestigo Play Tracker › Delete Data. On a server, your data is wherever you run it.

## Subscriptions

Purchases are handled by Apple. The developer receives no payment details. You can manage or cancel a subscription in Settings › [your name] › Subscriptions.

## Children

The app is not directed at children under 13 and collects no personal data from anyone.

## Contact

Questions: open an issue at https://github.com/cmgfender/playtracker/issues.
