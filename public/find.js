// Keep navigation search separate from title search. An owned game still
// leads the results, and a new title can still be added by its full name.
const consoles = {
  n64:'n64', nintendo64:'n64', gamecube:'gamecube', nintendogamecube:'gamecube', gc:'gamecube',
  ps1:'ps1', psx:'ps1', playstation1:'ps1', ps2:'ps2', playstation2:'ps2',
  ps3:'ps3', playstation3:'ps3', ps4:'ps4', playstation4:'ps4', ps5:'ps5', playstation5:'ps5',
  xbox360:'x360', x360:'x360', originalxbox:'xbox_og', xboxone:'xone',
  nes:'nes', snes:'snes', supernintendo:'snes', wii:'wii', wiiu:'wiiu',
  gameboy:'gb', gameboycolor:'gbc', gameboyadvance:'gba', gba:'gba',
  nds:'nds', nintendods:'nds', '3ds':'3ds', nintendo3ds:'3ds', psp:'psp',
  psvita:'vita', vita:'vita', dreamcast:'dreamcast', genesis:'genesis', megadrive:'genesis', segagenesis:'genesis', segamegadrive:'genesis',
  nintendo:'nes', nintendoentertainmentsystem:'nes', famicom:'nes', supernes:'snes', supernintendoentertainmentsystem:'snes', superfamicom:'snes',
  atari:'atari2600', atari2600:'atari2600', atarivcs:'atari2600', mastersystem:'sms', segamastersystem:'sms', sms:'sms', saturn:'saturn', segasaturn:'saturn', segadreamcast:'dreamcast',
  switch:'switch', nintendoswitch:'switch', switch2:'switch2', nintendoswitch2:'switch2', playstation:'ps1', gbc:'gbc', ds:'nds', arcade:'arcade', xboxseriesx:'xsx', xboxseriess:'xsx',
  magnavoxodyssey:'odyssey', fairchildchannelf:'channelf', channelf:'channelf', ballyastrocade:'astrocade', astrocade:'astrocade', ballyprofessionalarcade:'astrocade',
  odyssey2:'odyssey2', magnavoxodyssey2:'odyssey2', odyssey2videopacg7000:'odyssey2', videopac:'odyssey2', philipsvideopac:'odyssey2', magnavoxodyssey2videopac:'odyssey2',
  intellivision:'intellivision', mattelintellivision:'intellivision', 'game&watch':'gamewatch', gameandwatch:'gamewatch', nintendogamewatch:'gamewatch',
  arcadia2001:'arcadia2001', emersonarcadia2001:'arcadia2001', emersonarcadia:'arcadia2001', colecovision:'colecovision', vectrex:'vectrex', gcevectrex:'vectrex',
  atari5200:'atari5200', atari5200supersystem:'atari5200', sg1000:'sg1000', segasg1000:'sg1000', segasc3000:'sg1000', atari7800:'atari7800',
  atari7800prosystem:'atari7800', turbografx16:'tg16', turbografx:'tg16', turbografx16pcengine:'tg16', pcengine:'tg16', necturbografx16:'tg16', necpcengine:'tg16',
  turbografxcd:'tg16', turbografx16cd:'tg16', turbografx16pcenginecd:'tg16', pcenginecd:'tg16', pcenginesupergrafx:'tg16', supergrafx:'tg16', turboduo:'tg16',
  pcengineturbografx16:'tg16', atarilynx:'lynx', atarilynxii:'lynx', neogeo:'neogeo', neogeoaes:'neogeo', neogeomvs:'neogeo', neogeocd:'neogeo', neogeoaesmvs:'neogeo',
  snkneogeo:'neogeo', snkneogeoaes:'neogeo', snkneogeocd:'neogeo', snkneogeomvs:'neogeo', gamegear:'gamegear', philipscdi:'cdi', philipscdinteractive:'cdi',
  segacd:'segacd', megacd:'segacd', segamegacd:'segacd', genesiscd:'segacd', megacdsegacd:'segacd', segacd32x:'segacd', cd32x:'segacd', watarasupervision:'supervision',
  wataraquickshotsupervision:'supervision', quickshotsupervision:'supervision', segapico:'pico', kidscomputerpico:'pico', amigacd32:'cd32', commodoreamigacd32:'cd32',
  commodorecd32:'cd32', '3do':'3do', '3dointeractivemultiplayer':'3do', panasonic3do:'3do', atarijaguar:'jaguar', atarijaguarcd:'jaguar', jaguarcd:'jaguar',
  sega32x:'sega32x', '32x':'sega32x', genesis32x:'sega32x', megadrive32x:'sega32x', super32x:'sega32x', pcfx:'pcfx', necpcfx:'pcfx', virtualboy:'virtualboy',
  applepippin:'pippin', applebandaipippin:'pippin', bandaipippin:'pippin', 'game.com':'gamecom', tigergamecom:'gamecom', neogeopocket:'ngp', ngpc:'ngp',
  neogeopocketcolor:'ngp', snkneogeopocket:'ngp', snkneogeopocketcolor:'ngp', neogeopocketneogeopocketcolor:'ngp', wonderswan:'wonderswan', wonderswancolor:'wonderswan',
  swancrystal:'wonderswan', bandaiwonderswan:'wonderswan', bandaiwonderswancolor:'wonderswan', nuon:'nuon', vmlabsnuon:'nuon', 'pokémonmini':'pokemonmini',
  pokmini:'pokemonmini', nintendopokemonmini:'pokemonmini', ngage:'ngage', nokiangage:'ngage', gizmondo:'gizmondo', tigergizmondo:'gizmondo', zeebo:'zeebo', ouya:'ouya',
  googlestadia:'stadia', evercade:'evercade', evercadevs:'evercade', evercadeexp:'evercade', playdate:'playdate', panicplaydate:'playdate', appleii:'appleii',
  apple2:'appleii', appleiigs:'appleii', apple2gs:'appleii', appleiie:'appleii', trs80:'trs80', trs80colorcomputer:'trs80', tandytrs80:'trs80', atari8bit:'atari8bit',
  atari800:'atari8bit', atari400:'atari8bit', atari800xl:'atari8bit', atari8bitfamily:'atari8bit', atarixe:'atari8bit', vic20:'vic20', commodorevic20:'vic20',
  'ti99/4a':'ti99', texasinstrumentsti99:'ti99', texasinstrumentsti994a:'ti99', bbcmicro:'bbcmicro', bbcmicrocomputersystem:'bbcmicro', acornbbcmicro:'bbcmicro',
  pc88:'pc88', pc8800series:'pc88', pc8800:'pc88', necpc8801:'pc88', necpc88:'pc88', pc8801:'pc88', zxspectrum:'zxspectrum', sinclairzxspectrum:'zxspectrum',
  commodore64:'c64', commodorec64128max:'c64', commodorec64:'c64', commodore128:'c64', c128:'c64', pc98:'pc98', pc9800series:'pc98', pc9800:'pc98', necpc9801:'pc98',
  necpc98:'pc98', pc9801:'pc98', msx:'msx', msx2:'msx', microsoftmsx:'msx', microsoftmsx2:'msx', msx1:'msx', amstradcpc:'amstradcpc', cpc464:'amstradcpc',
  amstradgx4000:'amstradcpc', atarist:'atarist', ataristste:'atarist', ataristsettfalcon:'atarist', ataristttfalcon:'atarist', amiga:'amiga', commodoreamiga:'amiga',
  amiga500:'amiga', amiga1200:'amiga', commodorecdtv:'amiga', sharpx68000:'x68000', sharpx68k:'x68000', x68k:'x68000', fmtowns:'fmtowns', fujitsufmtowns:'fmtowns',
  fmtownsmarty:'fmtowns', metaquest:'quest', oculusquest:'quest', oculusquest2:'quest', metaquest2:'quest', metaquest3:'quest', quest2:'quest', quest3:'quest',
  metaquest3s:'quest', gb:'gb', gcn:'gamecube', ngc:'gamecube', sfc:'snes', playstationps1:'ps1', xboxoriginal:'xbox_og', xboxseriesxs:'xsx', genesismegadrive:'genesis',
  gamecom:'gamecom', coleco:'colecovision', pce:'tg16', gamewatch:'gamewatch',
};

export function consoleQuery(query) {
  const name = query.toLowerCase().trim().replace(/[?!]+$/, '').trim()
    .replace(/^(?:i (?:had|owned|used to (?:have|own)) (?:an? )?|what (?:games )?did i play on (?:an? )?)/, '')
    .replace(/^my (.+) collection$/, '$1')
    .replace(/\bgame(?:\s+and\s+|[\s&.-]+)(boy|cube|gear|watch|com)\b/g,'game$1')
    .replace(/\b(?:my|old|remember|games?|played|for|on|the|from|i)\b/g,'').replace(/[\s-]/g,'');
  const plain = name.replace(/[&/.()|]/g,'');
  return Object.hasOwn(consoles, name) ? consoles[name] : Object.hasOwn(consoles, plain) ? consoles[plain] : null;
}

const terms = s => s.toLowerCase().replace(/['’]/g,'').replace(/[^\p{Letter}\p{Number}%]+/gu,' ').trim();
const filler = new Set(['i','the','my','a','an','how','do','can','to','is','where','are','of','on','for',
  'what','why','does','it','this','you','me','in','want','need','please','change','turn','set','get']);
function find(items, query) {
  const normalized = terms(query);
  const words = normalized.split(' ').filter(Boolean);
  if (!words.length) return [];
  const meaningful = words.filter(w => !filler.has(w));
  const named = [], related = [];
  for (const item of items) {
    const label = terms(item.label);
    const name = item.href ? terms(item.label + ' ' + (item.sub || '')) : label;
    if (label === normalized) named.unshift(item);
    else if (words.every(w => name.includes(w))) named.push(item);
    else if (meaningful.length && item.kw) {
      const description = name + ' ' + terms(item.kw);
      if (meaningful.every(w => description.includes(w))) related.push(item);
    }
  }
  return named.concat(related);
}

export function searchDestinations(query, pages, actions) {
  const pagesHit = find(pages,query);
  const system = consoleQuery(query);
  if (system) {
    const remember = pages.find(p => p.href === '/librarian/remember');
    if (remember) {
      const index = pagesHit.indexOf(remember);
      if (index !== -1) pagesHit.splice(index,1);
      pagesHit.unshift({...remember, href:remember.href + '?system=' + system});
    }
  }
  return {pagesHit:pagesHit.slice(0,6), actionsHit:find(actions,query)};
}
