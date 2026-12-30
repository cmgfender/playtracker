import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { createHash } from 'node:crypto';
import { env } from '../../env.js';
import { HttpError, JsonText } from '../../util.js';
import { captureCatalog, captureCatalogText, slimCatalogText, captureMatcher, captureCopies, besideCaptures } from '../../services/capture-match.js';
import { pngThumbnail } from '../../services/png-thumb.js';
import { libraryMemo } from '../../services/stats.js';

const types = new Map(Object.entries({
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.avif':'image/avif','.gif':'image/gif','.bmp':'image/bmp',
  '.mp4':'video/mp4','.mov':'video/quicktime','.m4v':'video/mp4','.webm':'video/webm',
}));
const key = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const version = (id,choice) => key([id,choice ?? null]);
const missing = () => new HttpError(404,'Capture unavailable. Refresh the folder and try again.');
const unavailable = () => new HttpError(409,'Can’t read the captures folder. Check the server mount and read permission.');
const maxFiles = 10000;
// Pictures and clips a browser can't show (OBS records .mkv, an Xbox saves HDR screenshots as .jxr):
// they are counted, so the page can say what it left out and why.
const unshown = new Set(['.mkv','.avi','.wmv','.flv','.ts','.m2ts','.mpg','.mpeg','.jxr','.heic','.heif','.tif','.tiff','.jxl','.tga','.exr','.hdr']);
/**
 * The game a saved choice means today. A new title, or one more platform added to the game, keeps
 * it; a game whose platforms were all replaced is another release and asks again. A game that is
 * gone (merged into another, or a library rebuilt from its accounts) is found by the copies it held.
 */
function chosenGame(choice,valid,holders) {
  const game=valid.get(choice.game);
  if (game && game.created===choice.created) {
    return !choice.systems?.length || choice.systems.some(s=>game.systems.includes(s)) ? game : null;
  }
  const heirs=new Set((choice.copies || []).flatMap(copy=>holders.get(copy) || []));
  return heirs.size===1 ? [...heirs][0] : null;
}
function sameSystems(snapshot, current) {
  if (!Array.isArray(snapshot) || !snapshot.every(s=>typeof s==='string')) return false;
  const names=new Set(snapshot);
  return names.size===current.length && current.every(s=>names.has(s));
}

// Unraid's user shares hand out new inode numbers after a restart, and its
// mover gives a file another inode and creation time while its name, size and
// modified time stay. Those last three identify a capture, so a match survives
// both. Seconds, because copy tools and network shares drop the fraction.
const seconds = stat => Math.floor(stat.mtimeMs/1000);
const stampOf = file => file.dev+':'+file.ino+':'+file.birth;

// The first and last 64 KB tell a moved file from a different one that has the
// same name, size and time. Only files with a saved choice are ever read here.
const sample = 65536;
async function contentKey(file) {
  const handle=await fs.promises.open(file.filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const hash=createHash('sha256').update(String(file.size));
    for (const at of file.size>sample ? [0,Math.max(sample,file.size-sample)] : [0]) {
      const {bytesRead,buffer}=await handle.read(Buffer.alloc(sample),0,sample,at);
      hash.update(buffer.subarray(0,bytesRead));
    }
    return hash.digest('hex');
  } finally { await handle.close(); }
}
/** The catalog without what a phone does not read: no empty fields, and no window where the exact times are known. */
function slim(catalog) {
  return {...catalog,sessions:catalog.sessions.map(s=>{
    const out={game:s.game,kind:s.kind,source:s.source,minutes:s.minutes,day:s.day};
    if (s.confidence!=null) out.confidence=s.confidence;
    const exact=s.start!=null && s.end!=null;
    for (const k of exact ? ['start','end'] : ['start','end','from','to']) if (s[k]!=null) out[k]=s[k];
    return out;
  })};
}
async function inBatches(list,work) {
  for (let i=0;i<list.length;i+=16) await Promise.all(list.slice(i,i+16).map(work));
}

async function scan(configured) {
  let root;
  const files = new Map();
  let skipped = 0, visited = 0, partial = false;
  const left = new Map(); // extension -> files of a kind no browser shows
  // No request can supply a filesystem path. Only scan the administrator's
  // dedicated mount, never symlinks, thumbnails, dot files or device nodes.
  async function visit(dir, depth) {
    if (depth>10) { partial=true; return; }
    const listing=await fs.promises.opendir(dir);
    for await (const entry of listing) {
      if (++visited>30000 || files.size>=maxFiles) { partial=true; break; }
      if (entry.name.startsWith('.') || entry.name.toLowerCase()==='thumbnails' || entry.isSymbolicLink()) continue;
      const filename=path.join(dir,entry.name);
      try {
        if (entry.isDirectory()) { await visit(filename,depth+1); continue; }
        const ext=path.extname(entry.name).toLowerCase(), type=types.get(ext);
        if (!type && unshown.has(ext) && entry.isFile()) left.set(ext,(left.get(ext) || 0)+1);
        if (!type || !entry.isFile()) continue;
        const stat=await fs.promises.lstat(filename);
        if (!stat.isFile() || !stat.size) continue;
        // (a file with a second name somewhere may be one from outside the folder: left out, and said so)
        if (stat.nlink!==1) { skipped++; continue; }
        const relative=path.relative(root,filename);
        const id=key([relative.split(path.sep).join('/'),stat.size,seconds(stat)]);
        files.set(id,{id,name:entry.name,filename,relative,type,size:stat.size,mtime:stat.mtimeMs,birth:stat.birthtimeMs,dev:stat.dev,ino:stat.ino});
      } catch { skipped++; }
    }
  }
  try {
    if (!path.isAbsolute(configured)) throw unavailable();
    // The administrator may name the folder through a link. Links inside it are still skipped.
    root=await fs.promises.realpath(configured);
    if (root===path.parse(root).root) throw unavailable();
    await visit(root,0);
  } catch { throw unavailable(); }
  return {root,files,partial,skipped,unsupported:[...left].map(([ext,count])=>({ext,count})).sort((a,b)=>b.count-a.count || a.ext.localeCompare(b.ext))};
}

export function byteRange(value,size) {
  if (!value) return {start:0,end:size-1};
  const m=/^bytes=(\d*)-(\d*)$/.exec(value);
  if (!m || (!m[1] && !m[2])) return null;
  const start=m[1] ? Number(m[1]) : Math.max(0,size-Number(m[2]));
  const end=m[1] && m[2] ? Math.min(size-1,Number(m[2])) : size-1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>end || start>=size) return null;
  return {start,end};
}

// Enough to show a file: an inode number may change while it is listed.
const sameFile = (file,stat) => stat.isFile() && stat.nlink===1 && stat.size===file.size && seconds(stat)===seconds({mtimeMs:file.mtime});
// To save a choice, it has to be the very file that was listed.
const unchanged = (file,stat) => sameFile(file,stat) && stampOf(file)===stampOf({dev:stat.dev,ino:stat.ino,birth:stat.birthtimeMs});

async function media(c,root,file) {
  let handle;
  try {
    if (await fs.promises.realpath(file.filename)!==file.filename || !file.filename.startsWith(root+path.sep)) throw missing();
    handle=await fs.promises.open(file.filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const stat=await handle.stat();
    if (!sameFile(file,stat) || await fs.promises.realpath(file.filename)!==file.filename) throw missing();
    const range=byteRange(c.req.headers.range,file.size);
    if (!range) {
      c.stream(416,file.type,{'Content-Range':'bytes */'+file.size});
      c.res.end();
      return;
    }
    const {start,end}=range;
    const headers={'Accept-Ranges':'bytes','Content-Length':end-start+1,
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'none'; sandbox"};
    if (c.req.headers.range) headers['Content-Range']='bytes '+start+'-'+end+'/'+file.size;
    const stream=handle.createReadStream({start,end,autoClose:true});
    c.stream(c.req.headers.range ? 206 : 200,file.type,headers);
    pipeline(stream,c.res,()=>{});
    handle=null; // the stream owns the open descriptor
  } catch { throw missing(); }
  finally { if (handle) await handle.close().catch(()=>{}); }
}

export function registerCaptures(router,app) {
  if (app.runtime!=='server') return;
  const configured=app.memberLibrary ? '' : env('CAPTURES_DIR','').trim();
  const root=configured ? path.normalize(configured).replace(/[/\\]+$/,'') : '';
  let index=null, pending=null, scanned=0;
  const checked=new Map(); // file id -> { stamp, content }: read once for each move or restart
  async function current(refresh=false) {
    if (!root) throw missing();
    if (pending) return pending;
    if (!refresh && index && Date.now()-scanned<300000) return index;
    // A failed rescan must retire the previous mount and its filenames.
    index=null;
    pending=scan(root).then(result=>{index=result;scanned=Date.now();return index;}).finally(()=>{pending=null;});
    return pending;
  }
  function allowed(c) {
    // (Home Assistant shows them in its media browser, with a key of its own)
    if ((!['cookie','open'].includes(c.auth?.via) && c.auth?.scope!=='home') || c.req.headers['sec-fetch-site']==='cross-site') {
      throw new HttpError(403,'Open Captures from your Vestigo library.');
    }
  }
  function links() { return app.settings.get('capture_links_v1') || {}; }
  /** Read the files whose saved choice was made before they moved, or before a restart. */
  async function recognize(files,saved) {
    await inBatches(files.filter(f=>saved[f.id]?.content && saved[f.id].stamp!==stampOf(f) && checked.get(f.id)?.stamp!==stampOf(f)),async f=>{
      try { checked.set(f.id,{stamp:stampOf(f),content:await contentKey(f)}); } catch { /* unread: the choice stands */ }
    });
  }
  /**
   * A capture moved or renamed inside the folder is a new file to the list. A choice made by hand
   * follows it: the choice whose file is gone and was this size goes to the one file here that
   * has its content (the first and last 64 KB), when there is exactly one of each.
   */
  const compared=new Map(); // file id -> content, for files read while looking for a moved one
  async function follow(files) {
    const saved=links();
    const gone=new Map(); // size -> [the ids of choices whose file is no longer here]
    for (const [id,choice] of Object.entries(saved)) {
      if (files.has(id) || !choice?.content || !Number.isSafeInteger(choice.size)) continue;
      gone.set(choice.size,[...gone.get(choice.size) || [],id]);
    }
    if (!gone.size) return;
    const fresh=[...files.values()].filter(f=>!saved[f.id] && gone.has(f.size)).slice(0,500);
    if (compared.size>5000) compared.clear();
    await inBatches(fresh.filter(f=>!compared.has(f.id)),async f=>{
      try { compared.set(f.id,await contentKey(f)); } catch { /* unread: asked again next time */ }
    });
    const next={...links()}; let moved=0;
    for (const [size,ids] of gone) {
      for (const id of ids) {
        if (!next[id] || next[id].content!==saved[id].content) continue;
        const same=fresh.filter(f=>f.size===size && compared.get(f.id)===saved[id].content && !next[f.id]);
        const rivals=ids.filter(other=>saved[other].content===saved[id].content);
        if (same.length!==1 || rivals.length!==1) continue;
        next[same[0].id]={...next[id],stamp:stampOf(same[0])};
        delete next[id];
        moved++;
      }
    }
    if (moved) { app.settings.set({capture_links_v1:next}); shelf=null; }
  }
  /** The saved choice for a file, unless another picture has taken its place. */
  function choiceFor(file,saved) {
    const choice=saved[file.id];
    if (!choice?.content || choice.stamp===stampOf(file)) return choice;
    const seen=checked.get(file.id);
    return seen?.stamp===stampOf(file) && seen.content!==choice.content ? undefined : choice;
  }
  // Native iPhone uses this compact projection even when the server has no
  // captures folder. No album, asset ID, timestamp or name is sent to it.
  // The app asks again at every visit, and a large library is megabytes: `since` names the reply it
  // already holds, and when nothing in it has changed the answer is only that.
  router.get('/api/v1/captures/library',c=>{
    allowed(c);
    const identitiesOnly=c.query.scope==='games';
    if (identitiesOnly || c.query.since==null) return captureCatalogText(app.db,{identitiesOnly,manualLabels:true});
    let fresh=null;
    // (as text, written once: the revision is of the same text that is sent)
    const read=()=>fresh ??= slimCatalogText(app.db,{manualLabels:true}) ?? JSON.stringify(slim(captureCatalog(app.db,{manualLabels:true})));
    const revision=libraryMemo(app.db,'captures-library',()=>createHash('sha256').update(read()).digest('base64url').slice(0,22));
    return c.query.since===revision ? {unchanged:true,revision} : new JsonText(`${read().slice(0,-1)},"revision":"${revision}"}`);
  },{summary:'Visible games and play windows for private capture suggestions',query:{scope:'games: only which games there are',since:'the revision of an earlier reply; answers { unchanged: true } when it still holds'}});
  // Whether there is a folder at all, without reading it: a phone with an album of its own needs no more.
  router.get('/api/v1/captures/folder',c=>{
    allowed(c);
    return {configured:!!configured};
  },{summary:'Whether a captures folder is set up'});
  /** Every file of the folder with the game it is matched to, newest first. */
  async function listing(refresh) {
    const {files,partial,skipped,unsupported}=await current(refresh);
    await follow(files);
    await recognize([...files.values()],links());
    const saved=links(), catalog=captureCatalog(app.db,{copies:true,spans:true}), match=captureMatcher(catalog);
    const valid=new Map(catalog.games.map(g=>[g.id,g]));
    const holders=new Map(); // copy -> the games that hold it
    for (const g of catalog.games) for (const copy of g.copies) holders.set(copy,[...holders.get(copy) || [],g]);
    // A capture named for a game hidden from the library is not asked about: it is that game's, and
    // the game is not offered anywhere. Its tile says so; it can still be given to another game.
    // The same goes for one that was matched to it by hand before it was hidden.
    const away=new Map(app.db.prepare('SELECT id,created_at FROM games WHERE hidden=1').all().map(g=>[g.id,g.created_at]));
    const ofHidden=away.size ? captureMatcher(captureCatalog(app.db,{hidden:true})) : null;
    const items=[];
    for (const f of files.values()) {
      const prediction=match(f.relative,f.mtime);
      const choice=choiceFor(f,saved), game=choice?.game ? chosenGame(choice,valid,holders) : null;
      const assigned=choice ? game?.id ?? null : prediction.automatic;
      const hidden=assigned==null && (choice ? choice.game!=null && away.get(choice.game)===choice.created : ofHidden?.(f.relative,f.mtime).automatic!=null);
      items.push({id:f.id,version:version(f.id,choice),name:f.name,video:f.type.startsWith('video/'),assigned,manual:!!choice,dismissed:choice?.game===null,hidden,...prediction});
    }
    besideCaptures(items);
    for (const f of items) delete f.open;
    items.sort((a,b)=>b.time-a.time || a.name.localeCompare(b.name));
    return {items,partial,skipped,unsupported,catalog};
  }
  // A game page asks for its own few captures: the folder as it was last read (at most five minutes
  // ago) and the matches worked out for it, kept for half a minute or until one is changed.
  let shelf=null;
  /** What each game's page needs of its captures, newest first: far smaller than the whole list. */
  function shelve(items) {
    const games=new Map();
    for (const {id,name,video,time,assigned} of items) {
      if (assigned==null) continue;
      if (!games.has(assigned)) games.set(assigned,[]);
      games.get(assigned).push({id,name,video,time});
    }
    shelf={index,at:Date.now(),games};
    return games;
  }
  async function shelved() {
    if (shelf && shelf.index===index && Date.now()-shelf.at<30000) return shelf.games;
    return shelve((await listing(false)).items);
  }
  router.get('/api/v1/captures',async c=>{
    allowed(c);
    if (!configured) return {configured:false};
    if (!root || !path.isAbsolute(configured)) throw unavailable();
    // Reopen the actual folder on each list request, including nested albums. Only range reads,
    // corrections and the look right after one (`again`) reuse the short-lived index.
    const {items,partial,skipped,unsupported,catalog}=await listing(c.query.again!=='1');
    shelve(items);
    const covers=new Map(app.db.prepare('SELECT id,cover_url FROM games WHERE hidden=0 AND cover_url IS NOT NULL').all().map(g=>[g.id,g.cover_url]));
    return {configured:true,items,partial,historyPartial:catalog.partial,skipped,unsupported,
      games:catalog.games.map(({id,title,created,systems,aliases})=>({id,title,created,systems,aliases,cover:covers.get(id) ?? null}))};
  },{summary:'Match files in the configured server folder to games'});
  router.get('/api/v1/captures/game/:id',async c=>{
    allowed(c);
    if (!configured || !root || !path.isAbsolute(configured)) return {configured:false};
    const id=/^[1-9]\d{0,15}$/.test(c.params.id) ? Number(c.params.id) : NaN;
    // (a hidden game has no captures to show, whatever was matched to it)
    if (!Number.isSafeInteger(id) || !app.db.prepare('SELECT 1 FROM games WHERE id=? AND hidden=0').get(id)) throw new HttpError(404,'Game not found');
    let items;
    // A folder that can't be read leaves the game page without its strip, not with an error.
    try { items=(await shelved()).get(id) || []; } catch { return {configured:true,total:0,items:[]}; }
    return {configured:true,total:items.length,items:items.slice(0,12)};
  },{summary:'The newest captures matched to one game'});
  router.get('/api/v1/homeassistant/captures',async c=>{
    allowed(c);
    if (!configured || !root || !path.isAbsolute(configured)) return {configured:false,games:[],items:[]};
    const games=await shelved().catch(()=>{ throw unavailable(); });
    if (c.query.game_id==null) {
      const title=app.db.prepare('SELECT title FROM games WHERE id=? AND hidden=0');
      return {configured:true,items:[],games:[...games].flatMap(([id,items])=>{
        const g=title.get(id);
        return g ? [{game_id:id,title:g.title,count:items.length,latest:items[0].time,picture:items.find(i=>!i.video)?.id ?? null}] : [];
      }).sort((a,b)=>b.latest-a.latest)};
    }
    const id=Number(c.query.game_id);
    if (!app.db.prepare('SELECT 1 FROM games WHERE id=? AND hidden=0').get(Number.isSafeInteger(id) ? id : 0)) throw new HttpError(404,'Game not found');
    return {configured:true,games:[],items:(games.get(id) || []).slice(0,500).map(i=>({...i,type:index?.files.get(i.id)?.type ?? (i.video ? 'video/mp4' : 'image/png')}))};
  },{summary:'Captures by game, for Home Assistant’s media browser',query:{game_id:'one game’s captures, the newest 500'},returns:'{ configured, games: [{ game_id, title, count, latest, picture }], items: [{ id, name, video, time, type }] }'});
  router.get('/api/v1/captures/media/:id',async c=>{
    allowed(c);
    const folder=await current(), file=folder.files.get(c.params.id);
    if (!file) throw missing();
    await media(c,folder.root,file);
  },{summary:'View a capture from the current folder'});
  // A grid of captures asks for small pictures. A PNG screenshot (the heavy kind: 5 to 20 MB at 4K)
  // is cut down here, one at a time, and the last few megabytes of them are kept; anything else,
  // and any PNG this can't read, goes out as the file itself for the page to cut down.
  const small=new Map(); // file id -> Buffer
  let smallBytes=0, making=Promise.resolve();
  async function thumbnail(folder,file) {
    const kept=small.get(file.id);
    if (kept) {
      // (not of a file that has since gone or changed)
      const stat=await fs.promises.lstat(file.filename).catch(()=>null);
      const here=!!stat && sameFile(file,stat);
      // (others asked meanwhile, and can have let go of it: it is counted once, and only while it is kept)
      if (small.get(file.id)===kept) {
        small.delete(file.id);
        if (here) small.set(file.id,kept); else smallBytes-=kept.length;
      }
      return here ? kept : null;
    }
    const turn=making.catch(()=>{}).then(async()=>{
      if (small.has(file.id)) return small.get(file.id);
      let handle;
      try {
        if (await fs.promises.realpath(file.filename)!==file.filename || !file.filename.startsWith(folder.root+path.sep)) return null;
        handle=await fs.promises.open(file.filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
        if (!sameFile(file,await handle.stat())) return null;
        const made=await pngThumbnail(handle.createReadStream({autoClose:false}));
        if (!made) return null;
        small.set(file.id,made);
        smallBytes+=made.length;
        for (const [id,old] of small) {
          if (smallBytes<=8*1048576 || id===file.id) break;
          small.delete(id); smallBytes-=old.length;
        }
        return made;
      } catch { return null; }
      finally { await handle?.close().catch(()=>{}); }
    });
    making=turn;
    return turn;
  }
  router.get('/api/v1/captures/thumb/:id',async c=>{
    allowed(c);
    const folder=await current(), file=folder.files.get(c.params.id);
    if (!file) throw missing();
    const made=file.type==='image/png' && !c.req.headers.range ? await thumbnail(folder,file) : null;
    if (!made) return media(c,folder.root,file);
    c.stream(200,'image/png',{'Content-Length':made.length,'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'none'; sandbox"});
    c.res.end(made);
  },{summary:'A small picture of a capture, for a grid'});
  router.post('/api/v1/captures/assign',async c=>{
    allowed(c);
    const {ids,game,reset,versions}=c.body||{};
    if (!Array.isArray(ids) || !ids.length || ids.length>500 || ids.some(id=>typeof id!=='string' || !/^[0-9a-f]{64}$/.test(id))) throw new HttpError(400,'Select 1 to 500 captures.');
    const {files}=await current();
    if (ids.some(id=>!files.has(id))) throw missing();
    // The folder may be unmounted, or a file replaced, while the picker is open.
    // Validate the whole batch before changing a single assignment.
    const contents=new Map();
    try {
      await recognize(ids.map(id=>files.get(id)),links());
      await inBatches([...new Set(ids)],async id=>{
        const file=files.get(id);
        if (reset!==true) contents.set(id,await contentKey(file));
        if (await fs.promises.realpath(file.filename)!==file.filename ||
            !unchanged(file,await fs.promises.lstat(file.filename))) throw missing();
      });
    } catch { throw missing(); }
    let selected=null;
    if (reset!==true && game!==null) {
      if (!Number.isSafeInteger(game?.id)) throw new HttpError(400,'Choose a game.');
      const [fresh]=captureCatalog(app.db,{identitiesOnly:true,gameID:game.id}).games;
      if (!fresh || fresh.title!==game.title || fresh.created!==game.created || !sameSystems(game.systems,fresh.systems)) {
        throw new HttpError(409,'This game or its platform changed. Your matches are unchanged. Refresh the folder and choose the game again.');
      }
      selected={game:fresh.id,title:fresh.title,created:fresh.created,systems:fresh.systems,copies:captureCopies(app.db,fresh.id)};
    }
    // Check every prior choice after all asynchronous file checks. Keep the
    // comparison and write synchronous so concurrent tabs cannot lose edits.
    const saved={...links()};
    if (!Array.isArray(versions) || versions.length!==ids.length ||
        ids.some((id,i)=>versions[i]!==version(id,choiceFor(files.get(id),saved)))) {
      throw new HttpError(409,'A match changed. Refresh the folder before trying again.');
    }
    for (const id of ids) {
      if (reset===true) delete saved[id];
      else saved[id]={...(selected || {game:null}),content:contents.get(id),size:files.get(id).size,stamp:stampOf(files.get(id))};
    }
    app.settings.set({capture_links_v1:saved});
    shelf=null;
    return {ok:true,versions:ids.map(id=>version(id,saved[id]))};
  },{summary:'Correct a game assignment without editing the media file or sessions'});
}
