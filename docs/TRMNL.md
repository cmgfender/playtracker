# Vestigo on a TRMNL display

[TRMNL](https://trmnl.com) is an e-ink display. Vestigo can send it your hours, your streak and the games you played last, from your server or the iPhone app. The display needs TRMNL's Developer edition.

1. In TRMNL, open **Plugins › Private Plugin** and add one. Name it Vestigo, choose the **Webhook** strategy and save.
2. Copy the **Webhook URL** the page now shows.
3. In Vestigo, open **Settings › Report to other apps › TRMNL**, paste it, press **Save & test** and turn on **Send automatically**.
4. Back in TRMNL, open **Edit Markup**, paste the layout below under **Full**, and save.

```liquid
<div class="layout layout--col gap--large">
  <div class="grid grid--cols-4">
    <div class="item"><div class="content"><span class="value">{{ today_hours }}h</span><span class="label">Today</span></div></div>
    <div class="item"><div class="content"><span class="value">{{ week_hours }}h</span><span class="label">Last 7 days</span></div></div>
    <div class="item"><div class="content"><span class="value">{{ streak_days }}</span><span class="label">Day streak</span></div></div>
    <div class="item"><div class="content"><span class="value">{{ total_hours }}h</span><span class="label">In all</span></div></div>
  </div>
  <table class="table">
    <thead><tr><th><span class="title title--small">Played last</span></th><th><span class="title title--small">Day</span></th><th><span class="title title--small">Hours</span></th></tr></thead>
    <tbody>
      {% for game in recent %}
      <tr><td><span class="label">{{ game.title | escape }}</span></td><td><span class="label">{{ game.day | date: "%b %-d" }}</span></td><td><span class="label">{{ game.hours }}</span></td></tr>
      {% endfor %}
    </tbody>
  </table>
</div>
<div class="title_bar"><span class="title">Vestigo</span></div>
```

## What it gets

| Name | What it is |
|---|---|
| `today_hours`, `week_hours`, `total_hours` | Hours today, in the last 7 days, and in all |
| `usual_week_hours` | Your usual week, or nothing before Vestigo knows one |
| `streak_days` | Days in a row you played |
| `days` | The last 7 days, oldest first: `day`, `hours` |
| `recent` | The last five games: `title`, `day` you last played, `hours` in all |

It goes every ten minutes at the most, and only when something changed. Hidden games are never named.
