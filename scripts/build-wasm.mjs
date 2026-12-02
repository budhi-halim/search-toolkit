import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const candidates=[process.env.SEARCH_TOOLKIT_RUSTC,process.env.UNIFIED_RUSTC,'rustc','/tmp/phrase-search-rustup/toolchains/stable-x86_64-unknown-linux-gnu/bin/rustc'].filter(Boolean);
let rustc,version;
for(const candidate of candidates){const result=spawnSync(candidate,['--version'],{encoding:'utf8'});if(result.status===0){rustc=candidate;version=result.stdout.trim();break;}}
if(!rustc)throw new Error('Rust compiler unavailable. Install Rust and run rustup target add wasm32-unknown-unknown. SEARCH_TOOLKIT_RUSTC can point to a compiler explicitly.');
const flags=['--remap-path-prefix',root+'=/search-toolkit','--crate-name','unified_search_native','--crate-type','cdylib','--target','wasm32-unknown-unknown','--edition','2021',
  '-C','opt-level=3','-C','lto=fat','-C','codegen-units=1','-C','panic=abort','-C','strip=symbols','-C','target-feature=-simd128','-C','link-arg=-zstack-size=1048576'];
await fs.mkdir(path.join(root,'prebuilt'),{recursive:true});
const output=path.join(root,'prebuilt/search.wasm');
const built=spawnSync(rustc,[path.join(root,'rust/lib.rs'),...flags,'-o',output],{cwd:root,encoding:'utf8'});
if(built.stdout)process.stdout.write(built.stdout);if(built.stderr)process.stderr.write(built.stderr);
if(built.status!==0)throw new Error('Rust/WASM build failed. Ensure the wasm32-unknown-unknown target is installed.');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex'),binary=await fs.readFile(output);
if(!WebAssembly.validate(binary))throw new Error('The compiled WASM binary failed validation.');
const files=['rust/lib.rs','rust/nearfind.rs','src/core.js','src/engine.js','src/vendor/nearfind.js'];
const sourceHashes=Object.fromEntries(await Promise.all(files.map(async file=>[file,sha(await fs.readFile(path.join(root,file)))])));
const nearfindVersion=(await fs.readFile(path.join(root,'src/vendor/nearfind.js'),'utf8')).match(/export const VERSION\s*=\s*['"]([^'"]+)['"]/)?.[1]??'unknown';
const info={schema:1,abiVersion:2,nearfindAbiVersion:6,builtAt:new Date().toISOString(),rustcVersion:version,target:'wasm32-unknown-unknown',flags,sourceHashes,
  nearfindVersion,sharedPrepSourceSha256:sourceHashes['src/vendor/nearfind.js'],coreBridgeSha256:sourceHashes['src/core.js'],
  wasmSha256:sha(binary),wasmBytes:binary.length,features:'Portable baseline target; SIMD disabled. No external Rust crates. Native ranking preserves literal-placement evidence. Native memory omits redundant trie-mode scan data, stores one policy-selected exact string, and caches only reusable component tokens. Exact and logical matching retain the established contiguous scan and field policies; an experimental extra index was rejected after a mixed-logical performance regression. JavaScript uses bounded second-use clause-preparation caching, with no search-result cache. Reorder records include substring boundary flags.'};
await fs.writeFile(path.join(root,'prebuilt/build-info.json'),JSON.stringify(info,null,2)+'\n');
console.log(JSON.stringify({built:'prebuilt/search.wasm',bytes:binary.length,rustc:version,metadata:'prebuilt/build-info.json'}));
