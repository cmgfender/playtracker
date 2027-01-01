// A message in a Discord or Fluxer channel, through the channel's webhook. Fluxer took over Discord's format, so
// one way of sending does for both; only the addresses and the refusals differ (discord.js, fluxer.js).
//
//  - A webhook in a forum only takes a message that starts a post or names one, so it is sent again with a
//    title. Both turn the first one down before anything is posted.

/** Where a message goes. wait: it is answered once it is posted, and with the reason when it is not. */
export const postAddress = ({ link, thread }) => `${link}?wait=true${thread ? `&thread_id=${thread}` : ''}`;

/** The message: nobody is notified by a name in it. */
const message = (content, more = {}) => ({ content, allowed_mentions: { parse: [] }, ...more });

const needsTitle = (answer) => ['WEBHOOK_FORUM_TARGET_REQUIRED', 220001].includes(answer?.code);
/** A forum post's title: 100 characters at most. */
const forumTitle = (text) => ([...text].length > 100 ? `${[...text].slice(0, 99).join('').trimEnd()}…` : text);

/**
 * Says something in a channel: as cards, in a post of its own where the channel is a forum, and as plain text
 * where the cards are not taken. Each is tried only once the one before was turned down, so nothing is
 * posted twice. `post` sends one message and answers { status, answer }; so does this.
 * @param {(body: object) => Promise<{ status: number, answer: any }>} post
 * @param {{ cards?: object[] | null, text: string, title: string, more?: object }} what title: the forum post's
 * @param {(status: number, answer: any) => string | null} problem a refusal in plain words, when it has nothing to do with the cards
 */
export async function sayInChannel(post, { cards, text, title, more = {} }, problem) {
  let where = {};
  const say = async (content, extra) => {
    const r = await post(message(content, { ...more, ...extra, ...where }));
    if (!needsTitle(r.answer) || 'thread_name' in where) return r;
    where = { thread_name: forumTitle(title) };
    return post(message(content, { ...more, ...extra, ...where }));
  };
  if (!cards?.length) return say(text);
  const r = await say('', { embeds: cards });
  return r.status === 400 && !problem(r.status, r.answer) ? say(text) : r;
}
