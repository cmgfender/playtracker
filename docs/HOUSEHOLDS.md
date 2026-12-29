# Households in Vestigo

A Household is a server you run for friends and family. Everyone you invite gets a private game library. They can live anywhere, as long as their device can reach your server. People can play the same game and keep different playtime, achievements, ratings and notes. Household setup is optional. An existing solo installation opens as usual.

## Set up the server

1. Use the current web app from the same address you normally use for Vestigo. Prefer HTTPS on networks other people can access. A local HTTP connection carries passwords and links in clear text.
2. In **Settings → Password**, set a server password if needed. Sign in with it, then choose **Settings → Household → Set up household**.
3. Under **Keep your library**, choose a household name. Invited members see it with the server address. Enter your name, the server password, a different personal password and a device name. Vestigo creates and checks a local recovery copy. If it cannot, check available storage and folder permissions before retrying.
4. Save the one-time recovery code somewhere private. The original games, sources and history belong to the first owner. Old browser sessions end. Existing integration keys keep their existing library access. Review them in Settings.
5. In **Members**, choose **Add member**. Choose a name, color and role. **On this device** locks your view before handoff. **Invite a device** creates a one-use link and QR that expire in ten minutes. Use an address reachable from the receiving phone. A link made on localhost points back to the phone itself.

The new member chooses a personal password and gets an empty library. Have each person add their own platform accounts and import files from their own profile. Names are display labels. Two people can use the same name. Choose different colors and use distinct personal passwords.

### Upgrading an existing Unraid server

1. Let any offline edits sync. Stop the Vestigo container and back up its complete appdata folder. Keep the same data mapping and server address when you update the container.
2. Start Vestigo and check a familiar game, its playtime and a private note before setting up the Household. If the library looks empty, stop and check the mapping before continuing.
3. After setup, check the same game as the owner. Use **Lock** before handing over a shared screen. Reopen Vestigo on every previously signed-in browser while it can reach the server. Verify that the old sessions ask for an unlock. A disconnected device can still hold its saved solo library until it reconnects.

## Invite someone away from home

At home, use **Add member → Invite a device** as usual. Links open at the address you used to reach Vestigo. If that address is only available on your home network, sending the link alone will not connect a friend across town.

As the Owner, open **Settings → Household → Members → Access away from home → Get a link**. Choose who will connect, then pick the service you use. The guide shows the steps, values to copy and a link to the provider’s instructions. You make network changes in that service. Vestigo does not install software, start a tunnel, publish your server or ask for provider credentials.

| What your guest needs | Choose | Options |
|---|---|---|
| A browser and permission to sign in at your gateway | Browser only | [NetBird web sign-in](https://docs.netbird.io/manage/reverse-proxy/authentication), [Cloudflare Tunnel with Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/), [Pangolin](https://docs.pangolin.net/manage/resources/understanding-resources), [ngrok with an email allowlist](https://ngrok.com/docs/gateway/examples/oauth-protection) |
| A phone enrolled in your private network | Private network | [Tailscale on Unraid](https://docs.unraid.net/unraid-os/system-administration/secure-your-server/tailscale/), [Tailscale on the host](https://tailscale.com/docs/solutions/host-private-server-docker), [NetBird-Only](https://docs.netbird.io/manage/reverse-proxy/authentication), [WireGuard](https://docs.unraid.net/unraid-os/manual/security/vpn/), [Twingate](https://www.twingate.com/docs/resource-aliases), [ZeroTier](https://docs.zerotier.com/start/) |
| Access to a protected HTTPS site you already manage | My proxy | [Nginx Proxy Manager](https://nginxproxymanager.com/), [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy), [NGINX](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) or [SWAG](https://docs.linuxserver.io/general/swag/), [Traefik](https://doc.traefik.io/traefik/reference/dynamic-configuration/docker/) |

**Protect the whole site first.** The web port serves the entire app, including administration. Do not forward it directly from your router or publish it with an unrestricted tunnel. Limit access to the people you invite. A gateway login and a Household membership serve separate purposes. Confirm that someone outside the allowed group cannot reach Vestigo.

**On Unraid**, open **Docker → Vestigo → Edit**. Check **WebUI Port**. If the host maps 18772 to 7720, enter `tower:18772` under **Server and port**. Replace `tower` with the name or LAN IP your proxy can reach. The examples and copy buttons update as you type. This field accepts an HTTP destination and stays in the guide. It changes no container settings.

- **Tailscale in the Vestigo container** uses the internal port. Enable **Use Tailscale**, set **Tailscale Serve** to **Serve** and **Tailscale Serve Port** to **7720**. Apply and approve the container from its log. Give the intended devices access to this machine.
- **Tailscale on the Unraid host** uses the mapped port. Confirm it works locally on the host before copying the command. A proxy on Vestigo’s Docker network can use the container name and internal port 7720.
- **Existing installations** may already have **Secure cookie** and **Trust proxy** in the expanded container settings. Edit those entries if present. Avoid adding duplicate variables.

Use your HTTPS hostname in **Address to check**. Keep the original Host header, including a nonstandard port, and disable API caching. Before setting `VESTIGO_SECURE_COOKIE=true`, verify that HTTPS also works at home. Set `VESTIGO_TRUST_PROXY=true` only if clients must pass through a trusted proxy that sets the visitor address. See the [server settings](../README.md#configuration).

### Check the address before sending an invitation

1. Enter your HTTPS hostname without any path, password or invitation. If you already have one, choose **I already have an address**. A private network that already reaches your regular LAN address can use that address directly.
2. Choose **Check on phone**. Switch off Wi-Fi and connect the private network if needed. Scan the QR or open **Copy test link** on the phone within ten minutes. If the gateway asks you to sign in first, do so and reopen the test link if necessary.
3. Enter the six digits on the original device. If the phone shows a different app or a Vestigo password prompt, stop and check the destination. A successful check confirms that phone reached this installation. Someone else’s access and the gateway’s restrictions need separate checks.
4. Choose **Invite someone** on the success screen to use the checked address straight away. You can also go back later and choose **Add member → Invite a device**, then select the checked address. Both the private link and QR update. Send one to the intended person only. The test code cannot join the household. Creating a replacement invitation retires the earlier one.

Ordinary invitations start with the current address. The **Invite someone** shortcut selects the address you just confirmed while it is still available. The checked address is available to the owner device for up to 24 hours, ending earlier on lock, sign-out or server restart. **Forget address** removes the choice. To cancel a pending invitation, go to **Invitations → Cancel**. To end access for a joined phone, revoke it under **Devices**. To close the network route, disable it at the gateway.

## Daily use

| Control | What happens |
| --- | --- |
| **Switch member** | Locks the outgoing library and shows the shared picker. Each person unlocks their own games. |
| **Lock** | Ends the active session. Reopen with your personal password. |
| **My devices → Pair device** | Adds a browser to the same library. Leave the QR open and scan it on the new device. Compare the codes, choose **Codes match** on the original device, then **Check approval** on the new device. If you closed the QR, open **Invitations → Review**. |
| **Devices → Revoke access** | Ends the selected browser's access. Already downloaded files stay on that device. Revoke independent API and TV keys under **Settings → API tokens** as needed. |
| **Privacy** | Choose whether a shared device can show names and avatars. Use a personal device if you want only your own library to open. |
| **Sign out** | Ends this browser's access. Other browsers are unchanged. |

If two members have the same name, look for the avatar color written next to it, such as **Sam · Ocean**. The picker, sharing choices and member confirmations use that label.

Keep the approving device signed in until the new device finishes pairing. If you switch accounts or sign out first, start again with **Pair device**. Changing the owner also cancels unfinished child pairings. Pairing on a shared tablet keeps the tablet shared.

Lock, Switch member and Sign out hide your library immediately in this browser. If the server cannot confirm the change, keep the device with you, reconnect and choose **Try again**. Wait for the picker or unlock screen before handing it over. Other devices retain their own sessions. On a shared screen, returning after a minute in the background requires another unlock. A new membership and a second device are different actions. A TV uses the existing read-only TV pairing flow. Approve it while signed into the intended library. Each TV key is tied to that library.

## Permissions and sharing

- **Owner** manages invitations, devices and membership. Management shows device metadata and member status. It does not provide access to another adult's games. The person operating the server can read files and backups.
- **Member** has a personal library, can manage personal devices and can choose to share.
- **Child** can accept an approved game and log play. An owner pairs additional devices and chooses games to offer. A child cannot browse adult suggestions, publish titles, import accounts or manage the server.

**Share with household** shares the title of a game you choose. Saving it makes an independent copy. Unsharing leaves that copy alone. For co-op, choose another adult and a session. Check the recipient and duration in the preview before sharing. Only that person receives the title, duration and available session time. **Confirm play** records play in their library. **Decline** changes no play history. Check whether a platform already logged the session before confirming.

### Help a child export their library

On the child’s device, open **Household → Privacy → Request export**. On the owner’s own device, open **Household → Privacy**, check the child and device names, then choose **Approve export** and confirm with the owner’s personal password. The owner can also decline or revoke approval here.

The child chooses **Check approval → Download my library** to save a JSON file of their own games and play history. Only the requesting session gets one download. The request expires ten minutes after it was made. Locking, signing out or restarting the server ends it sooner. If the download is interrupted, request a new approval. Keep the file on a trusted device because anyone with the file can read it.

## Shared consoles

A console reporting when it turns on and off cannot tell who played. Vestigo keeps this time separate until someone confirms it. Personal platform accounts continue to sync into the member’s own library. If two sign-ins resolve to the same player, the second import stops.

1. The person who connected the console opens **Household → Devices**. Under **Console play**, choose **Who played?** and send the time for review. Nobody is preselected. The owner has no automatic access to another member’s console.
2. The player opens **Review console play**, selects **Choose game**, picks a game from their own library and chooses **Confirm play**. Only that library gains time. The sender never sees the game through this flow. Use **Dismiss** if the session was already counted or the console was just left on.
3. For a console used by one player, choose **Change player** under **Future play**. The other person can accept or decline. New sessions wait for assignment until they accept. Every session still needs confirmation. Use **Ask each time** to share the console again.

A change applies to sessions that start after acceptance. It leaves earlier suggestions and saved history in place. A recipient can stop receiving future play. For a child, the owner selects the child and the child chooses from approved games.

## Lost access and membership changes

To change your password, open **Settings → Household → Privacy → Change password**. Your other devices are signed out and tokens that can make changes stop working. **New recovery code** in the same place replaces a code you lost.

Use **Forgot password?** with your personal recovery code. Resetting it ends your sessions and invalidates your integration keys. Save the replacement code. If the owner loses the code too, the server operator can issue a replacement from a private terminal in the running server container.

```sh
node /app/src/household-recovery.js
```

Use the server's configured data directory. The command replaces the owner's prior recovery code. Keep its output out of screenshots and logs. It never prints an existing password. Use the replacement on the sign-in screen.

**Pause member** ends access, integration keys and scheduled work for that library. **Resume member** requires fresh sign-in. Recreate any needed integration keys. Before **Remove member**, let the person export their games. Removal archives the library on this server and withdraws shared contributions. **Restore member** brings back the same library without restoring old browser grants. To transfer ownership, the owner proposes an active adult in **Members** and the recipient accepts with their own password.

## Storage and recovery

Preserve the original database and its adjacent `.household` directory together. For example, a server using `vestigo.db` keeps `vestigo.db.household/members.db`, `before-household.db` and a private folder per additional member. An older installation using `playtracker.db` keeps its original filename. Each member's database backups go into a folder of their own: `backups` inside their folder, or `household/<member folder's name>` inside `VESTIGO_BACKUP_DIR` when that is set. Only that member sees them in Settings. If a restored database belongs to a different member, Vestigo keeps it closed. Restore the matching folder before retrying. The server's configured captures folder belongs to the original library.

Vestigo copies `members.db`, the list of members and their sign-ins, into the original library's backup folder with each of that library's backups and whenever members change. The copies are named `vestigo-household-….db`, as many are kept as backups, and Settings doesn't list them because they hold password hashes. If `members.db` is missing or damaged when the server starts, Vestigo brings back the newest copy that belongs to the library, says so in the log and ends every device and invitation, so everyone signs in again. A damaged file is kept beside it as `members.db.damaged-…`. This brings back who is in the household, not the games of additional members: those are in their own folders inside `.household`. If such a folder is lost, the server still starts and the member's library is unavailable. To put it back, stop the server, make a folder inside `.household` with the same name as theirs in `VESTIGO_BACKUP_DIR/household`, unpack their newest backup into it as `library.db`, and start again. The log says when a library is unavailable.

A personal export or database backup covers one library. For full-server recovery, stop the server and copy the complete data directory including SQLite side files and the adjacent household directory. Protect the copy as sensitive. Test a restore in a separate location before relying on it. Review access and revoke stale grants after restoring a whole server snapshot. Never start a pre-household build against an active household directory. To roll back, use an isolated copy of the pre-setup database and retain the newer data separately.

The home server must be reachable. A lost internet connection alone does not stop local play logging. Provider imports need connectivity to the provider. Household screens avoid replaying personal data from the browser's offline cache.

### When one library is unavailable

If one person sees **Library unavailable**, ask them to wait while you check the server. Stop the container, check the data mapping and folder permissions, and restore that member’s original folder if it is missing. Keep a copy of the current data before restoring anything. Do not create a replacement profile or substitute another person’s database. Restart Vestigo and have the member choose **Try again** and check their own history.
