// Micropub (w3.org/TR/micropub), the way to post to a blog of your own: a short note when you finish a
// game. WordPress has it as a plugin; Micro.blog, Indiekit and others have it built in.
//
// The same rules as the other public posts (social.js): nothing from before it was turned on, one post
// per game, three a day at the most. A site can't be asked what it has, so a post left in doubt is
// never sent again.
import { ReportError, address, request } from './common.js';
import { NOTES, finished, onceEach, words } from './social.js';

const tagsOf = (text) => [...new Set(String(text || '').split(',').map((t) => t.trim().replace(/^#/, '').replace(/\s+/g, ' ')).filter(Boolean))];

/** The address as typed: a last slash or a question mark can be part of it, as on WordPress with plain links. */
function endpoint(typed) {
  const s = String(typed || '').trim(); const whole = s && !/^https?:\/\//i.test(s) ? `https://${s}` : s;
  address(whole, 'https://example.com/micropub'); // (says what is wrong with it)
  const u = new URL(whole); u.hash = '';
  return u.href;
}

/** Asks for its settings: the one question every Micropub site answers, and it posts nothing. */
async function hello(config, fetch) {
  const url = new URL(config.url); url.searchParams.set('q', 'config');
  const data = await request(url.href, { name: 'Micropub', method: 'GET', fetch, headers: { Authorization: `Bearer ${config.token}` } });
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ReportError('That address answered, but not as a Micropub address does', { field: 'url' });
}

export const micropub = {
  id: 'micropub',
  label: 'Your blog (Micropub)',
  about: 'A short post on your own blog when you finish a game, on WordPress, Micro.blog or any site with Micropub.',
  site: 'https://micropub.net',
  onPhone: true, fromNow: true,
  unit: 'post',
  fields: [
    { key: 'url', label: 'Micropub address', placeholder: 'https://example.com/wp-json/micropub/1.0/endpoint', help: 'On WordPress, add the Micropub and IndieAuth plugins; the address is then your site followed by /wp-json/micropub/1.0/endpoint.' },
    { key: 'token', label: 'Access token', secret: true, placeholder: '', help: 'It has to be allowed to create posts. On WordPress, make one under Users › Manage Tokens.' },
    { key: 'status', label: 'How it is posted', optional: true, options: [['published', 'Published right away'], ['draft', 'As a draft']], help: 'A draft waits for you to publish it, on sites that can keep one.' },
    { key: 'tags', label: 'Tags', optional: true, placeholder: 'gaming', help: 'Added to each post, with commas between them.' },
  ],
  notes: NOTES,

  check(config) {
    const status = String(config.status || 'published').toLowerCase();
    if (!['published', 'draft'].includes(status)) throw new ReportError('How it is posted is published or draft', { status: 400, field: 'status' });
    const tags = tagsOf(config.tags);
    if (tags.length > 10 || tags.some((t) => t.length > 60)) throw new ReportError('Use up to ten short tags', { status: 400, field: 'tags' });
    return { url: endpoint(config.url), token: String(config.token || '').trim().replace(/^Bearer\s+/i, ''), status, tags: tags.join(', ') };
  },
  where: (config) => `${new URL(config.url).host}${config.status === 'draft' ? ', as drafts' : ''}`,
  rows: finished('micropub'),

  batch: 3,
  async send(rows, { config, fetch, trying }) {
    await hello(config, fetch); // (asked first: a site that is off leaves no post in doubt)
    return onceEach(rows, trying, async (r) => {
      const body = new URLSearchParams({ h: 'entry', content: words(r.game) });
      for (const t of tagsOf(config.tags)) body.append('category[]', t);
      if (config.status === 'draft') body.set('post-status', 'draft');
      await request(config.url, { name: 'Micropub', fetch, raw: true, body, headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/x-www-form-urlencoded' } });
    });
  },
  async test({ config, fetch }) {
    await hello(config, fetch);
    return `Your blog answered. The next game you finish is ${config.status === 'draft' ? 'kept there as a draft' : 'posted'}.`;
  },
};
