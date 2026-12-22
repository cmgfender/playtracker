// Populate independent tracker accounts, then give the local copies their service labels.
export async function libraryWithCopies(s, extra=0) {
  const post=body=>({method:'POST',body});
  const link=async (name,platform,rows)=>{
    const a=await s.ok('/accounts',post({platform:'custom',name,sync:false}));
    const games=rows.map(([title,minutes],i)=>({id:'game'+i,title,playtime_minutes:minutes}));
    await s.ok('/accounts/'+a.id+'/report',post({games}));
    s.db.prepare('UPDATE entries SET platform=? WHERE account_id=?').run(platform,a.id);
    s.db.prepare("UPDATE accounts SET platform=?,last_status='ok',last_sync_at=? WHERE id=?")
      .run(platform,Date.now()-120000,a.id);
    return a.id;
  };
  const steam=await link('PC games','steam',[['Hades',6000],['Portal 2',150],['Celeste',30],
    ...Array.from({length:extra},(_,i)=>['Game '+String(i+1).padStart(4,'0'),0])]);
  const xbox=await link('Family Xbox','xbox',[['Hades',90],['Halo',300],['Celeste',0],['Forza Horizon 5',0]]);
  const psn=await link('PlayStation','psn',[['Hades',6000],['Uncharted',120]]);
  const id=title=>s.db.prepare('SELECT id FROM games WHERE title=?').get(title).id;
  const patch=body=>({method:'PATCH',body});
  await s.ok('/games/'+id('Uncharted'),patch({hidden:true}));
  const skipped=s.db.prepare('SELECT id FROM entries WHERE account_id=? AND game_id=?').get(psn,id('Hades')).id;
  await s.ok('/entries/'+skipped,patch({excluded:true}));
  return {steam,xbox,psn,hades:id('Hades'),skipped};
}
