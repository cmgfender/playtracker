# Households in Vestigo

A server can keep a separate game library for each person at home. People can play the same game and keep different playtime, achievements, ratings and notes. Household setup is optional. An existing solo installation opens as usual.

## Set up on your home network

1. Use the current web app from the same address you normally use for Vestigo. Prefer HTTPS on networks other people can access. A local HTTP connection carries passwords and links in clear text.
2. In **Settings → Password**, set a server password if needed. Sign in with it, then choose **Settings → Household → Set up household**.
3. Under **Keep your library**, choose a household name. Invited members see it with the server address. Enter your name, the server password, a different personal password and a device name. Vestigo creates and checks a local recovery copy. If it cannot, check available storage and folder permissions before retrying.
4. Save the one-time recovery code somewhere private. The original games, sources and history belong to the first owner. Old browser sessions end. Existing integration keys keep their existing library access. Review them in Settings.
5. In **Members**, choose **Add member**. Choose a name, color and role. **On this device** locks your view before handoff. **Invite a device** creates a one-use link and QR that expire in ten minutes. Use an address reachable from the receiving phone. A link made on localhost points back to the phone itself.

The new member chooses a personal password and gets an empty library. Have each person add their own platform accounts and import files from their own profile. Names are display labels. Two people can use the same name. Choose different colors and use distinct personal passwords.

## Daily use

| Control | What happens |
| --- | --- |
| **Switch member** | Locks the outgoing library and shows the shared picker. Each person unlocks their own games. |
| **Lock** | Ends the active session. Reopen with your personal password. |
| **My devices → Pair device** | Adds a browser to the same library. Open the link on the new device and compare its code with **Invitations → Review** on the original device. Approve there, then check approval on the new device. |
| **Devices → Revoke access** | Ends the selected browser's access. Already downloaded files stay on that device. Revoke independent API and TV keys under **Settings → API tokens** as needed. |
| **Privacy** | Choose whether a shared device can show names and avatars. Use a personal device if you want only your own library to open. |
| **Sign out** | Ends this browser's access. Other browsers are unchanged. |

A new membership and a second device are different actions. A TV uses the existing read-only TV pairing flow. Approve it while signed into the intended library. Each TV key is tied to that library.

## Permissions and sharing

- **Owner** manages invitations, devices and membership. Management shows device metadata and member status. It does not provide access to another adult's games. The person operating the server can read files and backups.
- **Member** has a personal library, can manage personal devices and can choose to share.
- **Child** can accept an approved game and log play. An owner pairs additional devices and chooses games to offer. A child cannot browse adult suggestions, publish titles, import accounts or manage the server.

**Share with household** shares the title of a game you choose. Saving it makes an independent copy. Unsharing leaves that copy alone. For co-op, choose another adult and a session. That person sees the title, duration and available session time. **Confirm play** records play in their library. **Decline** changes no play history. Check whether a platform already logged the session before confirming.

## Lost access and membership changes

Use **Forgot password?** with your personal recovery code. Resetting it ends your sessions and invalidates your integration keys. Save the replacement code. If the owner loses the code too, the server operator can issue a replacement from a private terminal in the running server container.

```sh
node /app/src/household-recovery.js
```

Use the server's configured data directory. The command replaces the owner's prior recovery code. Keep its output out of screenshots and logs. It never prints an existing password. Use the replacement on the sign-in screen.

**Pause member** ends access, integration keys and scheduled work for that library. **Resume member** requires fresh sign-in. Recreate any needed integration keys. Before **Remove member**, let the person export their games. Removal archives the library on this server and withdraws shared contributions. **Restore member** brings back the same library without restoring old browser grants. To transfer ownership, the owner proposes an active adult in **Members** and the recipient accepts with their own password.

## Storage and recovery

Preserve the original database and its adjacent `.household` directory together. For example, a server using `vestigo.db` keeps `vestigo.db.household/members.db`, `before-household.db` and a private folder per additional member. An older installation using `playtracker.db` keeps its original filename. Each member's scheduled database backups are local to that member's library. If a restored database belongs to a different member, Vestigo keeps it closed. Restore the matching folder before retrying. The server's configured captures folder belongs to the original library.

A personal export or database backup covers one library. For full-server recovery, stop the server and copy the complete data directory including SQLite side files and the adjacent household directory. Protect the copy as sensitive. Test a restore in a separate location before relying on it. Review access and revoke stale grants after restoring a whole server snapshot. Never start a pre-household build against an active household directory. To roll back, use an isolated copy of the pre-setup database and retain the newer data separately.

The home server must be reachable. A lost internet connection alone does not stop local play logging. Provider imports need connectivity to the provider. Household screens avoid replaying personal data from the browser's offline cache.
