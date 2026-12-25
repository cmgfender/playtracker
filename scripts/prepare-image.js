// Run while the image is built (Dockerfile): work every server would otherwise do again at each start,
// seconds of it on a slow machine. Two steps, since only the second depends on the processor:
//   node scripts/prepare-image.js files packed
//     The files of public/ compressed, as well as they can be, under the names src/server.js looks for in
//     packed/. And src/ rewritten WHERE IT STANDS, to take less memory: only ever for the image's copy.
//   NODE_COMPILE_CACHE=... node --expose-gc scripts/prepare-image.js code
//     The code compiled by Node, kept in that folder. It opens a sample library and asks for the main pages,
//     so what they run is in it too. (Node looks it up by its own version and flags: with others, or
//     without the folder, it compiles as it always did.)
import fs from 'node:fs';
import { flushCompileCache } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const PAGES = ['summary', 'summary/brief', 'accounts', 'settings', 'games', 'games/1', 'games/1/stats', 'sessions', 'stats/timeline', 'stats/milestones',
  'stats/records', 'stats/findings', 'stats/heatmap', 'legends', 'franchises', 'suggest', 'showcase', 'health'];

// One character outside Latin-1 (a curly quote, an arrow in a comment) makes V8 hold the whole file at two
// bytes a character, for as long as the server runs. In the image's own copy they are written as \u
// escapes, which mean the same in a string, a template and a regular expression.
function slimSource() {
  const src = fileURLToPath(new URL('../src', import.meta.url));
  for (const name of /** @type {string[]} */ (fs.readdirSync(src, { recursive: true }))) {
    if (!name.endsWith('.js')) continue;
    const file = path.join(src, name); const text = fs.readFileSync(file, 'utf8');
    // eslint-disable-next-line no-control-regex
    if (/\\[^\x00-\xff]|String\.raw`[^`]*[^\x00-\xff]/.test(text)) throw new Error(`${name}: an escaped character, or String.raw, would change its meaning`);
    // eslint-disable-next-line no-control-regex
    fs.writeFileSync(file, text.replace(/[^\x00-\xff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
  }
}

async function packFiles(out) {
  const { packedName } = await import('../src/server.js');
  fs.mkdirSync(out, { recursive: true });
  const pub = fileURLToPath(new URL('../public', import.meta.url));
  let files = 0; let before = 0; let after = 0;
  for (const name of /** @type {string[]} */ (fs.readdirSync(pub, { recursive: true }))) {
    if (!/\.(html|js|css|json|webmanifest|svg|txt)$/.test(name)) continue;
    const raw = fs.readFileSync(path.join(pub, name));
    const gz = zlib.gzipSync(raw, { level: 9 });
    fs.writeFileSync(path.join(out, packedName(raw, 'gz')), gz);
    fs.writeFileSync(path.join(out, packedName(raw, 'br')), zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }));
    files++; before += raw.length; after += gz.length;
  }
  console.log(`Compressed ${files} files: ${Math.round(before / 1024)} KB, ${Math.round(after / 1024)} KB as gzip`);
}

async function compile() {
  const { openDb } = await import('../src/db.js');
  const { seedDemo } = await import('../src/demo.js');
  const { createApp } = await import('../src/server.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vestigo-image-'));
  try {
    const dbFile = path.join(dir, 'sample.db');
    const sample = openDb(dbFile);
    seedDemo(sample);
    sample.close();
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { server, close } = createApp({ dbFile, password: '', log: quiet, scheduler: false, answersFile: path.join(dir, 'answers') });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(undefined)); });
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    for (const page of PAGES) {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/${page}`);
      await res.arrayBuffer();
      // (a page that moved would quietly stop being prepared)
      if (!res.ok) throw new Error(`/api/v1/${page} answered ${res.status}`);
    }
    server.closeAllConnections();
    close();
    flushCompileCache();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const [step, out] = process.argv.slice(2);
if (step === 'files' && out) { await packFiles(out); slimSource(); } else if (step === 'code') await compile();
else throw new Error('prepare-image.js files <folder>, or prepare-image.js code');
process.exit(0);
