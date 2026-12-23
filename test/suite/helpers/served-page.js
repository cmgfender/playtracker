// The page as the server sends it: public/index.html with every script and style named by its content.
import fs from 'node:fs';
import path from 'node:path';
import { versionedPage } from '../../../src/server.js';

const PUBLIC = path.resolve(import.meta.dirname, '../../../public');

export function servedPage() {
  const names = fs.readdirSync(PUBLIC, { recursive: true }).map((n) => `/${n.split(path.sep).join('/')}`).filter((n) => /\.(js|css)$/.test(n)).sort();
  const read = (n) => fs.readFileSync(path.join(PUBLIC, n), 'utf8');
  return versionedPage(read('index.html'), Object.fromEntries(names.map((n) => [n, read(n)]))).html;
}
