// Fluxer (fluxer.com, open source), on its own site or on a server of your own: a channel's webhook,
// which takes Discord's message format at another address. Used by notifications and by a finished game's post.
//
//  - ?thread_id= at the end of the link posts in that thread.
//  - How a message is sent is in chatpost.js, and what it looks like in chatcards.js.

/** "https://chat.example.com/api/webhooks/<number>/<token>", with /v1 or not. */
const LINK = /^(https?:\/\/[^/?#\s@]+(?:\/[^?#\s]*)?\/webhooks\/\d{15,20}\/)([\w-]{20,200})\/?(?:\?([^#\s]*))?$/;
const DISCORD = /^https?:\/\/(?:[\w-]+\.)*discord(?:app)?\.com(?:[:/]|$)/i;

/** A webhook link of Fluxer's as { link, thread }, or null. */
export function fluxerLink(raw) {
  const text = String(raw || '').trim();
  const m = DISCORD.test(text) ? null : LINK.exec(text);
  if (!m) return null;
  const thread = new URLSearchParams(m[3] || '').get('thread_id');
  return { link: m[1] + m[2], thread: /^\d{15,20}$/.test(thread || '') ? thread : null };
}

/** Is this address, pasted as "a webhook", one of Fluxer's? Its tokens are 64 letters and digits, which no other service's are. */
export const isFluxer = (raw) => /\/webhooks\/\d{15,20}\/[A-Za-z0-9]{64}\/?(?:\?|$)/.test(String(raw || '').trim()) && !!fluxerLink(raw);

/** Why Fluxer turned a message down, in plain words; null for a reason that is not one of these. */
export function fluxerProblem(status, answer) {
  const said = {
    UNKNOWN_WEBHOOK: 'Fluxer no longer knows that webhook. Make a new one and paste its link',
    UNKNOWN_CHANNEL: 'the thread in that Fluxer link is not in the webhook’s channel',
    THREAD_LOCKED: 'that Fluxer thread is locked',
    THREAD_ARCHIVED: 'that Fluxer thread is archived',
    MAX_ACTIVE_THREADS: 'that Fluxer forum has too many open posts',
    FORUM_TAG_REQUIRED: 'that Fluxer forum wants a tag on every post. Use another channel, or turn that off in the forum’s settings',
    NO_TAGS_AVAILABLE_TO_NON_MODERATORS: 'that Fluxer forum wants a tag on every post. Use another channel, or turn that off in the forum’s settings',
    CONTENT_BLOCKED: 'that Fluxer server blocks a word in the message',
  }[answer?.code];
  return said || (status === 404 ? 'Fluxer was not found at that address. Copy the webhook’s link again' : null);
}
