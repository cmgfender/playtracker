// The line you paste on a PC to set up Vestigo's helper there. It fetches the script, makes sure it is the very one
// this Vestigo has (`sums`: the SHA-256 of each), and only then runs it with this PC's own key.
const ps = (s) => `'${String(s).replace(/'/g, "''")}'`; // (a quoted text in PowerShell holds nothing that runs)
const sh = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

export const PC_LINE = {
  windows: ({ at, key, sums, folder, share }) => `$v = irm ${ps(`${at}/helper/windows.ps1`)}; if ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($v))).Replace('-', '') -eq ${ps(sums.windows)}) { & ([scriptblock]::Create($v)) ${ps(at)} ${ps(key)}${share ? ` -Share ${ps(share)}` : ''}${folder ? ` -Folder ${ps(folder)}` : ''} } else { 'This is not the script your Vestigo has, so nothing was run.' }`,
  linux: ({ at, key, sums, share }) => `v=$(mktemp) && curl -fsSL ${sh(`${at}/helper/launchers.py`)} -o "$v" && echo "${sums.linux}  $v" | sha256sum -c --quiet && python3 -I "$v" ${sh(at)} ${sh(key)}${share ? ' ' + sh('--share=' + share) : ''}; rm -f "$v"`,
};

// The Windows download is identical for everyone. These private details travel only
// through the setup prompt. The origin is the server the gaming PC actually opened.
export function windowsSetupCode({ at, key, sums, share, folder = '' }) {
  const server = new URL(at);
  if (!['http:', 'https:'].includes(server.protocol) || server.origin !== at) throw new Error('Open Vestigo at its server address.');
  return 'VestigoPC1.' + btoa(JSON.stringify({ server: at, token: key, hash: sums.windows, share, folder: encodeURIComponent(folder) }));
}

export function localPcAddress(host) {
  return /^(localhost\.?|127(?:\.\d+){3}|0\.0\.0\.0|\[::1?\])$/i.test(host);
}
