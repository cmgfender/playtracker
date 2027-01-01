import { test } from 'node:test';
import { exactPlaytime } from '../public/playtext.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appFile, gameTrackFiles, gogSelection, isPage, ofPage, readText, unzip, zipEntries, zipImporter } from '../public/chosenfile.js';
import { buildZip } from './suite/helpers/import-export-harness.js';

// Use the actual Settings listeners. Control the order of the file read, the
// preview and the final request independently, without timers or a network.
const source = readFileSync(new URL('../public/pages/settings.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('  // Imports preview first'), source.indexOf("  $('#pw-f')?."));
const tick = () => new Promise(resolve => setImmediate(resolve));
const csv = name => 'title,platform,playtime_hours\n' + name + ',Switch,4';
const report = (games = 1) => ({ games, entries_created: games, skipped: 0 });
const preview = (games = 1) => ({ ...report(games), dry_run: true });
function settings(send = async path => path.includes('?') ? preview() : report()) {
  const controls = new Map();
  const document = {body:{},activeElement:null};
  const calls = [];
  let expired = false;
  function $(id) {
    if (!controls.has(id)) controls.set(id, {
      value: '', innerHTML: '', disabled: false,
      focus() { document.activeElement = this; },
      scrollIntoView() { this.scrolled = true; },
      addEventListener(event, fn) { this[event] = fn; },
      fire(event) { if (!this.disabled) return this[event]?.({target:this, currentTarget:this}); },
    });
    return controls.get(id);
  }
  const api = (path, options) => {
    calls.push({path, body:options.body});
    return send(path, options);
  };
  let sheet, destination;
  const bind = new Function('document','$','api','stale','sessionGuard','esc','fmtHours','fmtMin','plural','icon','exactPlaytime','fixSheet','correction','navigate',
    'appFile','gameTrackFiles','gogSelection','isPage','ofPage','readText','unzip','zipEntries','zipImporter',code);
  bind(document, $, api, () => expired, () => () => !expired, String, String, String, (n, noun) => n + ' ' + noun, () => '',
    exactPlaytime, config => { sheet = config; }, (build, cta, fields) => ({build, cta, ...fields}), path => { destination = path; },
    appFile, gameTrackFiles, gogSelection, isPage, ofPage, readText, unzip, zipEntries, zipImporter);
  const edit = text => { $('#imp-text').value = text; $('#imp-text').fire('input'); };
  return {
    $, calls, edit, focused: () => document.activeElement, sheet: () => sheet, destination: () => destination, expire() { expired = true; },
    html: () => $('#imp-r').innerHTML,
    paste(text) { edit(text); return $('#imp-go').fire('click'); },
    file(name, read) {
      // a File of the words or bytes `read` gives
      const arrayBuffer = async () => { const b = Buffer.from(await read()); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
      $('#imp-file').files = [{ name, arrayBuffer }];
      return $('#imp-file').fire('change');
    },
    apply() { return $('#imp-apply').fire('click'); },
  };
}

test('editing a paste invalidates its preview and old confirmation', async () => {
  const ui = settings();
  ui.paste(csv('First'));
  await tick();
  assert.match(ui.html(), /imp-apply/);
  ui.edit(csv('Second'));
  assert.doesNotMatch(ui.html(), /imp-apply/);
  await ui.apply();
  assert.equal(ui.calls.length, 1);
  ui.paste(csv('Second'));
  await tick();
  await ui.apply();
  assert.equal(ui.calls.length, 3);
  assert.equal(ui.calls.at(-1).body, csv('Second'));
});

test('only the most recent import preview may offer a confirmation', async () => {
  for (const fails of [false,true]) {
    let finish;
    const ui = settings((path, {body}) => {
      if (body.includes('First')) return new Promise((resolve,reject) => {
        finish = () => fails ? reject(new Error('Old failure')) : resolve(preview(8));
      });
      return Promise.resolve(path.includes('?') ? preview(2) : report(2));
    });
    ui.paste(csv('First'));
    ui.paste(csv('Second'));
    await tick();
    finish();
    await tick();
    assert.match(ui.html(), /2 new game entries/);
    await ui.apply();
    assert.equal(ui.calls.at(-1).body, csv('Second'));
  }
});

test('a late file read cannot displace another file or cross a session change', async () => {
  for (const expired of [false,true]) {
    let finish;
    const ui = settings();
    const reading = ui.file('Old.csv', () => new Promise(resolve => {finish=resolve;}));
    if (expired) ui.expire();
    else await ui.file('New.csv', async () => csv('New'));
    finish(csv('Old'));
    await reading;
    await tick();
    assert.equal(ui.calls.length, expired ? 0 : 1);
    if (!expired) assert.match(ui.html(), /New\.csv/);
  }
});

test('an unreadable file clears the old action and allows the same file to be chosen again', async () => {
  const ui = settings();
  ui.paste(csv('First'));
  await tick();
  ui.$('#imp-file').value = 'Library.csv';
  await ui.file('Library.csv', async () => {throw new Error('file unavailable');});
  assert.equal(ui.$('#imp-file').value, '');
  assert.doesNotMatch(ui.html(), /imp-apply/);
  assert.match(ui.html(), /couldn.t read|could not read/i);
  await ui.file('Library.csv', async () => csv('New'));
  await tick();
  assert.match(ui.html(), /imp-apply/);
});

test('a missing preview, empty library or all-skipped rows never offers Import', async () => {
  for (const reply of [{}, null, report(), preview(0), {...preview(0),skipped:4}]) {
    const ui = settings(async () => reply);
    ui.paste(csv('Blank'));
    await tick();
    assert.doesNotMatch(ui.html(), /imp-apply/);
    assert.match(ui.html(), /preview|no games/i);
  }
});

test('an unconfirmed write never says Imported or retries the write', async () => {
  for (const reply of [{}, null, preview(), { games: 1 }, report(2), { games: -1 }, new Error('Connection lost')]) {
    const ui = settings(async path => {
      if (path.includes('?')) return preview();
      if (reply instanceof Error) throw reply;
      return reply;
    });
    ui.paste(csv('New'));
    await tick();
    await ui.apply();
    assert.equal(ui.calls.length, 2);
    assert.doesNotMatch(ui.html(), /✓ Imported|imp-apply/);
    assert.match(ui.html(), /check your library/i);
  }
});

test('an import has exactly one writer and restores controls when done', async () => {
  let finish;
  const ui = settings(path => path.includes('?') ? Promise.resolve(preview()) : new Promise(resolve => {finish=resolve;}));
  ui.paste(csv('New'));
  await tick();
  const writing = ui.apply();
  ui.apply();
  assert.equal(ui.calls.length, 2);
  for (const id of ['#imp-text','#imp-file','#imp-go']) assert.equal(ui.$(id).disabled,true);
  finish(report());
  await writing;
  for (const id of ['#imp-text','#imp-file','#imp-go']) assert.equal(ui.$(id).disabled,false);
  assert.match(ui.html(), /✓ Imported/);
  assert.match(ui.html(), /href="\/library"/);
});

test('every supported source previews and confirms through the same endpoint', async () => {
  const yam = 'media_type,media_id,title,progress\ngame,1,Meadow,0:45';
  const ta = JSON.stringify({source:'trueachievements',games:[{title:'Meadow'}]});
  for (const [name, text, path, result] of [
    ['GameTrack.ZIP',buildZip({'GT/games.csv':'uuid,title\nA,Meadow','GT/diary.csv':'uuid,game_uuid'}), '/import/gametrack', {gametrack_games:1,imported_titles:1}],
    ['Collection.JSON',ta,'/import/trueachievements',{games:1,matched:1}],
    ['Yamtrack.zip',buildZip({'yamtrack.csv':yam}),'/import/yamtrack',{...report(),yamtrack_games:1}],
    ['library.csv',yam,'/import/yamtrack',{...report(),yamtrack_games:1}],
    ['',yam,'/import/yamtrack',{...report(),yamtrack_games:1}],
    ['My Games.JSON','\uFEFF[{"title":"Meadow"}]','/import',report()],
  ]) {
    const ui = settings(async url => url.includes('?') ? {...result,dry_run:true} : result);
    if (name) await ui.file(name,async () => text);
    else await ui.paste(text);
    assert.match(ui.html(),/imp-apply/);
    await ui.apply();
    assert.deepEqual(ui.calls.map(c => c.path),[path+'?dry_run=true',path]);
    assert.equal(ui.calls[0].body,ui.calls[1].body);
    assert.match(ui.html(),/✓ Imported/);
  }
});

test('cancelling and session expiry both retire the last confirmation', async () => {
  for (const expired of [false,true]) {
    const ui = settings();
    await ui.paste(csv('Before'));
    if (expired) ui.expire();
    else ui.$('#imp-cancel').fire('click');
    await ui.apply();
    assert.equal(ui.calls.length,1);
  }
});

test('an increase from a file never promises unchanged account hours', async () => {
  const ui = settings(async () => ({ ...preview(), entries_created:0, merged_synced:1, raised_synced:1, unchanged:1 }));
  await ui.paste(csv('Higher'));
  assert.match(ui.html(), /More time counted for 1 game/);
  assert.doesNotMatch(ui.html(), /their totals stay|hours stay the same|Nothing new/);
});

test('a file correction is visible in preview and only offered for review after import', async () => {
  const action = {type:'hours', entry:7, game:3, minutes:2399, expected:3000};
  const ui = settings(async path => ({
    ...(path.includes('?') ? preview() : report()), entries_created:0, unchanged:1,
    file_corrections:[{title:'Sky', account:'Console', before:3000, after:2399, action}],
  }));
  await ui.paste(csv('Sky'));
  assert.match(ui.html(), /Here 50h · File 39h 59m/);
  assert.doesNotMatch(ui.html(), /Nothing new|imp-review-0/);
  await ui.apply();
  assert.match(ui.html(), /imp-review-0/);
  ui.$('#imp-review-0').fire('click');
  assert.deepEqual(ui.sheet().choices[0].build(), [action]);
  assert.equal(ui.calls.length, 2, 'opening the choice must not commit a correction');
  ui.sheet().onRefresh();
  assert.equal(ui.destination(), '/game/3');
  const first = ui.sheet();
  ui.edit(csv('Next'));
  ui.$('#imp-review-0').fire('click');
  assert.equal(ui.sheet(), first, 'the old button is retired once the file changes');
});

test('a correction that no longer fits is explained in preview and receipt', async () => {
  const ui = settings(async path => ({
    ...(path.includes('?') ? preview() : report()), entries_created:0, unchanged:1,
    kept_hours:1, kept_hour_titles:['Sky'],
  }));
  await ui.paste(csv('Sky'));
  assert.match(ui.html(), /hours stay in place for Sky/);
  await ui.apply();
  assert.match(ui.html(), /hours stay in place for Sky/);
  assert.doesNotMatch(ui.html(), /Nothing new|imp-review-0/);
});

for (const cases of [
  { merged_synced:1, text:'Its hours stay the same.' },
  { merged_synced:2, text:'Their hours stay the same.' },
]) {
  test('an unchanged account total is clear with ' + cases.merged_synced + ' linked game(s) and one skipped row', async () => {
    const ui = settings(async path => ({
      ...(path.includes('?') ? preview(3) : report(3)), entries_created:0, unchanged:3, skipped:1, merged_synced:cases.merged_synced,
    }));
    await ui.paste(csv('Spruce'));
    assert.ok(ui.html().includes(cases.text));
    assert.match(ui.html(), /1 row skipped/);
    assert.match(ui.html(), /All 3 readable rows are already in your library/);
    assert.doesNotMatch(ui.html(), /everything in this file|No hours were added/);
    await ui.apply();
    assert.match(ui.html(), /All 3 readable rows are already in your library. No hours were added/);
    assert.match(ui.html(), /1 row skipped/);
  });
}

test('a partial repeat with increased hours never claims every readable row is unchanged', async () => {
  const ui = settings(async path => ({
    ...(path.includes('?') ? preview(3) : report(3)), entries_created:0, unchanged:2, skipped:1, merged_synced:2, raised_synced:1, synced_updated:1,
  }));
  await ui.paste(csv('Spruce'));
  assert.doesNotMatch(ui.html(), /hours stay the same|Nothing new|readable rows are already/);
  await ui.apply();
  assert.match(ui.html(), /More time counted for 1 game/);
  assert.doesNotMatch(ui.html(), /hours stay the same|Nothing new|No hours were added/);
});

test('A slow preview leaves focus where the reader moved it',async () => {
  let finish;
  const ui = settings(() => new Promise(resolve => { finish = resolve; }));
  const waiting = ui.paste(csv('Lake'));
  const guide = ui.$('.imp-guide summary');
  guide.focus();
  finish(preview(1));
  await waiting;
  assert.match(ui.html(), /imp-apply/);
  assert.equal(ui.focused(),guide);
  assert.equal(ui.$('#imp-r').scrolled,undefined);
});

const gogFile = (path, value) => new File([typeof value==='string'?value:JSON.stringify(value)],path.split('/').at(-1));
function heroicFiles() {
  return [
    ['heroic/store/timestamp.json',{101:{totalPlayed:135,lastPlayed:'2024-07-01T12:13:00Z',extra:'ignore'},202:{totalPlayed:95}}],
    ['heroic/store_cache/gog_library.json',{games:[{title:'Hades',app_name:'101',runner:'gog',path:'ignore'}, {title:'Not played',app_name:'303'}]}],
    ['heroic/store_cache/legendary_library.json',{games:[{title:'Portal',app_name:'202'}]}],
    ['heroic/store/config.json',{personal:'ignore'}],
  ].map(([path,value],i)=>{
    const f=gogFile(path,value);
    Object.defineProperty(f,'webkitRelativePath',{value:path});
    if (i>1) f.arrayBuffer=()=>{ throw new Error('unrelated file was opened'); };
    return f;
  });
}

test('GOG-only picker sends two reduced Heroic files, reuses its preview and ignores unrelated files',async()=>{
  const ui=settings(async path=>path.includes('dry_run')?{...preview(),store:'gog',preview_id:'demo',titles:['Hades']}:{...report(),store:'gog'});
  const folder=ui.$('#imp-gog-folder');
  folder.files=heroicFiles();
  await folder.fire('change');
  assert.match(ui.html(),/Hades/);
  assert.equal(ui.calls.length,1);
  assert.doesNotMatch(ui.calls[0].body,/Portal|ignore|Not played|config\.json/);
  const payload=JSON.parse(ui.calls[0].body);
  assert.equal(payload.store,'gog');
  assert.equal(payload.files.length,2);
  assert.deepEqual(Object.keys(JSON.parse(payload.files[1].text)),['101']);
  await ui.apply();
  assert.equal(ui.calls[1].body,ui.calls[0].body);
  assert.match(ui.calls[1].path,/if_preview=demo/);
  assert.match(ui.html(),/Imported GOG/);
});

test('GOG-only picker cannot apply a preview from a server missing the store filter',async()=>{
  const ui=settings();
  const input=ui.$('#imp-gog-file');
  input.files=heroicFiles().slice(0,2);
  await input.fire('change');
  assert.match(ui.html(),/Update Vestigo/);
  assert.doesNotMatch(ui.html(),/imp-apply/);
});

test('bad GOG selections never upload a random database or send the previous preview',async()=>{
  const ui=settings();
  await ui.paste(csv('Earlier'));
  for(const name of ['unknown.db','pga.db-wal','lutris.json','gog_library.json']) {
    const f=gogFile(name,'irrelevant');
    const input=ui.$('#imp-gog-file');
    input.files=[f];
    await input.fire('change');
    assert.doesNotMatch(ui.html(),/imp-apply/);
    await ui.apply();
  }
  assert.equal(ui.calls.length,1);
});

test('GOG cancellation returns to its own picker and another selection wins a delayed Heroic read',async()=>{
  const ui=settings(async()=>({...preview(),store:'gog',preview_id:'saved'}));
  const input=ui.$('#imp-gog-file');
  input.files=[gogFile('gameDB.csv','title,gameMins,platformList\nHades,100,GOG')];
  await input.fire('change');
  await ui.$('#imp-cancel').fire('click');
  assert.equal(ui.focused(),input);
  const gate=Promise.withResolvers();
  input.files=heroicFiles().slice(0,2);
  const read=input.files[0].arrayBuffer.bind(input.files[0]);
  input.files[0].arrayBuffer=async()=>{await gate.promise;return read();};
  const delayed=input.fire('change');
  ui.edit('Another game');
  gate.resolve();
  await delayed;
  assert.equal(ui.calls.length,1);
});

test('a shared GOG file lets me check both profiles and confirm only the one I chose',async()=>{
  const profiles=[{key:'a',games:3,minutes:99,previous:true},{key:'b',games:1,minutes:10}];
  const ui=settings(async (path,options)=>{
    const {profile}=JSON.parse(options.body);
    if (!profile) return {dry_run:true,store:'gog',profiles};
    return path.includes('dry_run') ? {...preview(),store:'gog',preview_id:profile,titles:[profile==='a'?'Theirs':'Mine']} : {...report(),store:'gog'};
  });
  const input=ui.$('#imp-gog-file');
  input.files=[gogFile('gameDB.csv','title,gameMins,platformList\nTest,99,GOG')];
  await input.fire('change');
  assert.match(ui.html(),/Last imported/);
  assert.doesNotMatch(ui.html(),/imp-apply/);
  await ui.$('#imp-profile-0').fire('click');
  assert.match(ui.html(),/Theirs/);
  ui.$('#imp-person').fire('click');
  assert.doesNotMatch(ui.html(),/imp-apply/);
  await ui.$('#imp-profile-1').fire('click');
  assert.match(ui.html(),/Mine/);
  await ui.apply();
  assert.deepEqual(ui.calls.map(c=>JSON.parse(c.body).profile),[undefined,'a','b','b']);
  assert.match(ui.calls.at(-1).path,/if_preview=b/);
});
