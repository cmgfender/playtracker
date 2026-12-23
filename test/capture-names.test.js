// The names consoles and capture tools really write, each with the game and the moment the list must
// read from it. A third column of null is a name whose time is not trusted (the file's own date counts):
// Game Bar's day and month come in the order of the PC's region, which the name does not say.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureMatcher} from '../src/services/capture-match.js';

const titles=['Hades','Hades II','ELDEN RING','Cyberpunk 2077','Forza Horizon 5','Halo Infinite','Left 4 Dead 2',"Marvel's Spider-Man: Miles Morales",'The Legend of Zelda: Tears of the Kingdom','Fallout 76','NBA 2K25','2048','Persona 5 Royal','DOOM','DOOM Eternal','God of War Ragnarök','Final Fantasy VII Rebirth','Super Mario Bros. Wonder','Baldur\'s Gate 3','Red Dead Redemption 2','Portal','Portal 2','Resident Evil 4','Control','It Takes Two','Astro Bot','Nier: Automata','Pokémon Scarlet','Tom Clancy\'s Rainbow Six Siege','Assassin\'s Creed Valhalla','Microsoft Flight Simulator','Minecraft','Celeste','Stray','Returnal','1942','Half-Life 2','Death Stranding 2: On the Beach','STAR WARS Jedi: Survivor','Ghost of Tsushima DIRECTOR\'S CUT','FINAL FANTASY XVI','Among Us','Rocket League','F1 24','Super Metroid','Chrono Trigger'];
const games=titles.map((t,i)=>({id:i+1,title:t,aliases:[],steamIDs:t==='Hades'?['1145360']:t==='Portal 2'?['620']:t==='ELDEN RING'?['1245620']:[]}));
const id=t=>games.find(g=>g.title===t)?.id;
const match=captureMatcher({games,sessions:[]});
const T=new Date(2025,2,10,14,0,5).getTime(); const TM=new Date(2025,2,10,14,0,0).getTime();
// [file, expected title | null, expected time | null (null = file's own date is used), source]
const C=[
 ['userdata/123/760/remote/1145360/screenshots/20250310140005_1.jpg','Hades',T,'Steam library'],
 ['760/remote/620/screenshots/20250310140005_2.jpg','Portal 2',T,'Steam library'],
 ['760/remote/620/screenshots/thumbnails/20250310140005_2.jpg',null,T,'Steam thumbnail copy'],
 ['1245620_20250310140005_1.png','ELDEN RING',T,'Steam uncompressed copy'],
 ['Hades II_20250310140005.jpg','Hades II',T,'PS5 screenshot'],
 ['Hades II_20250310140005.webm','Hades II',T,'PS5 clip'],
 ["Marvel's Spider-Man_ Miles Morales_20250310140005.jpg","Marvel's Spider-Man: Miles Morales",T,'PS5 (colon becomes _)'],
 ['ELDEN RING™_20250310140005.jpg','ELDEN RING',T,'PS4/PS5 trademark'],
 ['God of War Ragnarök_20250310140005.mp4','God of War Ragnarök',T,'PS5 accent'],
 ['FINAL FANTASY VII REBIRTH_20250310140005.jpg','Final Fantasy VII Rebirth',T,'PS5 capitals'],
 ['Death Stranding 2_ On the Beach_20250310140005.jpg','Death Stranding 2: On the Beach',T,'PS5'],
 ['STAR WARS Jedi_ Survivor™_20250310140005.png','STAR WARS Jedi: Survivor',T,'PS5'],
 ["Ghost of Tsushima DIRECTOR'S CUT_20250310140005.jpg","Ghost of Tsushima DIRECTOR'S CUT",T,'PS5'],
 ['ASTRO BOT_20250310140005.jpg','Astro Bot',T,'PS5'],
 ['NieR_Automata_20250310140005.jpg','Nier: Automata',T,'PS4'],
 ['Hades 3_10_2025 2_00_05 PM.png','Hades',null,'Xbox Game Bar screenshot'],
 ['Forza Horizon 5 3_10_2025 2_00_05 PM.png','Forza Horizon 5',null,'Xbox Game Bar screenshot'],
 ['Cyberpunk 2077 (C) 2020 by CD Projekt RED 3_10_2025 2_00_05 PM.png',null,null,'Game Bar, window title'],
 ['Halo Infinite 2025-03-10 14-00-05.mp4','Halo Infinite',T,'Xbox Game Bar clip'],
 ['Left 4 Dead 2 2025-03-10 14-00-05.mp4','Left 4 Dead 2',T,'Xbox Game Bar clip'],
 ['Fallout 76 2025-03-10 14-00-05.mp4','Fallout 76',T,'Game Bar clip'],
 ['2048 2025-03-10 14-00-05.mp4','2048',T,'Game Bar, numeric title'],
 ['1942 2025-03-10 14-00-05.mp4','1942',T,'Game Bar, year-like title'],
 ['Halo Infinite-2025_03_10-14_00_05.png','Halo Infinite',T,'Xbox console via OneDrive'],
 ['Hades Screenshot 2025.03.10 - 14.00.05.03.png','Hades',T,'GeForce screenshot'],
 ['Cyberpunk 2077 2025.03.10 - 14.00.05.03.DVR.mp4','Cyberpunk 2077',T,'GeForce clip'],
 ['Baldur\'s Gate 3 Screenshot 2025.03.10 - 14.00.05.03.png',"Baldur's Gate 3",T,'GeForce'],
 ['Desktop Screenshot 2025.03.10 - 14.00.05.03.png',null,T,'GeForce desktop'],
 ['2025031014000500-0123456789ABCDEF0123456789ABCDEF.jpg',null,T,'Switch'],
 ['2025031014000500-0123456789ABCDEF0123456789ABCDEF.mp4',null,T,'Switch clip'],
 ['2025-03-10 14-00-05.mkv',null,T,'OBS'],
 ['Replay 2025-03-10 14-00-05.mkv',null,T,'OBS replay'],
 ['Screenshot 2025-03-10 14-00-05.png',null,T,'OBS screenshot'],
 ['Hades_2025.03.10-14.00.mp4','Hades',TM,'AMD ReLive (no seconds)'],
 ['Hades_2025.03.10-14.00_1.mp4','Hades',TM,'AMD ReLive second clip'],
 ['Red Dead Redemption 2_2025.03.10-14.00.05.png','Red Dead Redemption 2',T,'AMD screenshot'],
 ['Super Metroid (USA, Europe)-250310-140005.png','Super Metroid',T,'RetroArch'],
 ['Chrono Trigger (USA)-250310-140005.png','Chrono Trigger',T,'RetroArch'],
 ["Assassin's Creed® Valhalla2025-3-10-14-0-5.jpg","Assassin's Creed Valhalla",T,'Ubisoft Connect'],
 ['Screenshot 2025-03-10 140005.png',null,T,'Windows Snipping Tool'],
 ['Screenshot 2025-03-10 at 2.00.05 PM.png',null,null,'macOS'],
 ['Screen Recording 2025-03-10 at 2.00.05 PM.mov',null,null,'macOS recording'],
 ['IMG_1234.PNG',null,null,'iPhone'],
 ['Hades.png','Hades',null,'renamed by hand'],
 ['hades (1).png',null,null,'browser duplicate (a copy asks)'],
 ['Portal 2.png','Portal 2',null,'by hand'],
 ['Portal (2).png',null,null,'ambiguous: Portal copy 2 or Portal 2'],
 ['Persona 5 Royal_20250310140005.jpg','Persona 5 Royal',T,'PS'],
 ['Pokemon Scarlet 2025-03-10 14-00-05.png','Pokémon Scarlet',T,'typed without accent'],
 ["Tom Clancy's Rainbow Six® Siege2025-3-10-14-0-5.jpg","Tom Clancy's Rainbow Six Siege",T,'Ubisoft'],
 ['Minecraft_ Java Edition 3_10_2025 2_00_05 PM.png',null,null,'Game Bar, other window title (no confident match wanted)'],
 ['DOOM Eternal_20250310140005.jpg','DOOM Eternal',T,'PS'],
 ['DOOM_20250310140005.jpg','DOOM',T,'PS'],
 ['Resident Evil 4_20250310140005_1.jpg','Resident Evil 4',T,'PS burst'],
 ['F1 24 2025-03-10 14-00-05.mp4','F1 24',T,'Game Bar'],
 ['NBA 2K25_20250310140005.jpg','NBA 2K25',T,'PS'],
 ['It Takes Two 10_03_2025 14_00_05.png','It Takes Two',null,'Game Bar, day-first region, 24h'],
 ['Hades 10.03.2025 14_00_05.png','Hades',null,'Game Bar, German region'],
 ['Stray-2025-03-10-14-00-05.png','Stray',T,'dashes'],
 ['clip_1145360_20250310_140005.mp4',null,T,'an app id in a shape nobody is known to write'],
 ['Hades - 2025-03-10 14-00-05.mp4','Hades',T,'Medal / generic'],
 ['Rocket League® 2025.03.10 - 14.00.05.03.DVR.mp4','Rocket League',T,'GeForce trademark'],
 ['Among Us 3_10_2025 2_00_05 PM (2).png','Among Us',null,'Game Bar + copy'],
 ['Celeste 2025-03-10 14-00-05 (1).mp4','Celeste',T,'copy'],
 ['Half-Life 2 2025-03-10 14-00-05.mp4','Half-Life 2',T,'hyphen title'],
 ['Returnal_20250310140005.mp4','Returnal',T,'PS5'],
 ['Control_20250310140005.jpg','Control',T,'PS'],
 ['Microsoft Flight Simulator 3_10_2025 2_00_05 PM.png','Microsoft Flight Simulator',null,'Game Bar'],
 ['Super Mario Bros. Wonder.jpg','Super Mario Bros. Wonder',null,'by hand'],
 ['The Legend of Zelda Tears of the Kingdom 2025-03-10 14-00-05.png','The Legend of Zelda: Tears of the Kingdom',T,'by hand'],
];

test('the names consoles and capture tools write give the right game and moment, and never another game',()=>{
  const fileDate=new Date(2024,0,1,12).getTime();
  for (const [file,want,time,from] of C) {
    const found=match(file,fileDate);
    const got=found.automatic ? games.find(g=>g.id===found.automatic).title : null;
    assert.equal(got,want,from+': '+file);
    assert.equal(found.time,time ?? fileDate,from+': '+file);
    assert.equal(found.timeSource,time==null ? 'modified' : 'filename',from+': '+file);
  }
});

test('made from one game\'s title in every style, a name is never matched to another game by itself',()=>{
  const styles=[t=>`${t}_20250310140005.jpg`,t=>`${t.replaceAll(':','_')}_20250310140005.jpg`,t=>`${t.toUpperCase()}™_20250310140005.mp4`,t=>`${t} 3_10_2025 2_00_05 PM.png`,
    t=>`${t} 2025-03-10 14-00-05.mp4`,t=>`${t}-2025_03_10-14_00_05.png`,t=>`${t} Screenshot 2025.03.10 - 14.00.05.03.png`,t=>`${t} 2025.03.10 - 14.00.05.03.DVR.mp4`,
    t=>`${t}_2025.03.10-14.00.mp4`,t=>`${t}_2025.03.10-14.00_1.mp4`,t=>`${t} (USA)-250310-140005.png`,t=>`${t}2025-3-10-14-0-5.jpg`,t=>`${t}.png`,t=>`${t} (1).png`,t=>`${t} (2).png`,
    t=>`${t} - 2025-03-10 14-00-05.mp4`,t=>`${t} 20250310140005.png`,t=>`${t}_1.png`,t=>`${t} copy.png`,t=>`Copy of ${t}.png`];
  let chosen=0;
  for (const g of games) for (const style of styles) {
    const found=match(style(g.title).replaceAll('/','_'),1);
    if (found.automatic!=null) { chosen++; assert.equal(found.automatic,g.id,style(g.title)); }
  }
  assert.ok(chosen>games.length*8,'most styles are read: '+chosen);
});
