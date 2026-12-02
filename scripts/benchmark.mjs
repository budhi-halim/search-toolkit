import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {createSearch} from '../src/index.js';
import {buildCatalog,benchmarkQueries} from '../src/catalog.js';
import Fuse from '../vendor/fuse-7.5.0.js';
import MiniSearch from '../vendor/minisearch-7.2.0.js';
const args=process.argv.slice(2),arg=(name,fallback)=>{const at=args.indexOf(name);return at<0?fallback:args[at+1];};
const rounds=Number(arg('--rounds',3)),oneSize=arg('--size',null),oneLayout=arg('--layout',null),out=arg('--out','studies/benchmark.json');
const skipBaselines=args.includes('--skip-baselines');
const plans=oneSize?[{layout:oneLayout??'mixed',size:Number(oneSize)}]:[{layout:'mixed',size:500},{layout:'mixed',size:20000},{layout:'records',size:500}];
const bytes=await fs.readFile(new URL('../prebuilt/search.wasm',import.meta.url)).catch(async()=>fs.readFile(new URL('../prebuilt/unified-search.wasm',import.meta.url)));
const sourceHashes={};for(const file of ['src/core.js','src/vendor/nearfind.js','src/query.js','src/catalog.js','prebuilt/search.wasm'])sourceHashes[file]=crypto.createHash('sha256').update(await fs.readFile(new URL('../'+file,import.meta.url))).digest('hex');
const stats=a=>{const n=a.length,mean=a.reduce((s,x)=>s+x,0)/n,ordered=[...a].sort((x,y)=>x-y);return {samples:n,meanMs:mean,stdMs:Math.sqrt(a.reduce((s,x)=>s+(x-mean)**2,0)/(n-1)),medianMs:ordered[Math.floor(n/2)],p95Ms:ordered[Math.ceil(n*.95)-1],minMs:ordered[0],maxMs:ordered[n-1]};};
const benchmarks=[];
for(const plan of plans){
 const {items,options}=buildCatalog(plan),queries=benchmarkQueries({...plan,items});
 const memory=arg('--memory','fast');
 const started=performance.now(),engine=await createSearch(items,{...options,wasmBytes:bytes,memory}),preparationMs=performance.now()-started;
 const memoryAfterPreparation=engine.metadata.memory;
 console.log(JSON.stringify({phase:'prepared',layout:plan.layout,size:plan.size,values:engine.metadata.searchableValues,preparationMs,rounds}));
 const modes=['nearfind','logical','combined'],samples=Object.fromEntries(modes.map(m=>[m,[]])),plainSamples=Object.fromEntries(modes.map(m=>[m,[]])),advancedSamples=Object.fromEntries(modes.map(m=>[m,[]])),native=Object.fromEntries(modes.map(m=>[m,[]])),prep=Object.fromEntries(modes.map(m=>[m,[]])),counts=Object.fromEntries(modes.map(m=>[m,[]])),observations=[];
 // Warm each path, then interleave modes and rotate order to reduce order bias.
 for(const m of modes)for(const q of queries.slice(0,6))engine[m](q,{includeItem:false});
 for(let r=0;r<rounds;r++)for(let j=0;j<queries.length;j++)for(let k=0;k<modes.length;k++){
  const m=modes[(r+j+k)%modes.length],t=performance.now(),result=engine[m](queries[j],{includeItem:false});
  const elapsed=performance.now()-t;samples[m].push(elapsed);(j<30?plainSamples:advancedSamples)[m].push(elapsed);native[m].push(result.timings.nativeMs??0);prep[m].push(result.timings.queryPrepareMs??0);counts[m].push(result.matches.length);
  observations.push({round:r+1,queryIndex:j,query:queries[j],cohort:j<30?'ordinary':'operators',mode:m,elapsedMs:elapsed,nativeMs:result.timings.nativeMs??0,queryPrepareMs:result.timings.queryPrepareMs??0,returned:result.matches.length,status:result.status});
  if(k===modes.length-1&&j===queries.length-1)console.log(JSON.stringify({phase:'round-complete',round:r+1,rounds,layout:plan.layout,size:plan.size}));
 }
 const metadata=engine.metadata,memoryBytes=engine.memoryBytes;engine.dispose();
 let baselines={measured:false,reason:plan.layout==='records'&&plan.size===20000?'The 20,000-record / nearly 240,000-field stress case measures our modes only. Flattened-record comparators have different semantics and already have ordinary mixed-list and 500-record timing references.':'Comparator timing omitted for this supplementary run; use the current fast-mode ordinary-text timing references.'};
 if(!skipBaselines){
  const plain=queries.slice(0,30),docs=items.map((x,i)=>({id:String(x.id??i),text:plan.layout==='records'?Object.keys(x).filter(key=>options.fields?.some(f=>f.key===key&&f.searchable!==false&&f.match!=='disabled')).map(key=>x[key]).join(' '):x.text??x}));
  const fs0=performance.now(),fuse=new Fuse(docs,{keys:['text'],includeScore:true,threshold:0.4,ignoreLocation:true}),fusePreparationMs=performance.now()-fs0;
  const ms0=performance.now(),mini=new MiniSearch({fields:['text'],storeFields:['text']}),miniConstructMs=performance.now()-ms0;const ms1=performance.now();mini.addAll(docs);const miniPreparationMs=miniConstructMs+performance.now()-ms1;
  const baselineSamples={Fuse:[],MiniSearch:[]};
  for(const q of plain.slice(0,6)){fuse.search(q);mini.search(q,{fuzzy:0.2,prefix:true,combineWith:'AND'});}
  for(let r=0;r<rounds;r++)for(const q of plain){let t=performance.now();fuse.search(q);baselineSamples.Fuse.push(performance.now()-t);t=performance.now();mini.search(q,{fuzzy:0.2,prefix:true,combineWith:'AND'});baselineSamples.MiniSearch.push(performance.now()-t);}
  baselines={measured:true,cohort:'First 30 ordinary-text queries only. These libraries do not implement the custom grammar or exact-field policy; this is a timing reference, not a feature-equivalent contest.',queries:30,Fuse:{version:'7.5.0',preparationMs:fusePreparationMs,...stats(baselineSamples.Fuse)},MiniSearch:{version:'7.2.0',preparationMs:miniPreparationMs,...stats(baselineSamples.MiniSearch)}};
 }
 const result={...plan,memory,queryCount:queries.length,rounds,preparationMs,memoryAfterPreparation,metadata,memoryBytes,modes:modes.map(mode=>({mode,...stats(samples[mode]),plain:stats(plainSamples[mode]),advanced:stats(advancedSamples[mode]),rustMeanMs:stats(native[mode]).meanMs,queryPrepareMeanMs:stats(prep[mode]).meanMs,meanReturned:counts[mode].reduce((s,x)=>s+x,0)/counts[mode].length})),
  baselines,observations};
 benchmarks.push(result);console.log(JSON.stringify(result,null,2));
}
const report={version:1,date:new Date().toISOString(),runtime:process.version,platform:`${process.platform}/${process.arch}`,sourceHashes,clock:'performance.now',memory:'WASM committed linear-memory bytes are high-water allocated pages; metadata separately records native payloads and retained typed arrays. JavaScript strings, Maps, object overhead and original records are not measured.',timing:'End-to-end synchronous API call including compile, eligibility, shared JS query preparation, native execution, final result copy/IDs; no rendered DOM and no result cache. Preparation includes normalization, index construction, module compilation/instantiation and catalog upload from preloaded WASM bytes; excludes network fetch. Descriptive query variation; no claim of statistical significance.',benchmarks};
await fs.writeFile(out,JSON.stringify(report,null,2));
