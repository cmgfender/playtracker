// A library owns one draft. The browser holds no copy of the player's
// answers after it closes. Catalog records are resolved by the engine.
export const draftRef=g=>g.igdb_id ? '@'+g.platform+':'+g.igdb_id : g.platform+':'+g.title;
export const copyEvidence=g=>JSON.stringify([g.year,g.release_on || '',g.also_on || [],(g.possible || []).map(x=>x.id),...(g.same ? [g.same.id] : [])]);
export const draftPath='/librarian/remember-draft';

export function draftPick(p) {
  const {game,status,year,part,until,playYear,finish,kept,hours,invalid,rating,routine,separate,open}=p;
  return {ref:draftRef(game),copies:copyEvidence(game),status,year,part,until,playYear,finish,kept,hours,invalid,rating,
    routine:routine && {...routine},separate,open};
}

// Serialize writes and retain the newest edit if one arrives during a save.
// A failed request never turns into a success indicator or a blind overwrite.
export function draftWriter(api,revision,valid) {
  let sent, latest, task, failure, uncertain;
  const publish=()=>writer.notify?.();
  const writer={
    revision,notify:null,
    get error(){ return failure; },
    get pending(){ return !!task || uncertain!==undefined || (latest!==undefined && sent!==latest); },
    async flush(data) {
      if (!valid()) throw new Error('Library changed.');
      if (data!==undefined) latest=JSON.stringify(data);
      if (failure?.status===409) throw failure;
      if (!task && latest!==undefined && (sent!==latest || uncertain!==undefined)) {
        failure=null;
        task=(async()=>{
          while ((sent!==latest || uncertain!==undefined) && valid()) {
            // If the reply was lost, confirm the original request before
            // sending any later changes against the returned revision.
            const encoded=uncertain ?? latest;
            uncertain=encoded;
            let reply;
            try {
              reply=await api(draftPath,{method:'POST',body:{revision:writer.revision,data:JSON.parse(encoded)}});
            } catch (err) {
              if (err.status>=400 && err.status<500) uncertain=undefined;
              throw err;
            }
            if (!reply?.revision || !valid()) throw new Error('Could not confirm the draft.');
            uncertain=undefined;
            writer.revision=reply.revision;
            sent=encoded;
          }
        })().catch(err=>{failure=err;throw err;}).finally(()=>{task=null;publish();});
        publish();
      }
      await task;
      // A listener can queue an edit as the preceding save settles.
      if (valid() && sent!==latest && !failure) await writer.flush();
      return writer.revision;
    },
  };
  return writer;
}
