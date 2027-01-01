// Discord: a channel's webhook, used by notifications and by a finished game's post. How a message is sent is in
// chatpost.js, and what it looks like in chatcards.js.

const LINK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d{1,25})\/([\w-]{1,200})\/?(?:\?([^#\s]*))?$/;

/** A webhook link of Discord's as { link, thread }, or null. ?thread_id= at its end posts in that thread. */
export function discordLink(raw) {
  const m = LINK.exec(String(raw || '').trim());
  if (!m) return null;
  const thread = new URLSearchParams(m[3] || '').get('thread_id');
  return { link: `https://discord.com/api/webhooks/${m[1]}/${m[2]}`, thread: /^\d{15,25}$/.test(thread || '') ? thread : null };
}

/** Why Discord turned a message down, in plain words; null for a reason that is not one of these. */
export function discordProblem(status, answer) {
  const tag = 'that Discord forum wants a tag on every post. Use another channel, or turn that off in the forum’s settings';
  const said = {
    10015: 'Discord no longer knows that webhook. Make a new one and paste its link',
    50027: 'Discord no longer knows that webhook. Make a new one and paste its link',
    10003: 'the thread in that Discord link is not in the webhook’s channel',
    50083: 'that Discord thread is archived',
    160005: 'that Discord thread is locked',
    160006: 'that Discord forum has too many open posts',
    40066: tag, 40067: tag,
    200000: 'that Discord server blocks a word in the message', 200001: 'that Discord server blocks a word in the message', 240000: 'that Discord server blocks a link in the message',
  }[answer?.code];
  return said || (status === 404 || status === 401 ? 'Discord no longer knows that webhook. Make a new one and paste its link' : status === 429 ? 'Discord asked to slow down. The next message goes again' : null);
}
