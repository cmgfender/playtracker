export async function editions(s) {
  const post = body=>({method:'POST',body});
  const create=(title,platform,minutes,status='unset')=>s.ok('/games',post({title,merge:false,played_on:platform,history:{minutes},status}));
  const a=await create('Island Redux','PC',754);
  const b=await create('Island Redux','PC',754);
  const insert=s.db.prepare("INSERT INTO game_meta(game_id,igdb_id,name,matched_by,locked,release_date,fetched_at) VALUES (?,?,?,'manual',1,?,?)");
  for(const [i,g] of [a,b].entries()) insert.run(g.id,410+i,g.title,Date.UTC(1998+i*20,8,4),Date.now());
  const original=await create('Echo Point','GameCube',451,'beaten');
  await s.ok('/games/'+original.id,{method:'PATCH',body:{notes:'Finished with Dad',rating:8,favorite:true}});
  for(let i=1;i<=9;i++) await create('Echo Point '+(i+1),'PC',900+10*i);
  return {older:a.id,newer:b.id,original:original.id};
}
