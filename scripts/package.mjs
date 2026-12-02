import fs from 'node:fs/promises';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'dist');
await fs.mkdir(output, { recursive: true });
const table = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
async function walk(relative) {
  const full = path.join(root, relative);
  const stat = await fs.stat(full);
  if (!stat.isDirectory()) return [relative];
  const result = [];
  for (const name of (await fs.readdir(full)).sort()) {
    if (/\.(so|pyd|dll|dylib)$/.test(name)) continue;
    if (name.endsWith('.gz.parts')) continue;
    if (['target', 'node_modules', '.git', '.preview', 'qa', '__pycache__', 'build', 'dist', 'search_toolkit.egg-info', 'budhi_search_toolkit.egg-info'].includes(name)) continue;
    // Large raw observations remain separate downloadable Site assets. The
    // source bundle contains their generator, protocol and summary reports.
    if ((relative === 'studies' || relative.startsWith(`studies${path.sep}`)) && name.endsWith('.observations.json.gz')) continue;
    result.push(...await walk(path.join(relative, name)));
  }
  return result;
}
async function zip(filename, entries) {
  const local = [], central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name.replaceAll(path.sep, '/'));
    const bytes = entry.data ?? await fs.readFile(path.join(root, entry.path));
    const checksum = crc32(bytes), packed = deflateRawSync(bytes, { level: 6 });
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0x5d7b, 12); head.writeUInt32LE(checksum, 14);
    head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(bytes.length, 22); head.writeUInt16LE(name.length, 26);
    local.push(head, name, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x800, 8); dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(0x5d7b, 14); dir.writeUInt32LE(checksum, 16);
    dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(bytes.length, 24); dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    central.push(dir, name); offset += head.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  await fs.writeFile(path.join(output, filename), Buffer.concat([...local, directory, end]));
}
const libraryFiles = ['src/index.js','src/input-policy.js','src/core.js','src/engine.js','src/query.js','src/documents.js','src/client.js','src/search-worker.js','src/scheduler.js','src/vendor/nearfind.js','prebuilt/search.wasm','prebuilt/build-info.json','docs/API.md','docs/LANGUAGE.md','docs/IMPLEMENTATION.md'];
const libraryEntries=[];
for(const file of libraryFiles) { try { await fs.access(path.join(root,file)); libraryEntries.push({name:file,path:file}); } catch {} }
for (const file of ['README.md','LICENSE','NOTICE.txt', ...await walk('docs')]) if (!libraryEntries.some(entry=>entry.name===file)) libraryEntries.push({name:file,path:file});
const projectPackage = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
libraryEntries.push({name:'package.json',data:Buffer.from(JSON.stringify({name:projectPackage.name,version:projectPackage.version,type:'module',license:'MIT',engines:projectPackage.engines,exports:projectPackage.exports,description:projectPackage.description,sideEffects:false},null,2)+'\n')});
await zip('search-toolkit-library.zip',libraryEntries);
const sources=[];
for(const file of ['README.md','LICENSE','NOTICE.txt','CHANGELOG.md','CONTRIBUTING.md','package.json','.github','site','python','examples','index.html','app.js','assets','ui-worker.js','src','rust','prebuilt','tests','scripts','docs','studies','vendor']) {
  try { sources.push(...await walk(file)); } catch {}
}
await zip('search-toolkit-source.zip',sources.map(file=>({name:file,path:file})));
await zip('search-toolkit-python.zip', (await walk('python')).map(file=>({name:file.replace(/^python[\\/]/,''),path:file})));
console.log(JSON.stringify({downloads:['search-toolkit-library.zip','search-toolkit-source.zip','search-toolkit-python.zip']}));
