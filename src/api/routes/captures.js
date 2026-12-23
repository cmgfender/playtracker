import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { createHash } from 'node:crypto';
import { env } from '../../env.js';
import { HttpError } from '../../util.js';
import { captureCatalog, captureMatcher } from '../../services/capture-match.js';

const types = new Map(Object.entries({
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
  '.mp4':'video/mp4','.mov':'video/quicktime','.m4v':'video/mp4','.webm':'video/webm',
}));
const key = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const version = (id,choice) => key([id,choice ?? null]);
const missing = () => new HttpError(404,'Capture unavailable. Refresh the folder and try again.');
const unavailable = () => new HttpError(409,'Can’t read the captures folder. Check the server mount and read permission.');
const maxFiles = 10000;
function sameSystems(snapshot, current) {
  if (!Array.isArray(snapshot) || !snapshot.every(s=>typeof s==='string')) return false;
  const names=new Set(snapshot);
  return names.size===current.length && current.every(s=>names.has(s));
}

async function scan(root) {
  const files = new Map();
  let skipped = 0, visited = 0, partial = false;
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
        const type=types.get(path.extname(entry.name).toLowerCase());
        if (!type || !entry.isFile()) continue;
        const stat=await fs.promises.lstat(filename);
        if (!stat.isFile() || !stat.size || stat.nlink!==1) continue;
        const relative=path.relative(root,filename);
        // A copy tool can replace a capture while preserving size and mtime.
        // Keep its identity tied to the original file without reading media.
        const id=key([root,relative,stat.size,stat.mtimeMs,stat.ino,stat.birthtimeMs]);
        files.set(id,{id,name:entry.name,filename,relative,type,size:stat.size,mtime:stat.mtimeMs,birth:stat.birthtimeMs,dev:stat.dev,ino:stat.ino});
      } catch { skipped++; }
    }
  }
  try {
    if (!path.isAbsolute(root) || root===path.parse(root).root || (await fs.promises.realpath(root))!==root) throw unavailable();
    await visit(root,0);
  } catch { throw unavailable(); }
  return {files,partial,skipped};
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

function unchanged(file,stat) {
  return stat.isFile() && stat.nlink===1 && stat.ino===file.ino && stat.dev===file.dev &&
    stat.size===file.size && stat.mtimeMs===file.mtime && stat.birthtimeMs===file.birth;
}

async function media(c,root,file) {
  let handle;
  try {
    if (await fs.promises.realpath(file.filename)!==file.filename || !file.filename.startsWith(root+path.sep)) throw missing();
    handle=await fs.promises.open(file.filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const stat=await handle.stat();
    if (!unchanged(file,stat) || await fs.promises.realpath(file.filename)!==file.filename) throw missing();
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
  const configured=env('CAPTURES_DIR','').trim();
  const root=configured ? path.normalize(configured).replace(/[/\\]+$/,'') : '';
  let index=null, pending=null, scanned=0;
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
    if (!['cookie','open'].includes(c.auth?.via) || c.req.headers['sec-fetch-site']==='cross-site') {
      throw new HttpError(403,'Open Captures from your Vestigo library.');
    }
  }
  function links() { return app.settings.get('capture_links_v1') || {}; }
  // Native iPhone uses this compact projection even when the server has no
  // captures folder. No album, asset ID, timestamp or name is sent to it.
  router.get('/api/v1/captures/library',c=>{
    allowed(c);
    return captureCatalog(app.db,{identitiesOnly:c.query.scope==='games',manualLabels:true});
  },{summary:'Visible games and play windows for private capture suggestions'});
  router.get('/api/v1/captures',async c=>{
    allowed(c);
    if (!configured) return {configured:false};
    if (!root || !path.isAbsolute(configured)) throw unavailable();
    // Reopen the actual folder on each list request, including nested
    // albums. Only range reads and corrections reuse the short-lived index.
    const {files,partial,skipped}=await current(true);
    const catalog=captureCatalog(app.db), match=captureMatcher(catalog);
    const valid=new Map(catalog.games.map(g=>[g.id,g])), saved=links();
    const items=[];
    for (const f of files.values()) {
      const prediction=match(f.relative,f.mtime);
      const choice=saved[f.id], game=choice && valid.get(choice.game);
      // Existing links predate the platform snapshot. Keep their original identity checks.
      const matches=game && game.created===choice.created && game.title===choice.title &&
        (choice.systems===undefined || sameSystems(choice.systems,game.systems));
      const assigned=choice ? matches ? game.id : null : prediction.automatic;
      items.push({id:f.id,version:version(f.id,choice),name:f.name,video:f.type.startsWith('video/'),assigned,manual:!!choice,dismissed:choice?.game===null,...prediction});
    }
    items.sort((a,b)=>b.time-a.time || a.name.localeCompare(b.name));
    return {configured:true,items,partial,historyPartial:catalog.partial,skipped,
      games:catalog.games.map(({id,title,created,systems,aliases})=>({id,title,created,systems,aliases}))};
  },{summary:'Match files in the configured server folder to games'});
  router.get('/api/v1/captures/media/:id',async c=>{
    allowed(c);
    const file=(await current()).files.get(c.params.id);
    if (!file) throw missing();
    await media(c,root,file);
  },{summary:'View a capture from the current folder'});
  router.post('/api/v1/captures/assign',async c=>{
    allowed(c);
    const {ids,game,reset,versions}=c.body||{};
    if (!Array.isArray(ids) || !ids.length || ids.length>500 || ids.some(id=>typeof id!=='string' || !/^[0-9a-f]{64}$/.test(id))) throw new HttpError(400,'Select 1 to 500 captures.');
    const {files}=await current();
    if (ids.some(id=>!files.has(id))) throw missing();
    // The folder may be unmounted, or a file replaced, while the picker is open.
    // Validate the whole batch before changing a single assignment.
    try {
      const unique=[...new Set(ids)];
      for (let i=0;i<unique.length;i+=16) {
        await Promise.all(unique.slice(i,i+16).map(async id=>{
          const file=files.get(id);
          if (await fs.promises.realpath(file.filename)!==file.filename ||
              !unchanged(file,await fs.promises.lstat(file.filename))) throw missing();
        }));
      }
    } catch { throw missing(); }
    let selected=null;
    if (reset!==true && game!==null) {
      if (!Number.isSafeInteger(game?.id)) throw new HttpError(400,'Choose a game.');
      const [fresh]=captureCatalog(app.db,{identitiesOnly:true,gameID:game.id}).games;
      if (!fresh || fresh.title!==game.title || fresh.created!==game.created || !sameSystems(game.systems,fresh.systems)) {
        throw new HttpError(409,'This game or its platform changed. Your matches are unchanged. Refresh the folder and choose the game again.');
      }
      selected={game:fresh.id,title:fresh.title,created:fresh.created,systems:fresh.systems};
    }
    // Check every prior choice after all asynchronous file checks. Keep the
    // comparison and write synchronous so concurrent tabs cannot lose edits.
    const saved={...links()};
    if (!Array.isArray(versions) || versions.length!==ids.length ||
        ids.some((id,i)=>versions[i]!==version(id,saved[id]))) {
      throw new HttpError(409,'A match changed. Refresh the folder before trying again.');
    }
    for (const id of ids) {
      if (reset===true) delete saved[id];
      else saved[id]=selected || {game:null};
    }
    app.settings.set({capture_links_v1:saved});
    return {ok:true,versions:ids.map(id=>version(id,saved[id]))};
  },{summary:'Correct a game assignment without editing the media file or sessions'});
}
