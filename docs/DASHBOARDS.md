# Vestigo on your dashboard

Ready-made widgets for [Homarr](https://homarr.dev) and [Homepage](https://gethomepage.dev). Both read your Vestigo server and change nothing on it.

First make a token: **Settings → API tokens**, and choose **read only**. Your dashboard has to be able to reach your Vestigo server at the address you give it.

## Homarr

Needs a Homarr version with Custom Widgets (**Management → Custom Widgets**).

1. Copy [`dashboards/homarr.json`](dashboards/homarr.json).
2. In Homarr, open **Management → Custom Widgets**, choose import, and paste it.
3. Open **Actions → Configure sources**. Put in your Vestigo address, such as `http://192.168.1.20:7720`, and your token.
4. Add the widget to a board.

It shows the game in hand and its cover, today, the last 7 days, your streak and your hours all time, then the games played lately. The list can be switched off in the widget's options.

## Homepage

Copy [`dashboards/homepage.yaml`](dashboards/homepage.yaml) into a group of your `services.yaml`, then put in your own address and token. It has two widgets, and you can keep either one:

- **Vestigo:** hours today, this week and all time, and your streak.
- **Played lately:** the last five games you played, with their hours in the last 90 days. Each opens its page in Vestigo.

## Anything else

`GET /api/v1/widget` gives a few plain numbers and `GET /api/v1/glance` gives everything the iPhone widgets show. Both take a read-only token as `Authorization: Bearer vg_…`. The fields are listed in the app at `/api`.
