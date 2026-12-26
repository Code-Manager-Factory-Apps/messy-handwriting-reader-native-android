import { copyFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const root = new URL('../dist/', import.meta.url).pathname;
const files = [];

async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await visit(path);
    else if (entry.isFile() && entry.name !== 'offline-assets.json') {
      files.push(`./${relative(root, path).split(sep).join('/')}`);
    }
  }
}

await visit(root);
if (!files.includes('./index.html')) throw new Error('dist/index.html is required');
await copyFile(new URL('../src/offline/service-worker.js', import.meta.url), join(root, 'service-worker.js'));
files.push('./service-worker.js');
files.unshift('./');
await writeFile(join(root, 'offline-assets.json'), `${JSON.stringify(files.sort(), null, 2)}\n`);
console.log(`Wrote offline asset list for ${files.length} files`);
