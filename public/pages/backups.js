import { esc, fmtDate } from '../app.js';
import { LOCALE } from '../device.js';

const kinds = {
  scheduled:'Library backup', 'before-import':'Before import', 'before-restore':'Before restore',
  'before-upgrade':'Before update', icloud:'Saved by iCloud',
};
export const backupSize = bytes => bytes < 104858 ? Math.ceil(bytes/1024)+' KB' :
  (bytes/1048576).toFixed(bytes >= 1e8 ? 0 : 1)+' MB';

// The server keeps manual saves with scheduled backups. Do not label a
// manual copy as automatic. Show the year and distinguish same-second saves.
export function backupLabels(files) {
  const clock = new Intl.DateTimeFormat(LOCALE,{hour:'numeric',minute:'2-digit',second:'2-digit'});
  const counts = new Map();
  const labels = files.map(f=>{
    const kind = kinds[f.kind] || 'Saved copy';
    const day = fmtDate(f.at,{year:'numeric',month:'short',day:'numeric'});
    const when = day + ' · ' + clock.format(f.at);
    const key = kind + ' ' + when;
    counts.set(key,(counts.get(key)||0)+1);
    return { kind, when, key, name:f.name, size:backupSize(f.bytes) };
  });
  const used = new Map();
  return labels.map(({kind,when,key,name,size},i)=>{
    const duplicate = counts.get(key)>1;
    const count = counts.get(key) - (used.get(key)||0);
    used.set(key,(used.get(key)||0)+1);
    const title = kind + (duplicate ? ' · Copy '+count : '');
    const text = title+' · '+when+' · '+size;
    return { text, html:`<div class="bk-identity" title="${esc(name)}">
      <div class="bk-title"><b>${esc(title)}</b>${i===0 && files[i].at <= Date.now()?'<span class="bk-latest">Latest</span>':''}</div>
      <div class="bk-when">${esc(when)}</div>
      <div class="bk-file">${esc(size)}</div>
    </div>` };
  });
}
