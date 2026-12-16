# Logout retry on a compact phone

16 December 2026, following server #215

During the iOS 27.2 simulator rehearsal, server UI test testServerLogoutDuringOutageCanBeRetried failed at the second logout. The test server was unavailable on the first attempt and reported zero completed logouts when connectivity returned. The first and second touches were at (198, 532.5) in a 466 by 678 point window. The recording showed the ten-second red warning over the entire Log out button at the second touch. The button was enabled but could not receive that tap.

The client now shows an inline alert below the button with instructions to retry, tied to the button with aria-describedby. It accounts for the fixed tab bar, restores keyboard focus when appropriate and reuses the alert on another failure. A reply belonging to an old session does not affect a new one. No password is sent or retried automatically. The server still has to confirm logout before Vestigo clears the saved library.

* 63 local Node 26 tests passed in server-start and offline-browser with zero skips.
* The installed-browser and iPhone page journeys now take the server offline twice, check the alert and the actual button hit target, reconnect and tap once. They still require a sign-in form, a cold offline restart with the old library gone, and recovery when the server returns.
* The iPhone simulator must rerun the failed journey with the new server sources. The original run used the previous version. No live accounts were changed.
