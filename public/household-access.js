// Only this browser renders setup instructions. Nothing connects to a provider
// until the owner follows its documentation link or sets up a route themselves.
const groups = [
  ['browser','Browser only','Friends open a link and sign in. No network app on their phone.'],
  ['private','Private network','Everyone connects to your private network first.'],
  ['proxy','My proxy','For an existing HTTPS proxy. Protect the host before adding the route.'],
];

function recipes(host,port) {
  const lan='http://'+host+':'+port;
  return {
    netbird:{
      group:'browser',name:'NetBird · Web sign-in',guide:'https://docs.netbird.io/manage/reverse-proxy/authentication',
      steps:['Connect the server as a NetBird peer. In Reverse Proxy, add an HTTP service and choose a hostname.',
        'Add Target → Peer. Choose the server, HTTP and port '+port+'.',
        'In Authentication, require SSO and restrict access to the people you invite. Save and copy the HTTPS address.'],
      copy:['Target port',port],
    },
    cloudflare:{
      group:'browser',name:'Cloudflare Tunnel',guide:'https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/',
      steps:['Pick a name on your domain. In Zero Trust → Access, add a self-hosted application for that name. Allow only invited email addresses.',
        'In Networking → Tunnels, connect a tunnel on the server. Add a published application with the same hostname.',
        'Choose HTTP and use the destination below. Check that a private browser window asks for Access sign-in before Vestigo opens.'],
      copy:['Service URL',lan],hint:'Use a named tunnel. A temporary public URL would expose the whole app.',
    },
    pangolin:{
      group:'browser',name:'Pangolin',guide:'https://docs.pangolin.net/manage/resources/understanding-resources',
      steps:['Connect a site that can reach this server. Open Resources and create a public HTTPS resource with its own hostname.',
        'Choose that site and the HTTP target below. Leave the path at /.',
        'Require authentication. Grant only your household users or role access, then copy the resource address.'],
      copy:['Site target',lan],
    },
    ngrok:{
      group:'browser',name:'ngrok',guide:'https://ngrok.com/docs/gateway/examples/oauth-protection',
      steps:['Install the agent on the server and sign in. Open the OAuth guide below.',
        'Save the email allowlist example as vestigo.yml. Replace the example addresses with the people you allow. Keep the deny rule.',
        'Run this with the policy file in the current folder. Use the HTTPS forwarding address while the agent is running.'],
      copy:['On the server','ngrok http '+port+' --traffic-policy-file vestigo.yml'],
    },
    tailscale:{
      group:'private',name:'Tailscale · Unraid',guide:'https://docs.unraid.net/unraid-os/system-administration/secure-your-server/tailscale/',
      steps:['In Unraid → Docker, edit Vestigo. Enable Use Tailscale and give this container its own name.',
        'Set Tailscale Serve to Serve and Tailscale Serve Port to 7720. Apply. Approve the container from the sign-in link in its log.',
        'Share only this machine with each person. Have them connect Tailscale on their phone. Use the container’s HTTPS address ending in .ts.net.'],
      copy:['Container port','7720'],hint:'Serve stays private. Funnel would put the entire app on the public internet.',
    },
    serve:{
      group:'private',name:'Tailscale · Host',guide:'https://tailscale.com/docs/solutions/host-private-server-docker',
      steps:['On the machine running Tailscale, check that Vestigo answers on 127.0.0.1:'+port+'.',
        'Run the command below on that machine. Follow the HTTPS approval link if one appears.',
        'Give the intended people access to this service. Connect the phone to Tailscale and use the HTTPS address printed by Serve.'],
      copy:['On the server','tailscale serve --bg '+port],hint:'Use this only on a machine with a free Serve root. Check existing routes with tailscale serve status first.',
    },
    birdonly:{
      group:'private',name:'NetBird · Private',guide:'https://docs.netbird.io/manage/reverse-proxy/authentication',
      steps:['Use a proxy cluster that supports NetBird-Only Access. Add the server and phones as peers.',
        'Create an HTTP reverse proxy service. Add the server peer as the target and use port '+port+'.',
        'In Authentication, select NetBird-Only Access. Choose the group for approved phones and users. Connect NetBird before opening the HTTPS address.'],
      copy:['Target port',port],
    },
    wireguard:{
      group:'private',name:'WireGuard · Unraid',guide:'https://docs.unraid.net/unraid-os/manual/security/vpn/',
      steps:['On Unraid, open VPN Manager. Use a separate peer for each phone. Keep its configuration private.',
        'Limit the routes and firewall to the Vestigo host and port. Avoid giving guests access to the whole LAN.',
        'Import the peer in WireGuard and connect on mobile data. If the LAN address works, use the existing invitation. Check a private HTTPS name below if you use one.'],
      copy:['Try inside the VPN',lan],
    },
    twingate:{
      group:'private',name:'Twingate',guide:'https://www.twingate.com/docs/resource-aliases',
      steps:['Place a Connector on a network that reaches Vestigo.',
        'Create a Resource for just this hostname. Limit TCP to the web port and grant it to a dedicated group.',
        'Have members sign in to the Twingate client. Use the private address. For HTTPS, the name must match your certificate.'],
      copy:['Resource host',host],
    },
    zerotier:{
      group:'private',name:'ZeroTier',guide:'https://docs.zerotier.com/start/',
      steps:['Create a private network. Join the server and phone with the network ID. Approve each device separately.',
        'Restrict traffic to Vestigo’s web port. Use the server’s managed address from the phone.',
        'Open Vestigo over this network to invite from that address, or check a private HTTPS hostname below.'],
      copy:['Server port',port],
    },
    npm:{
      group:'proxy',name:'Nginx Proxy Manager',guide:'https://nginxproxymanager.com/',
      steps:['Create an Access List for the people or networks you trust. Add a Proxy Host for a dedicated domain.',
        'Select HTTP. Set Forward Hostname / IP to '+host+' and Forward Port to '+port+'. Apply your Access List.',
        'Choose a valid certificate, enable Force SSL and save. Check the address in a signed-out browser.'],
      copy:['Forward hostname / IP',host],
    },
    caddy:{
      group:'proxy',name:'Caddy',guide:'https://caddyserver.com/docs/caddyfile/directives/reverse_proxy',
      steps:['Use a dedicated site with a valid certificate. Require sign-in or private network access first.',
        'In the protected site block, put this line after the access rule. Preserve the original Host.',
        'Validate the configuration, reload Caddy and test the HTTPS hostname.'],
      copy:['In the protected site','reverse_proxy '+host+':'+port],
    },
    nginx:{
      group:'proxy',name:'NGINX / SWAG',guide:'https://nginx.org/en/docs/http/ngx_http_proxy_module.html',
      steps:['Choose a dedicated HTTPS server block. In SWAG, use a subdomain configuration under nginx/proxy-confs.',
        'Protect the whole host. Add these directives inside the protected location / block, retaining the access rules.',
        'Test and reload the proxy. Check the public hostname without signing in first.'],
      copy:['Inside location /','proxy_pass '+lan+';\nproxy_set_header Host $http_host;\nproxy_set_header X-Forwarded-Proto $scheme;\nproxy_set_header X-Forwarded-For $remote_addr;'],
    },
    traefik:{
      group:'proxy',name:'Traefik',guide:'https://doc.traefik.io/traefik/reference/dynamic-configuration/docker/',
      steps:['Put Vestigo and Traefik on the same Docker network. Use a dedicated HTTPS router with a Host rule.',
        'Attach your access middleware before routing traffic. Use vestigo as the service and keep passHostHeader enabled.',
        'Set the internal port with this label. Apply your container changes and test the hostname.'],
      copy:['Container label','traefik.http.services.vestigo.loadbalancer.server.port=7720'],
    },
  };
}

// The public host may already be a proxy. Never suggest it as an upstream
// or paste arbitrary input into a command or configuration fragment.
// Accept only an HTTP origin with an explicit host port. Values here go
// into examples the owner may paste in a terminal or a proxy configuration.
function destination(value) {
  const match=/^(?:http:\/\/)?([a-z0-9.-]+):(\d{1,5})\/?$/i.exec(value.trim());
  if (!match || +match[2]<1 || +match[2]>65535) return null;
  const host=match[1].toLowerCase();
  if (host.length>253 || host.split('.').some(s=>!s || s.length>63 || s.startsWith('-') || s.endsWith('-'))) return null;
  try {
    if (new URL('http://'+host).hostname!==host || /(^|\.)localhost$|^(127\.|0\.)/.test(host)) return null;
  } catch { return null; }
  return {host,port:String(+match[2])};
}

export function mountAccessGuide(dialog,access,initial,clean,previous) {
  const root=dialog.querySelector('.hh-guide');
  const local=location.protocol==='http:' && !['localhost','127.0.0.1','0.0.0.0'].includes(location.hostname)
    && /^(?:[\w-]+|[\w.-]+\.(?:lan|local|home\.arpa)|10\.[\d.]+|192\.168\.[\d.]+|172\.(?:1[6-9]|2\d|3[01])\.[\d.]+)$/i.test(location.hostname);
  const suggested=local ? location.hostname+':'+(location.port || '80') : '';
  const ways=recipes('tower','7720');
  root.innerHTML='<div class="hh-paths" role="group" aria-label="How will they connect?">'+groups.map(([key,title])=>
    '<button type="button" data-route="'+key+'">'+title+'</button>').join('')+'</div>'+
    '<p class="small muted" data-intro></p><label class="hh-field">Set up with<select class="input" name="way"></select></label>'+
    '<div class="hh-target"><label class="hh-field">Server and port<input name="destination" class="input" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="tower:7720" maxlength="268" aria-describedby="hh-target-help"></label>'+
    '<p id="hh-target-help" class="small muted">Use the server name or LAN IP and the host port from Unraid → Docker → Vestigo → Edit → WebUI Port.</p></div>'+
    '<div class="hh-recipe"></div>';
  const field=root.querySelector('[name=destination]');
  field.value=previous ?? suggested;
  field.addEventListener('keydown',e=>{ if (e.key==='Enter') { e.preventDefault(); field.blur(); } });
  const way=root.querySelector('[name=way]');
  const snippet=(label,value)=>'<div class="hh-snippet"><div><strong>'+clean(label)+'</strong>'+
    '<button type="button" class="btn" data-copy-setting aria-label="Copy '+clean(label)+'">Copy</button></div>'+
    '<code tabindex="0">'+clean(value)+'</code><span role="status" class="hh-feedback"></span></div>';
  const show=()=>{
    const fixed=['tailscale','traefik'].includes(way.value);
    field.closest('.hh-target').hidden=fixed;
    const input=destination(field.value);
    const item=input ? recipes(input.host,input.port)[way.value] : ways[way.value];
    const example=!fixed && !input;
    field.setAttribute('aria-invalid',String(example && !!field.value));
    const caution=item.group==='private'?'':'This route reaches the whole app. Keep access restricted. Never forward the app port through your router.';
    root.querySelector('.hh-recipe').innerHTML=
      '<p data-provider>'+clean(item.name)+'</p><ol>'+item.steps.map(s=>'<li>'+clean(s)+'</li>').join('')+'</ol>'+
      (example ? '<p class="hh-route small" role="status">'+
        (field.value?'Enter a server and port like tower:7720. Leave out passwords and paths.':'These steps use tower:7720 as an example. Enter your server and port above to get copyable settings.')+'</p>' :
        snippet(...item.copy))+
      (item.hint?'<p class="small muted">'+clean(item.hint)+'</p>':'')+
      (caution?'<p class="small muted">'+caution+'</p>':'')+
      '<a class="link" href="'+clean(item.guide)+'" rel="noreferrer noopener" target="_blank">Open '+clean(item.name.split(' · ')[0])+' guide ↗</a>'+
      '<details><summary>Server and container settings</summary>'+
      '<p class="small muted">Use the LAN address and the port mapped to 7720. On the same Docker network, use the container name and internal port 7720. Avoid localhost across containers.</p>'+
      '<p class="small muted">In Unraid → Docker → Vestigo → Edit, expand the advanced settings. Check Secure cookie and Trust proxy before adding new variables. Apply to restart. Confirm HTTPS works at home first.</p>'+
      snippet('Secure cookies · '+(access.secureCookie?'On':'Off'),'VESTIGO_SECURE_COOKIE=true')+
      '<p class="small muted">Requires HTTPS for sign-in, including at home.</p>'+
      snippet('Trust proxy · '+(access.trustProxy?'On':'Off'),'VESTIGO_TRUST_PROXY=true')+
      '<p class="small muted">Only enable when a trusted proxy sets the visitor address and clients cannot bypass it. Otherwise leave off.</p></details>';
  };
  const choose=(group,key)=>{
    for (const b of root.querySelectorAll('[data-route]')) b.setAttribute('aria-pressed',String(b.dataset.route===group));
    root.querySelector('[data-intro]').textContent=groups.find(g=>g[0]===group)[2];
    way.replaceChildren(...Object.entries(ways).filter(([,v])=>v.group===group).map(([k,v])=>new Option(v.name,k)));
    if (key) way.value=key;
    show();
  };
  way.onchange=show;
  field.addEventListener('input',show);
  root.addEventListener('click',async e=>{
    const group=e.target.closest('[data-route]')?.dataset.route;
    if (group) { choose(group); return; }
    const box=e.target.closest('[data-copy-setting]')?.closest('.hh-snippet');
    if (!box) return;
    const code=box.querySelector('code'), status=box.querySelector('[role=status]');
    try {
      await navigator.clipboard.writeText(code.textContent);
      status.textContent='Copied';
    } catch {
      code.focus();
      window.getSelection()?.selectAllChildren(code);
      status.textContent='Selected. Choose Copy.';
    }
  });
  choose(ways[initial].group,initial);
  return {way,field};
}
