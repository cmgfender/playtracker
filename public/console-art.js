// Small locally drawn hardware portraits. Use filled surfaces instead of
// strokes so that the same device reads at both tab and shelf sizes.
const ink='#151927', black='#292d40', slate='#535c75', gray='#a9afc1', silver='#dce3ef', white='#f6f8ff';
const violet='#8273ed', red='#fb4661', mint='#54e1bf', blue='#47acff', sun='#ffd25e', green='#99e459';
const rect=(x,y,w,h,fill,r=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
const dot=(cx,cy,r,fill)=>`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;
const path=(d,fill)=>`<path d="${d}" fill="${fill}"/>`;
const group=(transform,html)=>`<g transform="${transform}">${html}</g>`;
const row=(n,render)=>Array.from({length:n},(_,i)=>render(i)).join('');
const pad=(x,y,size=1,c=ink)=>group(`translate(${x} ${y}) scale(${size})`,rect(-3,-9,6,18,c,1)+rect(-9,-3,18,6,c,1)+dot(0,0,2,slate));
const buttons=(x,y,c=black)=>dot(x-4,y+3,3.5,c)+dot(x+4,y-3,3.5,c);
const stick=(x,y)=>dot(x,y,6,ink)+dot(x,y-1,4,slate);
const keys=(x,y,c)=>dot(x-5,y,2.3,c)+dot(x+5,y,2.3,c)+dot(x,y-5,2.3,c)+dot(x,y+5,2.3,c);
const sunset=(x,y,w,h,mono=false)=>group(`translate(${x} ${y}) scale(${w/60} ${h/36})`,
  rect(0,0,60,36,mono?'#c2d879':'#76d5fa',2)+rect(0,13,60,10,mono?'#afc567':'#ffc19b')+
  dot(41,15,7,mono?'#d6f094':'#fff4bc')+
  path('M0 26 14 9 34 27 46 21 53 15 60 23V36H0Z',mono?'#778e50':'#987bec')+
  path('M0 22 9 17 32 32 48 24 60 22V36H0Z',mono?'#425d3c':'#434290'));
function pocket(c,trim,mono=false,crank=false) {
  return rect(35,4,50,74,trim,9)+path('M39 3H80Q85 3 85 9V59Q85 74 70 74H39Q35 74 35 70V7Q35 3 39 3',c)+
    rect(39,9,42,33,black,5)+sunset(45,13,30,23,mono)+dot(42,23,1,red)+pad(48,54,.86)+buttons(72,53,c===silver?'#b93268':ink)+
    rect(52,65,7,2,slate,1)+rect(62,65,7,2,slate,1)+
    (crank ? rect(85,28,8,5,silver)+rect(90,29,4,19,gray)+rect(88,44,12,7,sun,2) : '');
}
function wide(c,trim,w=52,sticks=false,bezel=ink) {
  return rect(5,16,110,52,trim,17)+rect(5,13,110,51,c,17)+rect(57-w/2,17,w+6,43,bezel,5)+sunset(60-w/2,21,w,34)+
    pad(19,sticks?31:38,.83,trim===ink?gray:ink)+keys(101,sticks?31:38,trim===ink?silver:ink)+
    (sticks ? stick(20,50)+stick(100,50) : rect(15,53,9,2,slate,1)+rect(96,53,9,2,slate,1));
}
function clamshell(c,trim,large) {
  const w=large?58:43;
  return rect(17,3,86,36,trim,6)+rect(19,5,82,32,large?ink:c,4)+sunset(60-w/2,8,w,26)+
    rect(15,39,90,38,trim,6)+rect(15,39,90,35,c,6)+rect(24,37,72,4,trim,2)+
    rect(39,43,42,28,trim,3)+sunset(42,45,36,24)+pad(28,large?62:56,.66,large?silver:slate)+keys(92,54,large?white:slate)+
    (large?dot(28,47,5,gray):'')+dot(99,69,1.5,mint);
}
function joy(second) {
  return rect(3,13,114,56,slate,13)+rect(3,11,114,55,second?black:'#24cefa',13)+
    path('M98 11h6q13 0 13 13v29q0 13-13 13h-6Z',second?black:'#fd5446')+rect(21,11,78,55,ink)+
    sunset(25,16,70,45)+dot(12,27,7,second?blue:ink)+stick(12,27)+keys(12,48,second?silver:black)+
    keys(108,28,second?silver:black)+dot(108,48,7,second?red:ink)+stick(108,48);
}
// Cabinet axes share a front edge. Draw controls in their respective planes.
const top=d=>group('matrix(1 .17 -.64 .42 41 7)',d);
const front=d=>group('matrix(1 .17 0 1 9 28)',d);
function box(lid,face,side,h,art,ports) {
  return group('translate(0 '+(30-h)*.42+')',
    path('M9 28 41 7 111 19 79 40Z',lid)+path('M79 40 111 19v'+h+'L79 '+(40+h)+'Z',side)+
    top(art)+front(rect(0,0,70,h,face)+ports)+path('M9 28 79 40v2L9 30Z','#ffffff35'));
}
const tray=(x=6,w=36)=>rect(x,6,w,5,ink,1)+rect(x+1,6,w-2,1,slate);
const disc=(c,d)=>dot(34,25,23,d)+dot(34,24,21,c)+dot(34,24,6,d);
const vents=(x,n=6)=>row(n,i=>rect(x+i*3,6,1.4,38,'#10132575'));
const jacks=rect(7,15,18,5,ink,2)+rect(29,15,18,5,ink,2)+dot(61,11,2.5,mint);
const drive=(c,d,e,light,h=24)=>box(c,d,e,h,vents(45,7),tray()+rect(6,h-7,18,2,light)+dot(61,9,2.5,light));
const player=(c,d,e,light)=>box(c,d,e,26,disc(c,d)+dot(61,38,4,light),jacks+rect(6,6,40,3,e,1));
function tower(c,side,light) {
  return path('M39 11 57 3 83 10 66 18Z',c)+path('M66 18 83 10V65L66 76Z',side)+
    path('M39 11 66 18V76L39 69Z',c)+rect(44,29,3,34,ink,1)+dot(59,25,3,light);
}
function micro(c,d,accent,monitor=false) {
  const keyboard=path('M17 25H103L116 58V66H4V58Z',d)+path('M17 23H103L116 58H4Z',c)+
    rect(15,61,44,3,accent)+rect(81,27,18,3,accent)+
    row(3,i=>rect(19-i*2,32+i*6,82+i*4,4,d,1))+rect(39,51,42,4,d,1);
  return monitor ? rect(28,1,64,51,c,4)+rect(34,5,52,37,d,4)+sunset(39,9,42,29,true)+group('translate(12 29) scale(.8 .68)',keyboard) : keyboard;
}
const device={
  nes:()=>box(silver,'#c1c2ce','#757e94',29,rect(47,0,15,50,black)+vents(48,5),rect(5,1,39,12,gray,1)+rect(10,9,30,3,black)+rect(0,15,70,3,black)+rect(47,0,15,29,black)+rect(7,21,10,4,red,1)+rect(20,21,10,4,white,1)+rect(49,21,11,4,ink)),
  snes:()=>box('#ecebf1','#b4b4c4','#797b96',24,rect(7,5,56,39,'#c8c5d5',6)+rect(12,14,46,6,black,2)+rect(9,29,12,17,violet,2)+rect(48,29,12,17,violet,2)+rect(24,27,21,14,gray,2),rect(5,4,60,15,slate,5)+rect(9,8,23,7,ink,3)+rect(38,8,23,7,ink,3)),
  n64:()=>path('M11 37Q17 8 35 14Q60 20 85 14Q103 8 109 37L114 60Q109 67 100 64Q92 52 60 52Q28 52 20 64Q11 67 6 60Z','#373e50')+
    path('M11 38Q17 8 35 14Q60 20 85 14Q103 8 109 38L112 43Q60 33 8 43Z',slate)+
    rect(35,20,50,5,ink,2)+rect(42,28,36,5,black,2)+row(4,i=>dot(21+i*26,47,6,gray)+dot(21+i*26,47,4,ink))+
    rect(56,42,8,7,blue,1)+rect(60,42,4,7,green)+rect(50,55,20,3,red,1),
  gamecube:()=>path('M50 14V7Q50 0 62 3L85 7Q93 9 92 20H86L85 13 57 8V15Z','#958cea')+
    path('M19 28 46 10 101 19 74 38Z','#998bf9')+path('M74 38 101 19V59L74 77Z','#493f93')+
    group('matrix(1 .17 -.64 .42 46 10)',dot(27,21,20,ink)+dot(27,21,14,black)+dot(5,34,3,silver)+dot(48,34,3,silver))+
    group('matrix(1 .18 0 1 19 28)',rect(0,0,55,39,'#7263cd')+rect(1,3,53,20,silver,5)+row(4,i=>dot(9+i*12,13,5,ink)+dot(9+i*12,13,2,slate))+rect(4,28,21,5,ink,2)+rect(30,28,21,5,ink,2)),
  wii:()=>path('M18 64 66 51 105 60 66 76Z',gray)+path('M25 62 69 55 90 59 62 70Z',slate)+
    group('rotate(10 58 42)',path('M34 15 65 4 87 8V58L56 70 34 66Z',silver)+path('M56 19 87 8V58L56 70Z',gray)+path('M34 15 56 19V70L34 66Z',white)+rect(46,24,5,39,blue,2)+rect(48,26,2,35,ink)+dot(39,22,2,mint)),
  wiiu:()=>wide(silver,slate,48,true),
  switch:()=>joy(false),switch2:()=>joy(true),
  gb:()=>pocket(silver,gray,true),gbc:()=>pocket('#ac81fa','#6a4eb9'),
  gba:()=>path('M9 22Q15 12 32 14Q60 9 88 14Q105 12 111 22Q126 51 104 61L84 67H36L16 61Q-6 51 9 22Z','#51489b')+
    path('M7 23Q15 12 32 14Q60 9 88 14Q105 12 113 23Q120 51 102 57L82 63H38L18 57Q0 51 7 23Z','#9185ff')+
    rect(32,16,56,44,ink,5)+sunset(36,20,48,32)+pad(18,36,1)+buttons(101,35,silver)+dot(92,23,1.6,green)+
    dot(20,49,2,silver)+dot(26,51,2,silver)+row(4,i=>rect(92+i*3,46,1.5,7,slate,1)),
  nds:()=>clamshell(white,gray,false),'3ds':()=>clamshell('#25b5cb','#09748d',true),
  gamewatch:()=>wide('#dc4832',ink,43),virtualboy:()=>path('M50 40 26 76H33L60 47 87 76H95L70 40Z',gray)+rect(13,21,94,29,ink,13)+rect(12,8,96,31,red,10)+rect(17,17,86,14,'#a21f44',6),
  pokemonmini:()=>group('translate(12 9) scale(.8)',pocket('#77dec1','#358a77',true)),
  ps1:()=>box(silver,'#bbc2d3','#8b94ae',24,vents(2,3)+vents(62,2)+dot(35,24,24,gray)+dot(35,23,22,'#e6e7ed')+dot(12,40,5,mint)+dot(57,40,5,gray)+rect(31,19,6,10,red)+rect(32,27,10,3,blue),rect(5,5,26,5,slate)+rect(38,5,26,5,slate)+rect(8,13,20,7,ink,3)+rect(41,13,20,7,ink,3)),
  ps2:()=>box('#464b65',black,ink,27,vents(3,5)+rect(28,16,23,3,blue)+rect(48,19,3,9,violet),tray()+row(4,i=>rect(0,13+i*4,70,2,i===2?'#4051aa':slate))+dot(64,8,2,blue)),
  ps3:()=>path('M5 49Q9 22 39 9L95 16Q113 20 114 49L84 68 8 59Z',slate)+path('M5 49Q13 19 38 16L92 21Q73 28 82 59Z','#343749')+path('M5 49 82 58 114 38V51L84 70 5 61Z',ink)+path('M5 49 82 58 114 38V44L82 64 5 54Z',silver)+path('M15 51 66 57V60L15 54Z',black),
  ps4:()=>box('#484f69',black,ink,23,rect(19,0,2,50,blue),rect(0,9,70,6,ink)+rect(0,9,39,1,blue)+rect(21,1,1,22,slate)),
  ps5:()=>path('M26 3 51 12 92 4Q74 36 88 71L45 76Z',slate)+path('M39 8 51 14 76 9 65 75H43Z',ink)+path('M21 2 46 11Q61 46 49 76L30 72Q44 43 21 2Z',white)+path('M68 10 97 2Q73 34 92 69L65 76Q55 36 68 10Z',silver)+path('M65 12Q55 36 62 65L58 50Q55 27 62 14Z',blue)+rect(71,49,2,20,ink),
  psp:()=>wide(slate,ink,57),vita:()=>wide(black,ink,54,true),
  xbox_og:()=>box(slate,black,ink,30,path('M0 0H15L35 15 55 0H70L48 25 70 50H54L35 35 14 50H0L22 25Z',ink)+dot(35,25,11,green)+dot(35,25,6,'#438a39'),tray()+jacks),
  x360:()=>path('M6 29 39 9 111 18 83 42 84 69 4 59Q14 46 6 29',white)+path('M83 42 111 18 111 51 84 69Q78 56 83 42',gray)+path('M6 29 39 9 111 18 83 42Z',silver)+group('matrix(1 .15 0 1 10 33)',rect(2,4,46,10,gray,4)+dot(57,13,8,green)+dot(57,13,5,white)),
  xone:()=>drive('#616674',black,ink,white),
  xsx:()=>tower('#444958',ink,white)+path('M39 11 57 3 83 10 66 18Z','#4f8b43')+row(5,i=>dot(49+6*i,9+i*.6,1.5,ink)),
  genesis:()=>box(slate,ink,black,25,dot(34,25,24,ink)+dot(34,25,19,black)+rect(12,21,44,7,ink,2)+rect(18,32,31,3,sun)+rect(4,36,5,6,red),jacks),
  dreamcast:()=>player(white,gray,slate,'#f88134'),saturn:()=>player(slate,black,ink,blue),
  atari2600:()=>box(black,'#c98243','#774329',23,vents(9,18)+rect(21,15,28,13,ink)+row(4,i=>rect(6+i*18,40,5,7,silver)),rect(0,0,70,6,ink)+rect(2,8,66,2,sun)+rect(0,20,70,3,ink)),
  playdate:()=>pocket(sun,'#ba7218',true,true),
  quest:()=>rect(25,5,70,51,gray,25)+rect(32,11,56,45,ink,20)+rect(10,23,100,46,silver,19)+rect(11,20,98,42,white,19)+row(3,i=>rect(39+18*i,30,7,22,black,4)),
  mobile:()=>rect(39,2,42,76,gray,7)+rect(40,3,40,74,ink,7)+sunset(43,8,34,63)+rect(53,7,14,4,ink,2),
  arcade:()=>path('M30 3H90V17L84 21V44L92 53V77H28V53L36 44V21L30 17Z',violet)+rect(33,6,54,10,sun)+rect(39,19,42,26,ink)+sunset(42,21,36,21)+rect(29,54,62,22,black)+rect(43,44,3,8,silver)+dot(44,44,4,red)+dot(70,49,3,sun)+dot(78,49,3,mint),
  pc:()=>rect(9,6,83,53,slate,4)+sunset(13,10,75,43)+rect(44,59,13,9,gray)+rect(32,67,37,4,slate)+rect(96,14,21,57,black,2)+dot(106,29,8,mint)+dot(106,29,5,slate)+dot(106,50,8,violet)+dot(106,50,5,slate),
  all:()=>row(4,i=>rect(17+i%2*46,6+Math.floor(i/2)*36,40,30,[violet,red,blue,mint][i],7)),
};
// The less common families share hardware components and individual case colours.
const panel={
  sms:[slate,ink,red],sg1000:[silver,gray,blue],segacd:[black,ink,blue],pico:[sun,red,blue],sega32x:[slate,black,sun],
  atari5200:[black,ink,silver],atari7800:[gray,black,red],jaguar:[black,slate,red],tg16:[slate,ink,sun],neogeo:[ink,slate,sun],
  odyssey:[white,'#8a674e',black],channelf:['#81685a',ink,sun],astrocade:['#be905c',black,silver],odyssey2:[silver,black,red],
  intellivision:['#bf9872',ink,sun],arcadia2001:['#923c38',slate,silver],colecovision:[ink,black,red],
  cdi:[slate,black,silver],cd32:[gray,slate,mint],'3do':[black,ink,red],pippin:[white,gray,red],
  nuon:[silver,slate,blue],zeebo:[white,gray,mint],stadia:[white,'#f35c42',sun],
};
const portables={gamegear:slate,lynx:black,ngp:blue,supervision:silver,gamecom:gray,wonderswan:'#b1bfff',ngage:'#8d97b3',gizmondo:'#434351',evercade:'#e1dedd'};
const computers={
  appleii:['#e3d4ba','#a58e7c',red],trs80:[silver,slate,blue],atari8bit:['#d6c2ad','#97694d',sun],vic20:['#ebd9bc','#694b46',red],
  ti99:[gray,black,sun],bbcmicro:['#e8d4bb',black,red],pc88:[silver,'#8a8b8d',blue],zxspectrum:[black,slate,red],c64:['#baa48d','#493736',sun],
  pc98:['#d9d5c7','#99896f',green],msx:[slate,ink,red],amstradcpc:[black,slate,mint],atarist:[silver,gray,blue],amiga:[white,gray,mint],fmtowns:[gray,black,blue],
};
device.ouya=()=>group('translate(20 6) scale(.68 .9)',box(silver,gray,slate,43,dot(35,24,12,slate),rect(0,33,70,10,black)));
device.vectrex=()=>tower(slate,ink,red)+sunset(40,19,24,35,true);
device.pcfx=()=>tower(silver,gray,red);
device.x68000=()=>group('translate(-14 0)',tower(slate,black,red))+group('translate(13 0)',tower(black,ink,green));
function hardware(id) {
  if (Object.hasOwn(device,id)) return device[id]();
  if (Object.hasOwn(portables,id)) return wide(portables[id],ink,42);
  if (Object.hasOwn(computers,id)) return micro(...computers[id],['appleii','trs80','pc88','pc98','fmtowns'].includes(id));
  if (Object.hasOwn(panel,id)) {
    const [lid,face,light]=panel[id];
    return ['cdi','cd32','3do','pippin','segacd','nuon','zeebo'].includes(id) ?
      player(lid,face,ink,light) : drive(lid,face,ink,light);
  }
  return device.all();
}
export function systemArt(id) {
  return '<svg aria-hidden="true" focusable="false" viewBox="0 0 120 80">'+hardware(id)+'</svg>';
}
