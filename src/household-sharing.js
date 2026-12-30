import crypto from 'node:crypto';
import { HttpError } from './util.js';
import { tx } from './db.js';

// Publication is a copy of a title, never a query against another
// library. A co-op offer also carries the explicitly confirmed duration.
export function contributions(home, me, action, b) {
  if (me.role === 'Child') {
    if (action === 'list') return home.all('SELECT id,author,title,recipient FROM offers WHERE recipient=? AND minutes IS NULL',me.id);
    if (action === 'save' || action === 'decline') {
      const offer = home.one('SELECT id FROM offers WHERE id=? AND recipient=? AND minutes IS NULL',String(b.offer),me.id);
      if (!offer) throw new HttpError(403,'Ask an adult to add this title.');
    } else throw new HttpError(403, 'Sharing is off for children.');
  }
  const { db, router } = home.library(me);
  if (action === 'list') return home.all(`SELECT id,author,title,recipient,minutes,played FROM offers
    WHERE recipient IS NULL OR recipient=? OR author=? ORDER BY rowid DESC`, me.id, me.id);
  if (action === 'share') {
    const game = db.prepare('SELECT title FROM games WHERE id=? AND hidden=0').get(Number(b.game));
    if (!game || game.title !== b.title) throw new HttpError(409, 'Check the title before sharing.');
    let key = crypto.randomBytes(18).toString('base64url');
    let minutes = null, recipient = null, played = null;
    // (a title offered to the same people already stands once)
    const same = to => home.one('SELECT id FROM offers WHERE author=? AND title=? AND recipient IS ? AND minutes IS NULL',me.id,game.title,to);
    if (b.recipient) {
      const person = home.member(b.recipient);
      if (person?.role === 'Child' && me.role === 'Owner' && person.state === 'active') {
        const before = same(person.id);
        if (before) return before;
        home.run('INSERT INTO offers VALUES(?,?,?,?,NULL,NULL)',key,me.id,game.title,person.id);
        return { id:key };
      }
      if (!person || person.id === me.id || person.role === 'Child' || person.state !== 'active') throw new HttpError(400, 'Choose another adult.');
      const session = db.prepare(`SELECT s.id,s.created_at,s.minutes,s.started_at FROM sessions s JOIN entries e ON e.id=s.entry_id
        WHERE e.game_id=? AND s.id=? AND s.kind='play' AND s.minutes>0`).get(Number(b.game), Number(b.session));
      if (!session || session.minutes !== b.minutes || ('played' in b && session.started_at !== b.played)) {
        throw new HttpError(409, 'The session changed. Reopen sharing to check the time and duration.');
      }
      minutes = session.minutes;
      recipient = person.id;
      played = session.started_at;
      // Retrying an invitation cannot turn the same play into two sessions.
      key = crypto.createHash('sha256').update(JSON.stringify([me.id,recipient,session.id,session.created_at])).digest('hex');
      if (home.one('SELECT 1 FROM offers WHERE id=?',key) || home.one('SELECT 1 FROM confirmed WHERE offer=?',key)) {
        throw new HttpError(409,'You already invited this member to that session.');
      }
    } else {
      const before = same(null);
      if (before) return before;
    }
    home.run('INSERT INTO offers VALUES(?,?,?,?,?,?)', key, me.id, game.title, recipient, minutes, played);
    return { id:key };
  }
  const item = home.one('SELECT * FROM offers WHERE id=?', String(b.offer));
  if (!item || (item.recipient && item.recipient !== me.id && item.author !== me.id)) throw new HttpError(404, 'This item is no longer shared.');
  if ((action === 'unshare' && item.author === me.id) || (action === 'decline' && item.recipient === me.id)) {
    home.run('DELETE FROM offers WHERE id=?', item.id);
    return { ok:true };
  }
  if (action !== 'save' || item.author === me.id) throw new HttpError(403, 'Choose a shared game.');
  // Use the same checks, game matching and undo records as manual entry.
  const post = (route, body) => router.match('POST', '/api/v1/' + route).route.handler({ body, params:{}, query:{} });
  const game = tx(db, () => {
    if (item.minutes) {
      // Commit the receipt with the play. A crash before the directory
      // removes the invitation can leave it visible, but never counts it twice.
      db.exec('CREATE TABLE IF NOT EXISTS vestigo_coop_receipts(offer TEXT PRIMARY KEY, game INTEGER)');
      const saved = db.prepare('SELECT game AS id FROM vestigo_coop_receipts WHERE offer=?').get(item.id);
      if (saved) return saved;
    }
    const game = post('games', { title:item.title });
    if (item.minutes) {
      post('sessions', { game_id:game.id, minutes:item.minutes, started_at:item.played || undefined });
      db.prepare('INSERT INTO vestigo_coop_receipts VALUES(?,?)').run(item.id, game.id);
    }
    return game;
  });
  if (item.recipient) tx(home.store, () => {
    if (item.minutes) home.run('INSERT OR IGNORE INTO confirmed VALUES(?)', item.id);
    home.run('DELETE FROM offers WHERE id=?', item.id);
  });
  return { id:game.id };
}
