// The line you paste on a PC to set up Vestigo's helper there. It fetches the script, makes sure it is the very one
// this Vestigo has (`sums`: the SHA-256 of each), and only then runs it with this PC's own key.
const ps = (s) => `'${String(s).replace(/'/g, "''")}'`; // (a quoted text in PowerShell holds nothing that runs)
const sh = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

export const PC_LINE = {
  windows: ({ at, key, sums, folder, share }) => `$v = irm ${ps(`${at}/helper/windows.ps1`)}; if ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($v))).Replace('-', '') -eq ${ps(sums.windows)}) { & ([scriptblock]::Create($v)) ${ps(at)} ${ps(key)}${share ? ` -Share ${ps(share)}` : ''}${folder ? ` -Folder ${ps(folder)}` : ''} } else { 'This is not the script your Vestigo has, so nothing was run.' }`,
  linux: ({ at, key, sums, share }) => `v=$(mktemp) && curl -fsSL ${sh(`${at}/helper/launchers.py`)} -o "$v" && echo "${sums.linux}  $v" | sha256sum -c --quiet && python3 -I "$v" ${sh(at)} ${sh(key)}${share ? ' ' + sh('--share=' + share) : ''}; rm -f "$v"`,
};
