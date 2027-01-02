import { mountAccessGuide } from './household-access.js';
import { qrSvg } from './household-qr.js';
import { DEVICE } from './device.js';

// No personal credentials, invitation secrets or library data in browser storage.
export let family = null;
const clean = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const colors = ['Violet','Ocean','Rose','Fern','Copper','Plum'];
// Use the same spoken and visible distinction everywhere a person is chosen.
// Keep names intact for initials, sign-in and saved records.
function memberLabels(people) {
  const names=new Set(), repeated=new Set();
  for (const person of people) {
    const key=person.name.toLowerCase();
    if (names.has(key)) repeated.add(key);
    names.add(key);
  }
  return people.map(p=>({...p,displayName:repeated.has(p.name.toLowerCase())?p.name+' · '+colors[p.color]:p.name}));
}
const initials = name => name.trim().split(/\s+/).slice(0,2).map(x=>Array.from(x)[0]).join('').toUpperCase();
const avatar = m => `<span aria-hidden="true" class="hh-avatar hh-c${m.color}">${clean(initials(m.name))}</span>`;
const button = (key, text, main=false, id='') => `<button type="button" data-hh="${key}" data-key="${clean(id)}" class="btn${main?' primary':''}">${clean(text)}</button>`;
const field = (name, label, type='text', value='', options={}) => {
  const fill = options.fill ?? (type==='password' ? name==='current'?'current-password':'new-password' : 'off');
  const max = options.max ?? (type==='password'?256:40);
  const literal = options.literal ? ' autocapitalize="off" spellcheck="false"' : '';
  return `<label class="hh-field">${clean(label)}<input class="input" name="${name}" type="${type}" value="${clean(value)}" autocomplete="${fill}" required maxlength="${max}"${literal}></label>`;
};
const secret = field('password','Personal password · 8 or more characters','password');
const current = field('current','Your personal password','password');
const device = field('device','Device name','text', window.vestigoApp ? 'My '+DEVICE : /Mobile|Android/.test(navigator.userAgent) ? 'My phone' : 'My browser');
const details = text => `<p class="small muted">${clean(text)}</p>`;
const notice = 'Your games, playtime, notes and accounts stay private. The person who runs this server can access files and backups.';
const errorBox = '<div role="alert" class="hh-error"></div>';
let ids = 0;
const time = at => new Date(at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const boundary = 'vestigo-household-change';
let leaving = false, changing = false;

function scrub() {
  try {
    for (const key of ['vestigo-tabs','pt-started']) sessionStorage.removeItem(key);
    for (const key of ['vg-suggest','vestigo-searches','vestigo-offline-library','vestigo-offline-revision','vestigo.librarian.review','vestigo.remember.systems','pt-theme','pt-ui','pt-accent']) localStorage.removeItem(key);
  } catch { /* storage disabled */ }
}
function conceal() {
  document.title = 'Vestigo';
  document.body.replaceChildren();
  document.body.classList.remove('hh-covered');
  scrub();
}
export function leaveHousehold(path='/', notify=true, unlocked=false) {
  if (leaving) return;
  leaving = true;
  conceal();
  if (notify) {
    try { localStorage.setItem(boundary, String(Date.now())); } catch { /* cookie is already revoked */ }
  }
  // A fresh document also discards pending UI updates and search state.
  history.replaceState(unlocked ? {householdUnlocked:true} : null,'',path);
  location.reload();
}
// A local lock is immediate even if the server cannot be reached. Persist
// only the action and the public device stamp, never the session or join URL.
// A retry from an old tab must never lock a subsequently unlocked library.
const pendingExit = 'vestigo-household-pending-exit';
function pendingAction() {
  if (!family?.device) return;
  let value;
  try { value=localStorage.getItem(pendingExit); } catch { /* storage disabled */ }
  value ||= history.state?.householdExit;
  const [device, action]=String(value || '').split(':');
  if (device===family.device && ['lock','switch','logout'].includes(action)) return action;
}

function closeScreen(action, path='/', follow=false) {
  if (changing || leaving) return;
  changing=true;
  const marker=family.device+':'+action;
  conceal();
  history.replaceState({householdExit:marker},'','/');
  try { localStorage.setItem(pendingExit,marker); } catch { /* retry from history on reload */ }
  document.body.style.visibility='';
  const host=document.createElement('main');
  host.className='login';
  document.body.append(host);
  const title=action==='logout'?'Signing out…':'Locking your library…';
  const show=(message, retry=false)=>{
    host.innerHTML='<div class="card hh-stack"><h1 role="status">'+clean(message)+'</h1>'+
      (retry?details('Your library is hidden here. Reconnect to finish on the server.')+button('retry','Try again',true):'')+'</div>';
    host.querySelector('button')?.focus();
  };
  async function finishExit() {
    show(title);
    try {
      const result=await request(action);
      if (!result?.ok) throw new Error();
      try {
        if (localStorage.getItem(pendingExit)===marker) localStorage.removeItem(pendingExit);
      } catch { /* no storage */ }
      leaveHousehold(path);
    } catch {
      if (!leaving) show('Server unavailable',true);
    }
  }
  host.onclick=e=>{ if (e.target.closest('[data-hh="retry"]')) finishExit(); };
  if (follow) {
    show(title);
    // The initiating tab may have closed or lost its connection.
    setTimeout(()=>{ if (!leaving && host.isConnected) show('Finish locking this device',true); },16000);
    return;
  }
  return finishExit();
}
// A second QR opened in the same tab may change only the fragment.
// Restart the household flow without signing out the other tabs.
window.addEventListener('hashchange',()=>{
  if (family && !changing && /^#(?:join|check-household)=[\w-]{24}$/.test(location.hash)) {
    leaveHousehold('/'+location.hash,false);
  }
});
window.addEventListener('storage',e => {
  if (e.key === boundary) leaveHousehold('/',false);
  if (e.key === pendingExit && e.newValue) {
    const action=pendingAction();
    if (action) closeScreen(action,'/',true);
  }
});

// A 1.2 browser may still have its old worker when it loads the first
// Household page. The worker itself can even recreate a solo session on
// auth/status. Remember only that this origin requires live verification.
const liveOnly='vestigo-household-live';
let cleared=false;
export function householdNeedsLiveStatus() {
  try { return localStorage.getItem(liveOnly)==='1'; } catch { return false; }
}

export function allowSoloOffline() {
  cleared=false;
  try { localStorage.removeItem(liveOnly); } catch { /* disabled */ }
}

export async function discardSoloCache() {
  // A connected phone can receive this status before it navigates. Revoke
  // its IndexedDB labels now, including for reads already in flight.
  try {
    localStorage.removeItem('vestigo-offline-library');
    localStorage.removeItem('vestigo-offline-revision');
  } catch { /* disabled */ }
  try { localStorage.setItem(liveOnly,'1'); } catch { /* disabled */ }
  try {
    if (!globalThis.caches || !await caches.has('vestigo-v2')) return;
    const cache=await caches.open('vestigo-v2');
    const existed=await cache.delete('/.vestigo-offline-session');
    if (!existed && cleared) return;
    const keys=await cache.keys();
    await Promise.all(keys.filter(r=>{
      const url=new URL(r.url);
      return url.origin===location.origin && url.pathname.startsWith('/api/');
    }).map(r=>cache.delete(r)));
    cleared=true;
  } catch { /* An unavailable cache must not lose a live setup or sign-in response. */ }
}

// A sign-in page can answer an API request, even with HTTP 200. Never
// follow a redirect with a password, or trust a gateway's JSON as Vestigo.
export const gatewayLink='<a class="btn" href="/" target="_blank" rel="noopener noreferrer">Open sign-in</a>';
function unavailable() {
  return Object.assign(new Error('Server unavailable. Check your connection to '+location.host+' and try again.'),{offline:true});
}
async function readHousehold(path,options) {
  let r;
  try {
    r=await fetch('/api/v1/'+path,{
      credentials:'same-origin',cache:'no-store',redirect:'manual',...options,
    });
  } catch { throw unavailable(); }
  const marked=r.headers.get('X-Vestigo-Household')==='1';
  if (r.type==='opaqueredirect' || (!marked && (r.status===401 || r.status===403 ||
      (r.ok && /text\/html/i.test(r.headers.get('Content-Type') || ''))))) {
    throw Object.assign(new Error('Sign in to your gateway in a new tab. Then return here and try again.'),{proxySignIn:true});
  }
  const status=path==='auth/status';
  if (r.headers.has('X-Vestigo-Offline') || r.redirected || (!marked && !status)) throw unavailable();
  if (!status && r.status===401 && family?.me) leaveHousehold();
  const data=await r.json().catch(()=>null);
  if (!data || data.error==='offline') throw unavailable();
  if (status && (!r.ok || typeof data.authenticated!=='boolean' ||
      typeof data.auth_enabled!=='boolean' || Boolean(data.household)!==marked)) throw unavailable();
  if (!r.ok) throw Object.assign(new Error(data.error || 'Please try again.'),{status:r.status});
  if ((status && data.household) || path==='household/setup') await discardSoloCache();
  return data;
}

export function householdStatus() {
  return readHousehold('auth/status',{signal:globalThis.AbortSignal?.timeout?.(9000)});
}

function request(action, body={}) {
  return readHousehold('household/'+action,{
    method:'POST',signal:globalThis.AbortSignal?.timeout?.(action==='setup'?120000:15000),
    headers:{'Content-Type':'application/json','X-Vestigo-Household':'1',
      ...(family?.device ? {'X-Vestigo-Device':family.device} : {})},
    body:JSON.stringify(body),
  });
}

function bind(host, run) {
  let busy = false;
  async function act(key,id,form) {
    if (busy) return;
    busy=true;
    const error = host.querySelector('.hh-error');
    if (error) error.textContent = '';
    host.setAttribute('aria-busy','true');
    try { await run(key,id,form ? Object.fromEntries(new FormData(form)) : {}); }
    catch (err) {
      const alert = host.querySelector('.hh-error');
      if (alert) {
        alert.textContent = err.message || 'Server unavailable. Please try again.';
        if (err.proxySignIn) alert.insertAdjacentHTML('beforeend',' '+gatewayLink);
      }
    } finally { busy=false; host.removeAttribute('aria-busy'); }
  }
  host.onclick = e => {
    const el = e.target.closest('button[data-hh]');
    if (el) { e.preventDefault(); act(el.dataset.hh,el.dataset.key); }
  };
  host.onsubmit = e => {
    e.preventDefault();
    act('submit','',e.target);
  };
}

function sheet(title, body, submit, run, {cancel=true, close}={}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'hh-dialog';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML = `<form class="hh-stack"><h2>${clean(title)}</h2>${body}${errorBox}
    <div class="hh-actions">${cancel ? button('cancel','Cancel') : ''}${submit ? `<button class="btn primary" type="submit">${clean(submit)}</button>` : ''}</div></form>`;
  dialog.oncancel = e => { if (!cancel || dialog.hasAttribute('aria-busy')) e.preventDefault(); };
  dialog.onclose = () => { dialog.remove(); close?.(); };
  bind(dialog,async (key,id,data) => {
    if (key==='cancel') { dialog.close(); return; }
    await run(key,id,data,dialog);
  });
  // Opening it moves to a button or a field: what it says, and a code to keep or compare, are read with its name.
  const told=[...dialog.querySelectorAll('form > p.small, form > .hh-code')].slice(0,2);
  for (const el of told) el.id='hh-t'+(++ids);
  if (told.length) dialog.setAttribute('aria-describedby',told.map(el=>el.id).join(' '));
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
function finish(data, path='/') {
  if (leaving || changing) return;
  if (!data.recovery) { leaveHousehold(path); return; }
  conceal();
  // This is already an unlocked session, even before the first library page.
  // Keep the recovery secret out of the device state and browser storage.
  family={device:data.device,me:data.me,shared:data.shared};
  watchSession();
  sheet('Keep your recovery code',details('Save this code somewhere private. You can use it to reset your password without internet access.')+
    `<code class="hh-code">${clean(data.recovery)}</code>`,'I’ve saved it',()=>leaveHousehold(path),{cancel:false});
}

/** In the app these pages have none of its bars: the way to its settings (another server, the library on the device). */
const appSettings = () => typeof window.vestigoApp?.openSettings==='function' ? `<button type="button" class="btn hh-app" data-hh-app>${DEVICE} app settings</button>` : '';
document.addEventListener('click',e=>{ if (e.target.closest('[data-hh-app]')) window.vestigoApp?.openSettings?.(); });

/** The account on the app's More page. Its bars have no room for the avatar the page's own top bar shows. */
export function accountRow() {
  if (!family?.me) return '';
  const m = family.me;
  return `<button class="more-feature hh-account" type="button" data-hh-menu aria-haspopup="dialog">${avatar(m)}<span class="grow"><span class="ttl">${clean(m.name)}</span><span class="sub">${family.multiple ? 'Switch member, lock or sign out' : 'Lock, devices or sign out'}</span></span></button>`;
}

export function profile(compact=false) {
  if (!family?.me) return '';
  const m = family.me;
  return `<button class="hh-profile${compact?' hh-compact':''}" type="button" data-hh-menu aria-haspopup="dialog" aria-label="${clean(m.name)}, account menu">${avatar(m)}${compact?'':`<span>${clean(m.name)}</span>`}</button>`;
}
export async function signOut() {
  return closeScreen('logout');
}
function menu() {
  const me = family.me;
  sheet(me.name,`<div class="hh-stack">${family.multiple ? button('switch','Switch member',true) : ''}
    ${button('lock','Lock')}${button('devices','My devices')}${button('logout','Sign out')}</div>`,'',
  async key => {
    if (key==='devices') {
      try { sessionStorage.setItem('hh-tab','Devices'); } catch { /* private tab */ }
      history.replaceState(null,'','/settings#household');
      location.reload();
    } else return closeScreen(key);
  });
}

// Clear the fragment before the first request. Only the retry closure needs it.
export function takeHouseholdLink() {
  const match=/^#(join|check-household)=([\w-]{24})$/.exec(window.location?.hash || '');
  if (!match) return;
  history.replaceState(null,'','/');
  return match[1]==='join'?{token:match[2]}:{probe:match[2]};
}

export function startHousehold(st,{token,probe}={}) {
  family=st.household;
  if (!family) return false;
  // A successful POST is not proof that this browser kept the session.
  const returning=history.state?.householdUnlocked===true;
  if (returning) history.replaceState(null,'');
  const pending=pendingAction();
  if (pending) { closeScreen(pending); return true; }
  if (probe || token || !family.me || family.unavailable) {
    scrub();
    history.replaceState(null,'','/');
    const host = document.querySelector('#app');
    host.innerHTML = '<main class="login"><div class="card hh-welcome hh-stack"></div></main>';
    const card = host.querySelector('.hh-welcome');
    const page = (title, body, submit, run) => {
      card.innerHTML = `<div class="hh-brand"><img src="/icon.svg" alt="" width="42" height="42"> Vestigo</div><h1 id="hh-title" tabindex="-1">${clean(title)}</h1>
        <form class="hh-stack" aria-labelledby="hh-title">${body}${errorBox}${submit?`<button type="submit" class="btn primary">${clean(submit)}</button>`:''}</form>${appSettings()}`;
      bind(card,run);
      document.title=title+' · Vestigo';
      // A step with nothing to fill in or choose starts at its heading, so its message or code is read first.
      (card.querySelector('input,.hh-picker button') || card.querySelector('h1')).focus();
    };
    if (probe) {
      const done=()=>leaveHousehold('/',false);
      const answer=async ()=>{
        page('Checking connection…','','',()=>{});
        try {
          const {code}=await request('answer-check',{id:probe});
          if (typeof code!=='string' || !/^\d{6}$/.test(code)) throw unavailable();
          page('Connection confirmed',details('Enter this code on the device that started the check.')+
            '<code class="hh-code">'+clean(code)+'</code>'+details('This checks the route to '+location.host+'. It does not sign you in or join a household.'),'Done',done);
        } catch (err) {
          page('Couldn’t confirm this address',details(err.message)+(err.proxySignIn?gatewayLink:'')+button('back','Back to Vestigo'),'Try again',key=>key==='back'?done():answer());
        }
      };
      answer();
      return true;
    }
    if (token) {
      page('Checking invitation…','','',()=>{});
      const inspect = () => request('inspect',{token}).then(({member,kind,household}) => {
        page(kind==='join' ? 'Join this household' : 'Pair this device',
          line(member, member.role+' · '+household+' · '+location.host) + details(notice) +
          (kind==='join' ? secret : '') + device + button('cancel','Cancel'),kind==='join' ? 'Join household' : 'Pair device',
          async (key,_,data) => {
            if (key==='cancel') return leaveHousehold();
            let result;
            try { result=await request('accept',{token,...data}); }
            catch (err) {
              if (err.status!==410) throw err;
              return page('Invitation unavailable',details(err.message),'Back to Vestigo',()=>leaveHousehold());
            }
            if (!result.proof) return finish(result);
            page('Check both devices','<code class="hh-code">'+clean(result.code)+'</code>'+
              details('Compare with the original device. If its code is hidden, open Household → Invitations → Review. Approve only if the codes match.')+button('cancel','Cancel'),
              'Check approval',async key=>{
                if (key==='cancel') return leaveHousehold();
                let claim;
                try { claim=await request('claim',{proof:result.proof}); }
                catch (err) {
                  if (err.status!==410) throw err;
                  return page('Pairing ended',details(err.message),'Back to Vestigo',()=>leaveHousehold());
                }
                if (claim.pending) throw new Error('Waiting for approval on the original device.');
                finish(claim);
              });
          });
      }).catch(err => {
        if (err.offline || err.proxySignIn) page(err.proxySignIn?'Sign in to your gateway':'Server unavailable',
          details(err.message)+(err.proxySignIn?gatewayLink:'')+button('back','Cancel'),'Try again',
          key=>key==='back'?leaveHousehold():inspect());
        else page('Invitation unavailable', details(err.message)+button('back','Back to Vestigo'),'',()=>leaveHousehold());
      });
      inspect();
      return true;
    }
    if (family.unavailable) {
      page('Library unavailable',details('Check the library folder on the server. Your games will stay private while you wait.')+
        button('logout','Sign out'),'Try again',key=>key==='logout'?signOut():location.reload());
      return true;
    }
    function picker() {
      const people=memberLabels(family.people);
      if (!people.length) return unlock();
      const tiles=people.map(p=>{
        const color=colors[p.color];
        const label=p.displayName===p.name?'':'<small>'+color+'</small>';
        return `<button type="button" data-hh="person" data-key="${p.id}" aria-label="${clean(p.name)}, ${color}">
          ${avatar(p)}<span>${clean(p.name)}${label}</span></button>`;
      });
      page('Who’s here?',`<div class="hh-picker">${tiles.join('')}</div>${button('other','Use another account')}`,'',
        (key,id)=>unlock(people.find(p=>p.id===id)));
    }
    // A link opens in the browser, whose sign-in the app can't use.
    function invited() {
      page('Use an invitation','<label class="hh-field">Invitation link<input class="input" name="link" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" maxlength="500" required></label>'+details('Copy the link you were sent, then paste it here.')+button('back','Back'),'Continue',(key,_,data)=>{
        if (key==='back') return picker();
        const found=/(?:^|#join=)([\w-]{24})$/.exec(String(data.link).trim())?.[1];
        if (!found) throw new Error('That isn’t an invitation link. It ends in #join= and a code.');
        leaveHousehold('/#join='+found,false);
      });
    }
    function unlock(person, recover=false, previous=null) {
      const body = (person ? line(person,'') : field('name','Member name','text','',{fill:'username',literal:true})) +
        (recover ? field('code','Recovery code','text','',{literal:true}) + secret + details('Other devices will be signed out and existing API keys revoked.') : field('password','Personal password','password','',{fill:'current-password'})) +
        device + `<div class="hh-actions">${family.people.length ? button('back','Back') : ''}${button('recover',recover?'Use password':'Forgot password?')}</div>
        ${window.vestigoApp && !recover && !person ? button('invited','I have an invitation link') : ''}`;
      page(recover?'Recover access':'Unlock your library',body,recover?'Reset password':'Unlock',async (key,_,data)=>{
        if (key==='back') return picker();
        if (key==='recover') return unlock(person,!recover,{
          name:card.querySelector('[name=name]')?.value, device:card.querySelector('[name=device]').value,
        });
        if (key==='invited') return invited();
        if (recover) {
          data.code=data.code.trim();
          return finish(await request('recover',{id:person?.id,...data}));
        }
        const submit=card.querySelector('button[type=submit]');
        submit.textContent='Unlocking…';
        submit.disabled=true;
        try {
          const result=await request('unlock',{id:person?.id,...data});
          if (!result?.device || !result.me?.id) throw unavailable();
          leaveHousehold('/',true,true);
        } catch (err) {
          // The browser can accept a cookie before losing the response body.
          // Confirm the session once, never replay credentials.
          if (err.offline || err.status===401) {
            const live=await householdStatus().catch(()=>null);
            const me=live?.household?.me;
            if (live?.authenticated && live.household?.device && me?.id) {
              if (person ? me.id===person.id : me.name?.toLowerCase()===data.name.trim().toLowerCase())
                return leaveHousehold('/',true,true);
              throw new Error('Someone else signed in on this device. Reload Vestigo to check who is signed in.');
            }
          }
          throw err;
        } finally {
          if (!leaving) { submit.textContent='Unlock'; submit.disabled=false; }
        }
      });
      // Only carry these two labels between steps for the same person.
      if (previous) {
        if (!person) card.querySelector('[name=name]').value=previous.name;
        card.querySelector('[name=device]').value=previous.device;
        if (person || previous.name?.trim()) card.querySelector(recover?'[name=code]':'[name=password]').focus();
      }
    }
    picker();
    if (returning) card.querySelector('.hh-error').textContent='Your browser didn’t keep the sign-in. Check that cookies are allowed for this server, then unlock again.';
    return true;
  }

  watchSession();
  document.addEventListener('click',e=>{ if(e.target.closest('[data-hh-menu]')) menu(); });
  if (family.me.role==='Child') {
    childHome();
    return true;
  }
  return false;
}

function watchSession() {
  // Avoid showing a previous document from the browser's back-forward cache.
  let previousTitle;
  function cover() {
    previousTitle ??= document.title;
    document.title='Vestigo';
    document.body.style.visibility='hidden';
    document.body.classList.add('hh-covered');
  }
  window.addEventListener('pagehide',cover);
  window.addEventListener('pageshow',e=>{ if(e.persisted) leaveHousehold('/',false); });
  // Each trip to the background invalidates any status read already in flight.
  // A quick return must not wait for or reveal content from an older check.
  let visit=0, checking=null, hiddenAt=0, away=0;
  async function check() {
    if (leaving || changing || checking===visit || document.hidden) return;
    if (family.shared && away>=60000) return closeScreen('lock');
    const started=visit;
    checking=started;
    try {
      const status=await householdStatus();
      if (started!==visit || document.hidden || leaving || changing) return;
      const current=status.household;
      // Ownership can change on another screen while the device stays the
      // same. Rebuild the page before showing controls from the old role.
      if (!status.authenticated || !current?.me?.id || current.unavailable ||
          current.device!==family.device || current.me.id!==family.me.id ||
          current.me.role!==family.me.role) return leaveHousehold('/',false);
      if (current.shared && away>=60000) return closeScreen('lock');
      family=current;
      away=0;
      document.querySelector('#hh-retry')?.remove();
      if (previousTitle!=null) document.title=previousTitle;
      previousTitle=undefined;
      document.body.classList.remove('hh-covered');
      document.body.style.visibility='';
    } catch (err) {
      if (started!==visit || leaving || changing || document.hidden || (previousTitle==null && !err.proxySignIn)) return;
      cover();
      // A modal sheet may already be open. Keep the retry controls above it.
      let retry=document.querySelector('#hh-retry');
      if (!retry) {
        retry=document.createElement('dialog');
        retry.id='hh-retry';
        retry.className='hh-dialog';
        retry.style.visibility='visible';
        retry.setAttribute('aria-labelledby','hh-retry-title');
        retry.oncancel=e=>e.preventDefault();
        retry.onclick=e=>{ if (e.target.closest('[data-hh="retry"]')) check(); };
        document.body.append(retry);
      }
      const reason=err.proxySignIn?'gateway':'offline';
      if (retry.open && retry.dataset.reason===reason) return;
      retry.dataset.reason=reason;
      const title=err.proxySignIn?'Sign in to your gateway':'Server unavailable';
      retry.innerHTML='<div class="hh-stack"><h2 id="hh-retry-title">'+title+'</h2>'+
        (err.proxySignIn?details(err.message)+gatewayLink:details('Reconnect to verify your library.'))+
        button('retry','Try again',true)+'</div>';
      if (!retry.open) retry.showModal();
    }
    finally { if (checking===started) checking=null; }
  }
  function visibility() {
    if (changing || leaving) return;
    if (document.hidden) {
      visit++;
      hiddenAt ||= Date.now();
      cover();
    } else {
      // Time spent waiting for a live check is foreground time. Keep the
      // library covered until that check completes.
      if (hiddenAt) away+=Math.max(0,Date.now()-hiddenAt);
      hiddenAt=0;
      check();
    }
  }
  document.addEventListener('visibilitychange',visibility);
  if (document.hidden) visibility();
  setInterval(check,15000);
}

// The rows of a list share their buttons' names (Manage, Cancel, Log play): each button is described by its row's.
function line(person, sub, actions='') {
  const id='hh-l'+(++ids);
  actions=actions.replaceAll('<button ',`<button aria-describedby="${id}" `);
  return `<div class="hh-line">${person.color!=null ? avatar(person):''}<div class="hh-text"><strong id="${id}">${clean(person.displayName || person.name)}</strong>${sub?details(sub):''}</div>${actions}</div>`;
}
// Display server deadlines in the phone's clock, even if the two disagree.
// Older servers only supplied absolute deadlines. Enforcement is always server-side.
const clockOffset = result => Number.isFinite(result.serverTime) ? Date.now()-result.serverTime : 0;
async function copyLink(dialog) {
  const input=dialog.querySelector('input[readonly]');
  const feedback=dialog.querySelector('[role="status"]');
  const value=input.value;
  try {
    await navigator.clipboard.writeText(value);
    if (value!==input.value) return;
    feedback.textContent='Link copied';
  } catch {
    // Clipboard permission is optional, especially on a local network.
    if (!input.isConnected) return;
    input.focus();
    input.select();
    input.setSelectionRange(0,input.value.length);
    feedback.textContent='Link selected. Choose Copy to share it.';
  }
}
/** The link to whoever it is for, by Messages, Mail or AirDrop. */
async function shareLink(dialog) {
  const text=dialog.querySelector('input[readonly]').value;
  const r=dialog.querySelector('[data-hh="share"]').getBoundingClientRect();
  if (window.vestigoApp?.share) { window.vestigoApp.share({title:'',text,rect:{x:r.left,y:r.top,width:r.width,height:r.height}}); return; }
  await navigator.share({url:text}).catch(()=>{}); // (closed without choosing)
}
function reviewPair(pair,member,refresh) {
  const prompt=sheet('Pair '+pair.label+' with '+member.displayName+'?',
    details('This device can read and change the personal library. Confirm the same code appears on both devices.')+
    '<code class="hh-code">'+clean(pair.code)+'</code>','Codes match',async ()=>{
      await request('approve',{invitation:pair.id,code:pair.code});
      prompt.close();
    },{close:refresh});
}

function invitation(result, refresh, requested) {
  const link = origin=>origin+'/#join='+result.token;
  const alternative = result.checkedAddress && result.checkedAddress!==location.origin;
  const addresses = alternative ? '<label class="hh-field">Invitation address<select class="input" name="route">'+
    '<option value="current">This address · '+clean(location.host)+'</option>'+
    '<option value="checked">Checked · '+clean(new URL(result.checkedAddress).host)+'</option></select></label>':'';
  const url = link(location.origin);
  const until = result.expires+clockOffset(result);
  const dialog = sheet(result.kind==='join'?'Invite a device':'Pair device',
    line(result.member,result.member.role+' · '+result.household+(alternative?'':' · '+location.host))+addresses+details('Open this link on a device that can reach the server. It works once and expires at '+time(until)+'.')+
    `<div class="hh-qr">${qrSvg(url)}</div><label class="hh-field">Private link<input class="input" readonly value="${clean(url)}"></label><div class="row wrap">${button('copy','Copy link')}${window.vestigoApp?.share || navigator.share ? button('share','Share link') : ''}</div><p class="hh-feedback" role="status"></p>`,
    'Done',async key=>{
      if (key==='share') return shareLink(dialog);
      if (key!=='copy') { dialog.close(); return; }
      return copyLink(dialog);
    },{cancel:false,close:refresh});
  const route=dialog.querySelector('[name=route]');
  if (route) route.onchange=()=>{
    const target=link(route.value==='checked'?result.checkedAddress:location.origin);
    dialog.querySelector('input').value=target;
    dialog.querySelector('.hh-qr').innerHTML=qrSvg(target);
    dialog.querySelector('[role="status"]').textContent='Link and QR updated for '+new URL(target).host;
  };
  // Only preselect the address explicitly chosen on the success screen,
  // and only while the server still confirms that exact address.
  if (route && requested===result.checkedAddress) {
    route.value='checked';
    route.onchange();
  }
  let busy=false, ended=false;
  function stop() {
    ended=true;
    clearInterval(poll);
    clearTimeout(expiry);
    document.removeEventListener('visibilitychange',checkLink);
  }
  function finishLink(title,message) {
    if (ended || !dialog.open || !dialog.isConnected) return;
    stop();
    dialog.setAttribute('aria-label',title);
    dialog.querySelector('form').innerHTML=`<h2>${clean(title)}</h2><p role="status">${clean(message)}</p><div class="hh-actions"><button class="btn primary">Done</button></div>`;
    dialog.querySelector('button').focus();
  }
  function expire() {
    finishLink('Link expired',result.kind==='join'?'Create a new invitation in Invitations.':'Choose Pair device again to get a new link.');
  }
  async function checkLink() {
    if (!dialog.open || !dialog.isConnected) { stop(); return; }
    if (Date.now()>=until) { expire(); return; }
    if (busy || document.hidden) return;
    busy=true;
    try {
      const view=await request('view');
      if (ended || !dialog.open || !dialog.isConnected) return;
      if (route?.isConnected && view.access?.address!==result.checkedAddress) {
        if (route.value==='checked') {
          route.value='current';
          route.onchange();
          dialog.querySelector('[role="status"]').textContent='Checked address removed. The link now uses '+location.host+'.';
        }
        route.closest('label')?.remove();
      }
      const pending=view.invitations.find(i=>i.member===result.member.id && i.kind===result.kind);
      if (pending) {
        // Renewing in another tab replaces this person's link. Never
        // display the obsolete QR or act on the newer pairing request.
        if (result.invitation ? pending.id!==result.invitation : pending.expires!==result.expires) {
          finishLink('Link replaced','Use the latest link. This one no longer works.');
        } else if (pending.expires<=view.serverTime) expire();
        else if (pending.code && !document.hidden) {
          const member=memberLabels(view.members).find(m=>m.id===pending.member);
          stop();
          dialog.close();
          if (member && !pending.approved) reviewPair(pending,member,refresh);
        }
        return;
      }
      const member=view.members.find(m=>m.id===result.member.id);
      if (member?.state==='active' && result.kind==='join') {
        const device=view.devices.find(d=>d.member===member.id);
        finishLink('Welcome to the household',member.name+' joined on '+(device?.label||'their device')+'.');
      } else finishLink('Link unavailable','This link is no longer active.');
    } catch { /* another poll can retry, and expiry still works offline */ }
    finally { busy=false; }
  }
  const poll=setInterval(checkLink,2500);
  const expiry=setTimeout(expire,Math.max(0,until-Date.now()));
  document.addEventListener('visibilitychange',checkLink);
  dialog.addEventListener('close',stop,{once:true});
}
// The owner tests a route before choosing it for a specific invitation.
// Only the other phone opens the address, never the server.
function accessGuide(access,refresh,initial='netbird',value='',target) {
  const body=(access.address?'<div class="hh-route"><strong>Checked on this device</strong>'+details(access.address)+button('forget','Forget address')+details('Forgetting removes the link option. It leaves your network and any invitations already sent unchanged.')+'</div>':'')+
    button('skip','I already have an address')+
    '<div class="hh-guide"></div>'+
    '<label class="hh-field">Address to check<input class="input" name="address" type="text" inputmode="url" required autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="270" placeholder="https://games.example.org"></label>'+
    (location.protocol==='https:'?button('here','Use this address'):'')+
    details('Use an HTTPS address you control. This check opens no ports and sends no invitation.');
  const dialog=sheet('Access away from home',body,'Check on phone',async (key,id,data)=>{
    if (key==='skip') {
      const guide=dialog.querySelector('.hh-guide');
      guide.hidden=!guide.hidden;
      dialog.querySelector('[data-hh="skip"]').textContent=guide.hidden?'Show setup options':'I already have an address';
      if (guide.hidden) address.focus();
      else way.focus();
      dialog.scrollTop=0;
      return;
    }
    if (key==='here') { address.value=location.origin; return; }
    if (key==='forget') {
      await request('forget-address');
      dialog.close();
      return refresh();
    }
    const result=await request('start-check',{address:data.address.includes('://')?data.address.trim():'https://'+data.address.trim()});
    if (!dialog.isConnected) return;
    dialog.close();
    phoneCheck(result,refresh,()=>accessGuide(access,refresh,way.value,result.origin,field.value));
  });
  const {way,field}=mountAccessGuide(dialog,access,initial,clean,target);
  const address=dialog.querySelector('[name=address]');
  address.value=value || access.address || (location.protocol==='https:'?location.origin:'');
}

function phoneCheck(result,refresh,back) {
  const url=result.origin+'/#check-household='+result.id;
  const dialog=sheet('Check on phone',details('Turn off Wi-Fi. Keep your private network connected if needed. Scan this code or open the test link on your phone within ten minutes.')+
    '<div class="hh-qr">'+qrSvg(url)+'</div><label class="hh-field">Test link<input class="input" readonly value="'+clean(url)+'"></label>'+
    button('copy','Copy test link')+'<p class="hh-feedback" role="status"></p>'+
    details('Vestigo should show six digits. This check never asks for your Vestigo password.')+
    '<label class="hh-field">Code from phone<input name="code" class="input" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="off" required></label>'+
    '<details class="hh-guide"><summary>Phone can’t connect?</summary>'+details('Check the hostname, certificate, private network and route to this server. If a different app opens, correct the destination. A new check replaces this one.')+'</details>'+
    button('back','Change address'),'Confirm address',async (key,id,data)=>{
      if (key==='copy') return copyLink(dialog);
      if (key==='back') { dialog.close(); back(); return; }
      const saved=await request('finish-check',{id:result.id,code:data.code});
      if (!dialog.isConnected) return;
      dialog.close();
      await refresh();
      sheet('Phone connected',details(saved.address)+details('Your phone reached this server. Invite someone who can use the same address.')+
        button('invite','Invite someone',true)+details('This check grants no membership. This address stays available for 24 hours or until you lock, sign out or restart the server.'),
        'Done',(key,_id,_data,d)=>{
          d.close();
          if (key==='invite') add(refresh,saved.address);
        },{cancel:false});
    });
  dialog.querySelector('input[readonly]').onclick=e=>e.target.select();
}

function add(refresh, requested) {
  const body = `<div class="hh-preview">${avatar({name:'?',color:1})}</div>${field('name','Name')}
    <fieldset class="hh-colors"><legend>Avatar color</legend>${colors.map((c,i)=>`<label class="hh-c${i}"><input type="radio" name="color" aria-label="${c}" value="${i}" ${i===1?'checked':''}></label>`).join('')}</fieldset>
    <label class="hh-field">Role<select name="role" class="input"><option>Member</option><option>Child</option></select></label>
    <label class="hh-field">Where will they sign in?<select name="method" class="input"><option>On this device</option><option>Invite a device</option></select></label>
    ${details('Each person starts with an empty library. Children need an adult to add devices or accounts. Sharing is off for children.')}${details(notice)}`;
  const dialog=sheet('Add member',body,'Continue',async (key,id,data)=>{
    const result=await request('add',data);
    if (data.method==='Invite a device') { dialog.close(); invitation(result,refresh,requested); }
    else {
      return closeScreen('switch','/#join='+result.token);
    }
  });
  if (requested) dialog.querySelector('[name=method]').value='Invite a device';
  dialog.oninput=()=>{
    const form=dialog.querySelector('form');
    dialog.querySelector('.hh-preview').innerHTML=avatar({name:form.elements.namedItem('name').value.trim()||'?',color:form.elements.namedItem('color').value});
  };
}

// A screen reader only reads what changes in a status that was already on the page, and a redraw makes a new one.
const tell = (status,text) => { if (status) setTimeout(()=>{ status.textContent=text; },100); };
/** Focus on a button that a redraw replaces: call the result afterwards to put it on the new one, or on the heading if its row went. */
function heldIn(host) {
  const el=document.activeElement;
  if (!host.contains(el) || !el.dataset.hh) return null;
  const {hh,key}=el.dataset;
  return () => {
    const same=[...host.querySelectorAll('button[data-hh]')].find(b=>b.dataset.hh===hh && b.dataset.key===key);
    const next=same || [...host.querySelectorAll('h1,h2')].find(h=>h.checkVisibility?.() ?? true);
    if (next && next!==same) next.tabIndex=-1;
    next?.focus({preventScroll:true});
  };
}

let showTab = null;
/** Settings search: the tab of the household's card to show. */
export const householdTab = (name) => showTab?.(name);

export function mountHousehold(host, auth, api) {
  if (!host) return;
  if (!family) {
    host.innerHTML=`<div class="card-h"><h2>Household</h2></div>
      <div class="hh-intro"><div class="hh-group">${['A','B','C'].map((name,i)=>avatar({name,color:[0,3,2][i]})).join('')}</div>
      <h3>One home, separate libraries</h3>${details('Keep your games and playtime. Give everyone their own place to track what they play on this server.')}
      ${auth.auth_enabled ? button('setup','Set up household',true) : '<a class="btn primary" href="/settings#security">Set a server password first</a>'}</div>`;
    bind(host,()=>sheet('Keep your library',details('Your games, history, settings and accounts stay with you. Vestigo checks a recovery copy first. Other browsers will need to sign in again.')+
      field('household','Household name')+details('Guests will see this name and '+location.host+' when they join.')+
      field('name','Your name')+field('current','Current server password','password','',{max:1024})+secret+device+details(notice),'Set up household',async (key,id,data)=>{
      finish(await request('setup',data),'/settings#household');
    }));
    return;
  }
  const tabs=['Members','Invitations','Devices','Privacy'];
  let tab='Members';
  try { tab=sessionStorage.getItem('hh-tab') || tab; sessionStorage.removeItem('hh-tab'); } catch { /* optional */ }
  let model;
  showTab = name => { tab=name; if (model) draw(); };
  const person = id => model.members.find(m=>m.id===id);
  async function refresh() {
    try {
      model=await request('view');
      model.offset=clockOffset(model);
      model.members=memberLabels(model.members);
      family.multiple=model.members.filter(m=>m.state==='active').length>1;
      family.shared=model.shared;
      if (host.isConnected) draw();
    } catch(err) {
      host.innerHTML='<div class="hh-stack">'+details(err.message)+button('retry','Try again')+'</div>';
    }
  }
  function exportControls() {
    const items=model.exports || [];
    if (model.me.role==='Owner' && items.length) {
      return '<div class="hh-divider"><h3>Child export requests</h3></div>'+items.map(item=>
        line(person(item.member),item.label+' · '+(item.approved?'Approved':'Waiting')+' · Ends '+time(item.expires+model.offset),
          (item.approved?'':button('approveExport','Approve export',true,item.id))+
          button('cancelExport',item.approved?'Revoke approval':'Decline',false,item.id))).join('');
    }
    if (model.me.role!=='Child') return '';
    const [item]=items;
    const title='<div class="hh-divider"><h3>Export my library</h3></div>';
    if (!item) return title+details('Ask the owner to allow one download here. Approval does not send your file to the owner.')+
      button('requestExport','Request export',true);
    return title+details((item.approved?'Save your games and play history only on a device you trust.':
      'Ask the owner to open Household → Privacy on their device.')+' This request ends at '+time(item.expires+model.offset)+'.')+
      '<div class="hh-actions">'+(item.approved?button('downloadExport','Download my library',true,item.id):button('retry','Check approval',true))+
      button('cancelExport','Cancel export',false,item.id)+'</div>';
  }
  async function downloadExport(id) {
    const stamp=family.device;
    try {
      const response=await fetch('/api/v1/export',{cache:'no-store',redirect:'error',signal:globalThis.AbortSignal?.timeout?.(60000),
        headers:{'X-Vestigo-Device':stamp,'X-Vestigo-Export':id}});
      if (response.status===401) return leaveHousehold();
      if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json') ||
          !response.headers.get('content-disposition')?.startsWith('attachment')) throw new Error();
      const file=await response.blob();
      if (changing || leaving || document.hidden || !host.isConnected || family.device!==stamp) return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(file);
      link.download='vestigo-export.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    } catch {
      await refresh();
      throw new Error('Could not download the library. Check your connection and ask for approval again.');
    }
    await refresh();
  }
  function draw() {
    const at=heldIn(host);
    const owner=model.me.role==='Owner';
    const adult=model.me.role!=='Child';
    let content='';
    if (tab==='Members') {
      content = model.members.map(m=>{
        const self=m.id===model.me.id;
        const actions = self ? '<span class="badge accent">You</span>' :
          owner ? button('manage',m.state==='pending'?'Invitation':'Manage',false,m.id) : '';
        return line(m,m.role+(m.state==='active'?'':' · '+m.state),actions);
      }).join('')+`<div class="hh-actions">${owner ? button('add','Add member',true):''}${family.multiple?button('switch','Switch member'):''}</div>`;
      if (model.consoles.plays.length || model.consoles.sources.some(s=>s.proposed===model.me.id)) {
        content+=button('tab','Review console play',false,'Devices');
      }
      if (model.transfer) content+=details(model.transfer+' would like you to manage this household.')+button('acceptOwner','Accept ownership');
      if (!adult && model.sharedGames.length) content+='<h3>Approved games</h3>'+model.sharedGames.map(g=>
        line({name:g.title},'Approved by the owner',button('save','Add game',true,g.id)+button('decline','Decline',false,g.id))).join('');
      if (adult) content+=`<div class="hh-divider"><h3>Shared games</h3>
        ${details('Share a title or invite someone to confirm a co-op session. Notes, ratings and accounts stay private.')}</div>`+
        model.sharedGames.map(g=>{
          const mine=g.author===model.me.id;
          const text=(mine?'You':person(g.author)?.displayName)+' · '+(g.minutes?g.minutes+' min together'+(g.played?' · '+time(g.played):''):'Title only');
          return line({name:g.title},text,mine ? button('unshare','Unshare',false,g.id) :
            button('save',g.minutes?'Confirm play':'Add game',true,g.id)+(g.minutes?button('decline','Decline',false,g.id):''));
        }).join('') + button('share','Share with household');
    }
    if (tab==='Invitations') {
      content = model.invitations.map(i=>{
        const expired = i.expires+model.offset<=Date.now();
        if (i.code && !expired) return line(person(i.member), i.label+' · '+(i.approved?'Approved':i.code),
          (i.approved?'':button('approve','Review',true,i.id))+button('cancelInvite','Cancel',false,i.id));
        return line(person(i.member), (i.kind==='join'?'Invitation':'Pairing') + (expired?' expired':' · Ends '+time(i.expires+model.offset)),
          (expired && i.kind==='join' ? button('renew','Create new invitation',false,i.member):'')+button('cancelInvite','Cancel',false,i.id));
      }).join('') || details('No pending invitations.');
      if(owner) content+=button('add','Add member',true);
    }
    if (owner && model.access && (tab==='Members' || tab==='Invitations')) {
      content+='<div class="hh-route"><strong>Access away from home</strong>'+details(model.access.address ?
        'Use '+location.host+' or your checked address, '+model.access.address+'.' :
        'Links use '+location.host+'. Someone away from home needs a way to reach this server.')+button('access','Get a link')+'</div>';
    }
    if (tab==='Devices') {
      content=consolePanel(model,person)+(model.consoles.plays.length || model.consoles.sources.length ? '<h3>Signed-in devices</h3>' : '')+model.devices.map(d=>line({name:d.label},person(d.member).displayName+' · '+(d.id===model.device?'This device':time(d.seen)),
        button('revoke',d.id===model.device?'Sign out':'Revoke access',false,d.id))).join('')+
        (adult ? button('pair','Pair device',true) : details('Ask an adult to pair another device.'));
    }
    if (tab==='Privacy') content=`<h3>Your password</h3>${details('Opens your library, and only yours. Forgotten it? Your recovery code sets a new one.')}
      <div class="hh-actions">${button('password','Change password')}${button('code','New recovery code')}</div>
      <h3>Private by default</h3>${details(notice)}
      ${details('Use a shared picker only on a device everyone here can use. It shows names and avatars. Each person must still unlock their library.')}
      <div class="hh-actions">${adult ? button('privacy',model.shared?'Make this device personal':'Use shared picker'):''}${button('lock','Lock')}</div>${exportControls()}`;
    host.innerHTML=`<div class="card-h"><h2>Household</h2><span class="badge accent">${clean(model.me.role)}</span></div>
      <div class="hh-stack">${details(model.household+' · Connected to '+location.host)}</div>
      <div class="hh-tabs" role="group" aria-label="Household sections">${tabs.map(x=>`<button type="button" data-hh="tab" data-key="${x}" aria-pressed="${tab===x}">${x}</button>`).join('')}</div>
      <div class="hh-stack">${content}<span role="status" class="hh-feedback"></span>${errorBox}</div>`;
    at?.();
  }
  function confirm(key,id,title,body,pw=false) {
    const dialog=sheet(title,details(body)+(pw?current:''),title,async (k,_,data)=>{
      await request(key,{id,device:id,...data});
      dialog.close();
      if (key==='acceptOwner' || (key==='revoke' && id===model.device)) leaveHousehold();
      else refresh();
    });
  }
  function manage(m) {
    const actions = m.state==='pending' ? button('renew','Create new invitation') :
      m.state==='archived' ? button('restore','Restore member') :
        (m.state==='paused' ? button('resume','Resume member') : button('pause','Pause member')+
          (m.role==='Child'?button('pair','Pair device'):button('transfer','Transfer ownership')))+button('archive','Remove member');
    const dialog=sheet('Manage member',line(m,m.role)+actions,'',async key=>{
      dialog.close();
      if (key==='renew'||key==='pair') return give(key,m.id);
      const effects={
        pause:['Pause member','Sign out '+m.displayName+' and pause imports. Their history stays here.'],
        resume:['Resume member',m.displayName+' can sign in again. Old devices stay signed out.'],
        transfer:['Transfer ownership',m.displayName+' must accept. Both libraries stay private.',true],
        archive:['Remove member','Ask '+m.displayName+' to export their library first. Access ends and shared items are withdrawn. Their library stays archived here for recovery.',true],
        restore:['Restore member','Restore '+m.displayName+' with no previous device access.'],
      };
      confirm(key,m.id,...effects[key]);
    });
  }
  function say(text) {
    tell(host.querySelector('[role=status]'),text);
  }
  async function give(key,id) {
    const invite=await request(key,{id});
    tab='Invitations';
    invitation(invite,refresh);
  }
  bind(host,async (key,id)=>{
    if (key==='retry') return refresh();
    if (key==='tab') { tab=id; await refresh(); host.querySelector('[aria-pressed="true"]')?.focus(); return; }
    if (key.startsWith('console-')) return consoleDialog(key,id,model,api,refresh);
    if (key==='access') return accessGuide(model.access,refresh);
    if (key==='add') return add(refresh);
    if (key==='manage') return manage(person(id));
    if (key==='requestExport' || key==='cancelExport') { await request(key,{id}); return refresh(); }
    if (key==='approveExport') {
      const item=model.exports.find(x=>x.id===id);
      return confirm(key,id,'Approve export','Allow '+person(item.member).displayName+' to download their own games and play history once on '+item.label+'? The file stays on their device.',true);
    }
    if (key==='downloadExport') return downloadExport(id);
    if (key==='privacy') { await request(key,{shared:!model.shared}); return refresh(); }
    if (key==='lock'||key==='switch') return closeScreen(key);
    if (key==='approve') {
      const pair=model.invitations.find(i=>i.id===id);
      return reviewPair(pair,person(pair.member),refresh);
    }
    if (key==='cancelInvite') { await request('cancel',{invitation:id}); return refresh(); }
    if (key==='pair'||key==='renew') return give(key, id || undefined);
    if (key==='revoke') {
      if (id===model.device) { await signOut(); return; }
      const d=model.devices.find(d=>d.id===id);
      return confirm(key,id,'Revoke access',person(d.member).displayName+' · '+d.label+' · '+time(d.seen)+'. Other devices and saved history stay intact.');
    }
    if (key==='acceptOwner') return confirm(key,id,'Accept ownership','You will manage invitations, devices and members.',true);
    if (key==='share') return share(model,api,refresh);
    if (key==='password') {
      const dialog=sheet('Change password',details('Your other devices are signed out, and tokens that can make changes stop working. This device stays signed in.')+current+
        field('password','New password · 8 or more characters','password')+field('again','New password again','password'),'Change password',async (k,_,{again,...data})=>{
        if (data.password!==again) throw new Error('The new passwords don’t match.');
        const r=await request(key,data);
        dialog.close();
        await refresh();
        say('Password changed.'+(r.tokens_revoked?' Make new tokens for the apps that used one.':''));
      });
      return;
    }
    if (key==='code') {
      const dialog=sheet('New recovery code',details('The code you saved before stops working.')+current,'Show new code',async (k,_,data)=>{
        const {recovery}=await request(key,data);
        dialog.close();
        const shown=sheet('Keep your recovery code',details('Save this code somewhere private. It is shown only once.')+`<code class="hh-code">${clean(recovery)}</code>`,'I’ve saved it',()=>shown.close(),{cancel:false});
      });
      return;
    }
    if (['unshare','save','decline'].includes(key)) {
      await request(key,{offer:id});
      if (model.me.role==='Child' && key==='save') { await childHome(); return; }
      await refresh();
      say(key==='save' ? 'Saved in '+model.me.name+'’s library.' : key==='decline' ? 'Declined. Your history is unchanged.' : 'No longer shared.');
    }
  });
  refresh();
}

async function share(model,api,refresh) {
  const games=(await api('/games/names')).items.sort((a,b)=>a.title.localeCompare(b.title));
  if (!games.length) throw new Error('Add your first game before sharing.');
  const choices=model.members.filter(m=>m.id!==model.me.id && (m.role!=='Child' || model.me.role==='Owner') && m.state==='active');
  const gameList=games.map(g=>`<option value="${g.id}">${clean(g.title)}</option>`).join('');
  const people=choices.map(m=>`<option value="${m.id}">${clean(m.displayName)}${m.role==='Child'?' · approve title only':''}</option>`).join('');
  const dialog=sheet('Share with household',`<label class="hh-field">Game<select class="input" name="game">${gameList}</select></label>
    <label class="hh-field">Who took part?<select class="input" name="recipient"><option value="">Just me · share title only</option>${people}</select></label>
    <div class="hh-sessions"></div>
    <div class="hh-share-preview" role="status" aria-atomic="true">
      <strong class="hh-preview-text"></strong><p class="hh-share-summary"></p>
    </div>${details('Your notes, ratings and accounts stay private.')}`,'Share',async (key,id,data)=>{
    const game=games.find(g=>g.id===Number(data.game));
    const session=sessions.find(s=>s.id===Number(data.session));
    if (data.recipient && !session && choices.find(m=>m.id===data.recipient)?.role!=='Child') throw new Error('Choose a session first.');
    await request('share',{...data,title:game.title,minutes:session?.minutes,played:session?.started_at});
    dialog.close();
    refresh();
  });
  const form=dialog.querySelector('form');
  const box=dialog.querySelector('.hh-sessions');
  const summary=dialog.querySelector('.hh-share-summary');
  const submit=dialog.querySelector('[type=submit]');
  const sessionText=(s,short=false)=>{
    const duration=s.minutes+' min';
    if (!s.started_at) return duration;
    const date=new Date(s.started_at);
    const sameYear=date.getFullYear()===new Date().getFullYear();
    const when=short && sameYear ? date.toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : time(s.started_at);
    return duration+' · '+when;
  };
  let sessions=[], version=0;
  function preview() {
    const person=choices.find(m=>m.id===form.elements.recipient.value);
    const session=sessions.find(s=>s.id===Number(form.elements.session?.value));
    submit.disabled=false;
    if (!person) summary.textContent='All adults in this household can see the title. No playtime is shared.';
    else if (person.role==='Child') summary.textContent='Only '+person.displayName+' can add this title. No playtime is shared.';
    else if (session) summary.textContent='Only '+person.displayName+' will receive this invitation.\n'+sessionText(session);
    else {
      submit.disabled=true;
      summary.textContent='No play sessions to share for this game.';
    }
  }
  async function update() {
    const next=++version;
    const game=games.find(g=>g.id===Number(form.elements.game.value));
    const person=choices.find(m=>m.id===form.elements.recipient.value);
    sessions=[];
    box.replaceChildren();
    dialog.querySelector('.hh-error').textContent='';
    dialog.querySelector('.hh-preview-text').textContent=game.title;
    if (!person || person.role==='Child') return preview();
    submit.disabled=true;
    summary.textContent='Loading sessions…';
    try {
      const rows=await api('/sessions?game_id='+game.id+'&limit=100');
      if (version!==next || !dialog.open) return;
      sessions=rows.items.filter(s=>s.kind==='play' && s.minutes>0);
      if (sessions.length) box.innerHTML=`<label class="hh-field">Co-op session<select name="session" class="input">${sessions.map(s=>`<option value="${s.id}">${clean(sessionText(s,true))}</option>`).join('')}</select></label>`;
      preview();
    } catch {
      if (version!==next || !dialog.open) return;
      summary.textContent='Couldn’t load sessions. Choose another game or try again.';
      box.innerHTML=button('retry','Try again');
      box.querySelector('button').onclick=e=>{ e.stopPropagation(); update(); };
    }
  }
  dialog.onchange=e=>e.target.name==='session'?preview():update();
  update();
}

// Show only actions a child can actually take. The server independently
// enforces the same limits, including direct visits to adult URLs.
async function childHome() {
  const host=document.querySelector('#app');
  const me=family.me;
  history.replaceState(null,'','/');
  const api=async (path, body) => {
    const res=await fetch('/api/v1/'+path.replace(/^\//,''),{
      method:body?'POST':'GET',cache:'no-store',
      headers:{'X-Vestigo-Device':family.device,'Content-Type':'application/json'},
      body:body && JSON.stringify(body),
    });
    if (res.status===401) return leaveHousehold();
    const result=await res.json();
    if (!res.ok) throw new Error(result.error || 'Try again.');
    return result;
  };
  const show=async () => {
    const at=heldIn(host);
    host.innerHTML=`<main class="hh-child hh-stack">
      <div class="hh-line"><div class="hh-brand"><img src="/icon.svg" width="36" height="36" alt=""> Vestigo</div>${profile()}</div>
      <h1>${clean(me.name)}’s games</h1>
      <section class="card hh-stack" id="hh-games"><p role="status">Opening your games…</p></section>
      <section class="card" id="household"></section>${appSettings()}</main>`;
    mountHousehold(host.querySelector('#household'),{},api);
    try {
      const list = await api('games?limit=5000&sort=recent');
      const games=host.querySelector('#hh-games');
      if (!games || !list) return;
      games.innerHTML=(list.items.length?list.items.map(g=>line({name:g.title},g.minutes+' min',button('play','Log play',false,g.id))).join(''):
        details('Ask the owner to approve your first game. It will appear under Household below.'))+errorBox;
      // (not over a sheet or a button used while the list was loading)
      if (document.activeElement===document.body) at?.();
      bind(games,async (key,id)=>{
        const game=list.items.find(g=>g.id===Number(id));
        const dialog=sheet('Log play',line({name:game.title},'For '+me.name)+
          '<label class="hh-field">Minutes played<input class="input" name="minutes" type="number" inputmode="numeric" min="1" max="1440" required></label>',
          'Save play',async (action,_,data)=>{
            await api('sessions',{game_id:game.id,expected_game:{title:game.title},minutes:Number(data.minutes)});
            dialog.close();
            await show();
          });
      });
    } catch (err) {
      const games=host.querySelector('#hh-games');
      if (games) {
        games.innerHTML='<div role="alert">'+details('Library unavailable. Your games are still yours.')+'</div>'+button('retry','Retry');
        bind(games,show);
      }
    }
  };
  await show();
}

function consolePanel(model,person) {
  const {sources,plays}=model.consoles;
  if (!sources.length && !plays.length) return '';
  const me=model.me.id;
  let content='<div class="hh-divider"><h3>Console play</h3>'+
    details('Only the player chooses a game. Time stays out of their library until they confirm it.')+'</div>';
  for (const play of plays) {
    const label=play.player?'Choose game':'Who played?';
    content+=line(play,playWindow(play),button(play.player?'console-save':'console-send',label,true,play.id)+button('console-dismiss','Dismiss',false,play.id));
  }
  if (sources.length) content+='<h3>Future play</h3>';
  for (const s of sources) {
    const mine=s.reporter===me, invited=s.proposed===me;
    const status=invited ? person(s.reporter).displayName+' wants to send you future play for review.' :
      s.proposed ? 'Waiting for '+person(s.proposed).displayName : s.player ? 'For '+person(s.player).displayName : 'Ask each time';
    const actions=invited ? button('console-accept','Accept',true,s.id)+button('console-decline','Decline',false,s.id) :
      mine ? button('console-assign','Change player',false,s.id) : button('console-stop','Stop receiving',false,s.id);
    content+=line(s,status,actions);
  }
  return content;
}
function playWindow(play) {
  return time(play.start)+' · '+Math.round((play.end-play.start)/60000)+' min';
}
async function consoleDialog(key,id,model,api,refresh) {
  const action=key.slice(8);
  const play=model.consoles.plays.find(p=>p.id===id);
  const row=play || model.consoles.sources.find(s=>s.id===id);
  const titles={send:'Who played?',assign:'Change player',decline:'Decline console',accept:'Accept console',
    stop:'Stop receiving play',save:'Choose game',dismiss:'Dismiss play'};
  let submit=titles[action], games=[];
  let body=line(row,play?playWindow(play):'Future play');
  if (action==='send' || action==='assign') {
    const people=model.members.filter(m=>m.state==='active' && (m.role!=='Child' || model.me.role==='Owner'));
    const options=people.map(m=>`<option value="${m.id}">${clean(m.name)} · ${colors[m.color]}${m.id===model.me.id?' (you)':''}</option>`).join('');
    const choice=play?'':'<option value="ask">Ask each time</option>';
    body+=`<label class="hh-field">Player<select class="input" name="player" required><option value="">Choose a player</option>${choice}${options}</select></label>`+
      details(play?'The player sees the console name, time and duration. They choose the game and confirm the play.':
        'This changes future play only. Another member must accept. Until then, new play waits here for you to assign.');
    submit=play?'Send for review':'Save assignment';
  } else if (action==='save') {
    games=(await api('/games/names')).items;
    if (!games.length) throw new Error('Add a game to your library first. Your console time will wait here.');
    body+=`<label class="hh-field">Game<select class="input" name="game" required><option value="">Choose your game</option>${games.map(g=>`<option value="${g.id}">${clean(g.title)}</option>`).join('')}</select></label>`+
      details('Only '+model.me.name+'’s playtime will change. The title stays private.');
    submit='Confirm play';
  } else {
    body+=details(action==='dismiss'?'Remove this suggestion without adding time to a library.':
      action==='accept'?'Future sessions will come to you for review. Each one needs your confirmation.':'Future sessions will wait for another player. Your saved play stays here.');
  }
  sheet(titles[action],body,submit,async (_,__,data,dialog)=>{
    await request(key,{id,version:row.version,player:data.player==='ask'?null:data.player,
      game:data.game,title:games.find(g=>g.id===Number(data.game))?.title});
    dialog.close();
    if (model.me.role==='Child' && action==='save') return childHome();
    await refresh();
    tell(document.querySelector('#household .hh-feedback'),({save:'Play saved.',send:'Sent for review.',dismiss:'Play dismissed.',assign:'Assignment updated.'})[action] || 'Future play updated.');
  });
}
