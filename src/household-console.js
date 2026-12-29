// A console power report identifies a source, never the person who played.
// Only the member who connected it sees unassigned intervals. The recipient
// selects the game privately. No game data crosses into the directory.
import { createHash } from 'node:crypto';
import { tx } from './db.js';
import { HttpError } from './util.js';
import { countedBy } from './services/timer.js';

const minute = 60000;
const key = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const stale = () => { throw new HttpError(409, 'This has changed. Refresh Devices and try again.'); };

export function prepareConsoles(store) {
  store.exec(`
    CREATE TABLE IF NOT EXISTS consoles (
      id TEXT PRIMARY KEY, reporter TEXT NOT NULL, name TEXT NOT NULL,
      player TEXT, proposed TEXT, version INTEGER DEFAULT 0, since INTEGER,
      last INTEGER, started INTEGER, playing TEXT
    );
    CREATE TABLE IF NOT EXISTS console_plays (
      id TEXT PRIMARY KEY, source TEXT NOT NULL, player TEXT, start INTEGER, end INTEGER, version INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS pending_console ON console_plays(source,player);
  `);
}

export function consoleReport(home, member, body) {
  const {device,name,state,at} = body;
  if (typeof device !== 'string' || !device.trim() || device.length > 255) throw new HttpError(400,'device is required');
  if (!['on','off'].includes(state)) throw new HttpError(400,'state must be on or off');
  const now = Date.now();
  const stamp = at == null ? now : typeof at === 'number' ? at : typeof at === 'string' ? Date.parse(at) : NaN;
  if (!Number.isSafeInteger(stamp) || stamp < now-10*86400000 || stamp > now+5*minute) throw new HttpError(400,'Check the console time.');
  const time = Math.min(stamp,now);
  const id = key(member,device);
  const label = typeof name==='string' && name.trim() ? name.trim().replace(/[\p{Cc}\p{Cf}]/gu,'').slice(0,80) : 'Console';
  const reply = {ok:true,play:null};
  return tx(home.store, () => {
    const source = home.one('SELECT * FROM consoles WHERE id=?',id);
    if (!source) {
      if (state==='off') return reply;
      if (home.one('SELECT COUNT(*) n FROM consoles WHERE reporter=?',member).n >= 100) throw new HttpError(409,'Too many console sources.');
      home.run('INSERT INTO consoles(id,reporter,name,last,started) VALUES(?,?,?,?,?)',id,member,label,time,time);
      return reply;
    }
    // Ignore retransmissions, including both halves of a completed interval.
    if (time <= source.last) return reply;
    if (state==='on') {
      if (source.started && time-source.started <= 720*minute) return reply;
      const player = time >= source.since && home.member(source.player)?.state==='active' ? source.player : null;
      home.run('UPDATE consoles SET last=?, started=?, playing=? WHERE id=?',time,time,player,id);
      return reply;
    }
    if (!source.started) return reply;
    const duration = time-source.started;
    home.run('UPDATE consoles SET last=?, started=NULL, playing=NULL WHERE id=?',time,id);
    if (duration < 5*minute || duration > 720*minute) return {...reply,dropped:duration<5*minute?'short':'long'};
    const player = home.member(source.playing)?.state==='active' ? source.playing : null;
    home.run('INSERT OR IGNORE INTO console_plays(id,source,player,start,end) VALUES(?,?,?,?,?)',
      key(id,source.started),id,player,source.started,time);
    return {...reply, pending:true};
  });
}

export function consoleView(home, me) {
  return {
    sources:home.all(`SELECT id,name,reporter,player,proposed,version FROM consoles
      WHERE reporter=? OR proposed=? OR player=? ORDER BY name`,me.id,me.id,me.id),
    plays:home.all(`SELECT p.id,c.name,c.reporter,p.start,p.end,p.player,p.version
      FROM console_plays p JOIN consoles c ON c.id=p.source
      WHERE p.player=? OR (p.player IS NULL AND c.reporter=?) ORDER BY p.start DESC`,me.id,me.id),
  };
}

export function detachConsoles(home, member, archived) {
  home.run(`UPDATE consoles SET player=NULL,proposed=NULL,playing=NULL,version=version+1
    WHERE reporter=? OR player=? OR proposed=? OR playing=?`,member,member,member,member);
  if (archived) {
    home.run('DELETE FROM console_plays WHERE source IN (SELECT id FROM consoles WHERE reporter=?)',member);
    home.run('DELETE FROM console_plays WHERE player=?',member);
  }
}

export function consoleAction(home, me, action, body) {
  const id = String(body.id);
  const recipient = () => {
    const m = home.member(body.player);
    if (!m || m.state!=='active' || (m.role==='Child' && me.role!=='Owner')) throw new HttpError(400,'Choose an active member.');
    return m.id;
  };
  if (['assign','accept','stop','decline'].includes(action)) {
    const source = home.one('SELECT * FROM consoles WHERE id=?',id);
    if (!source || source.version!==body.version) stale();
    if (action==='assign' && source.reporter===me.id && me.role!=='Child') {
      const selected = body.player===null ? null : recipient();
      // Hold new intervals while the other member decides.
      home.run(`UPDATE consoles SET proposed=?,player=?,since=?,version=version+1 WHERE id=?`,
        selected===me.id ? null : selected,selected===me.id ? me.id : null,Date.now(),id);
    } else if (action==='stop' && source.player===me.id) {
      home.run('UPDATE consoles SET player=NULL,playing=NULL,version=version+1 WHERE id=?',id);
    } else if (['accept','decline'].includes(action) && source.proposed===me.id && home.member(source.reporter)?.state==='active') {
      home.run('UPDATE consoles SET proposed=NULL,player=?,since=?,version=version+1 WHERE id=?',action==='accept'?me.id:null,Date.now(),id);
    } else stale();
    return {ok:true};
  }
  const item = home.one(`SELECT p.*,c.reporter FROM console_plays p JOIN consoles c ON c.id=p.source WHERE p.id=?`,id);
  if (!item || item.version!==body.version) stale();
  const choosing = !item.player && item.reporter===me.id;
  if (action==='send' && choosing && me.role!=='Child') {
    home.run('UPDATE console_plays SET player=?,version=version+1 WHERE id=?',recipient(),id);
  } else if (action==='dismiss' && (choosing || item.player===me.id)) {
    home.run('DELETE FROM console_plays WHERE id=?',id);
  } else if (action==='save' && item.player===me.id) {
    const { db,router } = home.library(me);
    tx(db, () => {
      db.exec('CREATE TABLE IF NOT EXISTS vestigo_console_receipts(id TEXT PRIMARY KEY)');
      if (!db.prepare('INSERT OR IGNORE INTO vestigo_console_receipts VALUES(?)').run(id).changes) return;
      const game = db.prepare('SELECT id,title FROM games WHERE id=? AND hidden=0').get(Number(body.game));
      if (!game || game.title!==body.title) throw new HttpError(409,'Choose a game from your library.');
      const overlap = db.prepare(`SELECT 1 FROM sessions s JOIN entries e ON e.id=s.entry_id
        WHERE s.kind='play' AND e.excluded=0 AND s.started_at<? AND s.ended_at>? LIMIT 1`).get(item.end,item.start);
      if (overlap || countedBy(db,game.id).length) throw new HttpError(409,'This time or game is already tracked. Check your activity before adding play.');
      const minutes = Math.round((item.end-item.start)/minute);
      const entry = {game_id:game.id,minutes,started_at:Math.min(item.start,item.end-minutes*minute),ended_at:item.end};
      router.match('POST','/api/v1/sessions').route.handler({body:entry,params:{},query:{}});
    });
    home.run('DELETE FROM console_plays WHERE id=?',id);
  } else stale();
  return {ok:true};
}
