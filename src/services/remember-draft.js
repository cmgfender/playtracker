import { HttpError } from '../util.js';
import { tx } from '../db.js';
import { classics } from './release-catalog.js';
import { systems, draftCards, draftRelease } from './classics.js';
import { knownPart } from '../../public/memory-periods.js';

const invalid=()=>{ throw new HttpError(400,'Check the unfinished game list and try again.'); };
const conflict=()=>{ throw new HttpError(409,'A newer draft exists. Reopen Remember old games before continuing.'); };
const hardware=new Set(systems.map(s=>s.key));
const builtIn=new Map(classics().map(g=>[g.platform+':'+g.title,g]));
const list=(a,n)=>Array.isArray(a) && a.length<=n ? a : invalid();
const text=(x,n)=>typeof x==='string' && x.length<=n ? x : invalid();
const count=(x,n)=>Number.isInteger(x) && x>=0 && x<=n ? x : invalid();
const year=x=>x==null || x==='' ? '' : /^\d{4}$/.test(String(x)) && +x>=1950 && +x<=2200 ? String(x) : invalid();
const system=x=>hardware.has(x) ? x : invalid();
const number=x=>x==null || x==='' ? '' : typeof x==='string' && x.length<=48 && Number.isFinite(Number(x)) ? x : invalid();

// A draft may be incomplete, even invalid for submission. Keep editable
// answers, never HTML, uploaded progress files, credentials or approval.
function normalize(raw, igdb, previous) {
  if (raw===null) return {data:null,releases:{}};
  if (!raw || raw.v!==1) invalid();
  const releases={};
  const ref=id=>{
    if (builtIn.has(id)) return id;
    if (typeof id!=='string' || !/^@[a-z0-9_]+:[1-9]\d{0,15}$/.test(id)) invalid();
    const key=id.slice(1);
    const value=previous[key] || draftRelease(igdb,key);
    if (!value) throw new HttpError(422,'Look up that release again to save your place.');
    releases[key]=value;
    return id;
  };
  const used=new Set();
  const unique=id=>{
    if (used.has(id)) invalid();
    used.add(id);
    return ref(id);
  };
  const answer=p=>{
    if (!p || ![null,'playing','paused','dropped','beaten','completed'].includes(p.status ?? null)) invalid();
    if (p.part && !knownPart(p.part)) invalid();
    const routine=p.routine;
    const rating=String(p.rating || '');
    if (rating && !['2','4','6','8','10'].includes(rating)) invalid();
    return {ref:unique(p.ref),status:p.status || null,part:p.part || '',year:year(p.year),until:year(p.until),
      playYear:year(p.playYear),...(p.finish==null ? {} : {finish:year(p.finish)}),
      hours:number(p.hours),invalid:!!p.invalid,kept:!!p.kept,rating,open:!!p.open,separate:!!p.separate,
      copies:text(p.copies ?? '',4096),
      ...(routine ? {routine:{open:!!routine.open,unit:routine.unit==='months'?'months':'weeks',
        times:number(routine.times),minutes:number(routine.minutes),length:number(routine.length)}} : {})};
  };
  const picks=list(raw.picks,2000).map(answer);
  const maybes=list(raw.maybes,4000).map(unique);
  const removed=raw.removed ? {index:count(raw.removed.index,2000),pick:answer(raw.removed.pick)} : null;
  const ids=list(raw.route?.ids,hardware.size).map(system);
  const positions=Object.fromEntries(ids.map(id=>[id,count(raw.route.positions?.[id] ?? 0,999)]));
  const data={v:1,picks,maybes,...(removed ? {removed} : {}),skipped:list(raw.skipped || [],5000).map(x=>text(x,512)),
    route:{ids,active:ids.includes(raw.route.active)?raw.route.active:ids[0],positions},
    platform:raw.platform==='all'?'all':system(raw.platform),
    touring:!!raw.touring,deciding:!!raw.deciding,expanded:!!raw.expanded,by:!!raw.by,
    decisionOrder:raw.deciding ? [...new Set(list(raw.decisionOrder || [],6000).map(x=>text(x,512)))] : [],
    query:text(raw.query ?? '',90),year:year(raw.year),filter:text(raw.filter ?? '',90),
    fromPicks:!!raw.fromPicks,browseY:count(raw.browseY ?? 0,10000000),focused:!!raw.focused,
    stage:['picks','review','systems'].includes(raw.stage) ? raw.stage : 'browse',
    ...(raw.stage==='systems'?{choosing:list(raw.choosing,hardware.size).map(system),selector:text(raw.selector ?? '',1200)}:{}),
    offset:count(raw.offset ?? 0,2000),limit:count(raw.limit ?? 24,10000),
    scroll:count(raw.scroll ?? 0,10000000),
    ...(raw.anchor ? {anchor:text(raw.anchor,512),inset:count(raw.inset ?? 0,100000)}:{}),
    ...(raw.source ? {source:{id:system(raw.source.id),number:count(raw.source.number,999),title:text(raw.source.title,120)}}:{}),
    pages:list(raw.pages || [],100).map(batch=>list(batch,4000).map(ref)),more:!!raw.more};
  if (JSON.stringify(releases).length>8000000 || JSON.stringify(data).length>3000000)
    throw new HttpError(413,'Save some games before continuing this draft.');
  return {data,releases};
}

export function draftSummary(db) {
  return db.prepare('SELECT revision,saved_at,picks,maybes FROM remember_draft WHERE id=1').get();
}
function read(db) {
  const row=db.prepare('SELECT revision,previous,data,releases FROM remember_draft WHERE id=1').get();
  return {revision:row.revision,previous:row.previous,data:JSON.parse(row.data || 'null'),releases:JSON.parse(row.releases || '{}')};
}
export function readDraft(db) {
  const {revision,data,releases}=read(db);
  const games=Object.keys(releases).length ? draftCards(db,releases) : [];
  // A sync may have added a copy while the player was away. Keep a
  // read-only identification for its draft answers without exposing the
  // library entry (which could be hidden).
  const ids=data ? [...data.picks.map(p=>p.ref),...data.maybes] : [];
  if (data?.removed) ids.push(data.removed.pick.ref);
  const catalog=ids.map(id=>builtIn.get(id)).filter(Boolean);
  return {revision,data,games,catalog};
}
/** The IGDB records an unfinished visit kept, without using it up. */
export const draftReleases=db=>read(db).releases;
function put(db,{data,releases}) {
  db.prepare(`UPDATE remember_draft SET previous=revision,revision=lower(hex(randomblob(16))),
    saved_at=?,picks=?,maybes=?,data=?,releases=? WHERE id=1`).run(data?Date.now():null,
      data?.picks.length || 0,data?.maybes.length || 0,data?JSON.stringify(data):null,data?JSON.stringify(releases):null);
  return draftSummary(db);
}
export function writeDraft(db,igdb,body) {
  return tx(db,()=>{
    const old=read(db);
    if (!body?.revision || (body.revision!==old.revision && body.revision!==old.previous)) conflict();
    const next=normalize(body.data,igdb,old.releases);
    // A response lost after commit can be retried, even from a different tab.
    if (JSON.stringify(next.data)===JSON.stringify(old.data)) return draftSummary(db);
    if (old.revision!==body?.revision) conflict();
    return put(db,next);
  });
}

// Called inside the same transaction as adding the games. Preview and
// any failure roll everything back. A late write cannot revive the picks.
export function consumeDraft(db,igdb,revision,rows) {
  const {revision:current,data,releases}=read(db);
  if (current!==revision || !data || data.picks.length!==rows.length) conflict();
  for (const [i,row] of rows.entries()) {
    const id=row.igdb_id ? '@'+row.platform+':'+row.igdb_id : row.platform+':'+row.title;
    if (data.picks[i].ref!==id) conflict();
  }
  const keep=data.maybes.length || data.route.ids.length || data.skipped.length;
  put(db,normalize(keep ? {...data,picks:[],removed:null,stage:'browse',fromPicks:false,browseY:0,focused:false,
    filter:'',offset:0,deciding:false,scroll:0,anchor:null} : null,igdb,releases));
  return releases;
}
