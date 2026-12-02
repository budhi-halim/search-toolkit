import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await fs.readFile(new URL('package.json', root)));
const provenance = JSON.parse(await fs.readFile(new URL('prebuilt/build-info.json', root)));
const hash = data => createHash('sha256').update(data).digest('hex');
for (const [file, expected] of Object.entries({...provenance.sourceHashes, 'prebuilt/search.wasm':provenance.wasmSha256})) {
  if (hash(await fs.readFile(new URL(file, root))) !== expected) throw Error('Provenance mismatch: ' + file);
}
const source = await fs.readFile(new URL('src/index.js', root),'utf8');
if (!source.includes(`VERSION = '${manifest.version}'`)) throw Error('Package/API version mismatch');
for (const file of ['src/input-policy.js','src/index.js','prebuilt/search.wasm','LICENSE','site/style.css','site/design.css','site/toolkit.css','site/catalog.js','site/theme.js','assets/backdrop.svg','index.html','app.js','ui-worker.js']) {
  const original = await fs.readFile(new URL(file, root));
  const built = await fs.readFile(new URL('dist/'+file, root));
  if (!original.equals(built)) throw Error('Stale build: ' + file);
}
const run = args => {
  const result = spawnSync(args[0],args.slice(1),{cwd:root,stdio:'inherit'});
  if (result.status !== 0) throw Error('Verification failed: ' + args.join(' '));
};
run([process.execPath,'--test']);
run([process.execPath,'scripts/legacy-contract.mjs']);
const python = process.env.SEARCH_TOOLKIT_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
run([python,'-m','unittest','discover','-s','python/tests']);
run([python,'python/tests/parity.py']);
console.log('Search Toolkit: source/binary provenance, build, JavaScript, language contract and Python checks passed.');
