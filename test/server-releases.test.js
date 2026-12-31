import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installedNotes, serverReleases } from '../src/services/server-releases.js';
import { startApp } from './suite/helpers/ui-e2e-harness.js';

const xml = '<Changes>### 1.0.14 (2026-12-21)&#xD;\n- Hours &amp; dates&#xD;\n### 1.0.1 (2025-02-21)&#13;- Older fix</Changes>';
const path = '/system/releases/check';
const post = { method: 'POST', body: {} };
const reply = (tag_name, extra = {}) => Response.json({ tag_name, body: '## News\n- Fixed.', ...extra });

test('bundled notes are tied to the exact version, regardless of changelog order', () => {
  assert.equal(installedNotes(xml,'1.0.14'), '- Hours & dates');
  assert.equal(installedNotes(xml,'1.0.1'), '- Older fix');
  assert.equal(installedNotes(xml,'1.0.2'), '');
  assert.equal(installedNotes('', '1.0.14'), '');
  const version = JSON.parse(readFileSync(new URL('../package.json',import.meta.url))).version;
  const bundled = readFileSync(new URL('../unraid/vestigo.xml',import.meta.url),'utf8');
  assert.doesNotMatch(bundled, /&(?!(?:amp|apos|gt|lt|quot|#\d+|#x[\da-fA-F]+);)/, 'Escape ampersands in the Unraid template, including old release notes');
  assert.ok(installedNotes(bundled,version), 'Add installed release notes to the Unraid template when changing version');
});

for (const [tag, expected] of [['v1.0.9','ahead'],['v1.0.14','current'],['1.0.100','newer'],['v1.1.0','newer'],['v2.0.0','newer']]) {
  test('compare release components numerically for ' + tag, async t => {
    t.mock.method(globalThis,'fetch',async()=>reply(tag));
    const service = serverReleases('1.0.14',xml);
    const { latest } = await service.check();
    assert.equal(latest.status,expected);
    assert.equal(latest.version,tag.replace(/^v/,''));
    assert.equal(latest.notes,'## News\n- Fixed.');
  });
}

for (const [name, answer] of [
  ['prerelease',()=>reply('v2.0.0',{prerelease:true})],
  ['draft',()=>reply('v2.0.0',{draft:true})],
  ['suffix',()=>reply('v2.0.0-beta')],
  ['unrelated tag',()=>reply('other')],
  ['bad JSON',()=>new Response('<html>proxy</html>')],
  ['oversized stream',()=>new Response('x'.repeat(262145))],
  ['rate limit',()=>new Response('retry later',{status:429})],
  ['offline',()=>{ throw new TypeError('unreachable'); }],
]) test(name + ' keeps installed notes and never reports an update', async t => {
  t.mock.method(globalThis,'fetch',async()=>answer());
  const result=await serverReleases('1.0.14',xml).check();
  assert.deepEqual(result,{ installed:'- Hours & dates', latest:null, unavailable:true,
    repository:'https://github.com/cmgfender/playtracker/' });
});

test('concurrent checks share a request and a failed refresh preserves the last successful notes', async t=>{
  let now=1_800_000_000_000;
  let fail=false;
  const request=t.mock.method(globalThis,'fetch',async()=>fail ? new Response(null,{status:503}) : reply('v1.0.15'));
  const service=serverReleases('1.0.14',xml,()=>now);
  assert.equal(service.snapshot().latest,null);
  assert.equal(request.mock.callCount(),0);
  const results=await Promise.all(Array.from({length:10},()=>service.check()));
  const first=results[0];
  assert.ok(results.every(x=>x.latest.version==='1.0.15'));
  now+=299999;
  assert.deepEqual(await service.check(), first);
  assert.equal(request.mock.callCount(),1);
  fail=true;
  now+=1;
  assert.deepEqual(await service.check(),{...first,unavailable:true});
  await service.check();
  assert.equal(request.mock.callCount(),2);
  fail=false;
  now+=30000;
  const recovered=await service.check();
  assert.equal(recovered.unavailable,false);
  assert.equal(recovered.latest.checked_at,now);
  assert.equal(request.mock.callCount(),3);
});

for (const runtime of ['server','ios']) test('System release controls are server-only and opt-in · '+runtime,async t=>{
  const s=await startApp({runtime});
  t.after(()=>s.close());
  const real=globalThis.fetch;
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if (String(url).startsWith(s.origin+'/')) return real(url,opts);
    requests.push({url,opts});
    return reply('v1.0.15');
  });
  const sys=await s.ok('/system');
  assert.equal(requests.length,0);
  if(runtime==='ios') {
    assert.equal(sys.releases,undefined);
    assert.equal((await s.api(path,post)).status,404);
    assert.equal(requests.length,0);
    return;
  }
  assert.ok(sys.releases.installed);
  assert.equal(sys.releases.latest,null);
  const result=await s.ok(path,{method:'POST',body:{url:'other',name:'Private library'}});
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,'https://api.github.com/repos/cmgfender/playtracker/releases/latest');
  assert.equal(requests[0].opts.redirect,'error');
  assert.deepEqual(requests[0].opts.headers,{ Accept:'application/vnd.github+json','User-Agent':'Vestigo' });
  assert.equal(requests[0].opts.body,undefined);
  assert.ok(requests[0].opts.signal);
  assert.deepEqual((await s.ok('/system')).releases,result);
  assert.equal(requests.length,1);
});

test('a signed-out visitor cannot start a server release check',async t=>{
  const s=await startApp({password:'disposable-password'});
  t.after(()=>s.close());
  const real=globalThis.fetch;
  let calls=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if (String(url).startsWith(s.origin+'/')) return real(url,opts);
    calls++;
    return reply('v1.0.15');
  });
  assert.equal((await s.api(path,post)).status,401);
  assert.equal(calls,0);
});
