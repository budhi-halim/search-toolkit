/** Small, score-preserving native experiment. No fixture/model tuning. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createSearch} from '../src/index.js';

const args=process.argv.slice(2),read=(name,fallback)=>{const at=args.indexOf(name);return at<0?fallback:args[at+1];};
const baseline=path.resolve(read('--baseline','/workspace/scratch/c5a1cc86b1b2/unified-round1-baseline'));
const out=read('--out','studies/native-memory-experiment.json');
const rounds=Number(read('--rounds',2));
const {createSearch:createBefore}=await import(pathToFileURL(path.join(baseline,'src/index.js')));
const {buildCatalog,benchmarkQueries}=await import(pathToFileURL(path.join(baseline,'src/catalog.js')));
const report={date:new Date().toISOString(),description:'ABI6 removes redundant fast-mode scan arrays and caches only reusable components, with separate scoring profiles. Same frozen 0.5.2 preparation/model in both engines.',baseline,rounds,hashes:{},cases:[]};
for(const [label,file]of [['beforeWasm',path.join(baseline,'prebuilt/search.wasm')],['afterWasm',new URL('../prebuilt/search.wasm',import.meta.url)],['beforeModel',path.join(baseline,'src/vendor/nearfind.js')],['afterModel',new URL('../src/vendor/nearfind.js',import.meta.url)]])report.hashes[label]=createHash('sha256').update(await fs.readFile(file)).digest('hex');
if(report.hashes.beforeModel!==report.hashes.afterModel)throw new Error('This native-only experiment requires identical frozen scoring/preparation sources.');
const summary=a=>{const mean=a.reduce((s,x)=>s+x,0)/a.length,order=[...a].sort((x,y)=>x-y);return{samples:a.length,meanMs:mean,stdMs:Math.sqrt(a.reduce((s,x)=>s+(x-mean)**2,0)/(a.length-1)),medianMs:order[Math.floor(a.length/2)],p95Ms:order[Math.ceil(a.length*.95)-1]};};
for(const config of [{layout:'records',size:500},{layout:'mixed',size:20000}]){
 const {items,options}=buildCatalog(config),queries=benchmarkQueries({...config,items}),row={...config,queries:queries.length,rounds,parityComparisons:0};
 let start=performance.now();const before=await createBefore(items,{...options,memory:'fast'});row.before={preparationMs:performance.now()-start,memoryAfterPreparation:before.metadata.memory};
 start=performance.now();const after=await createSearch(items,{...options,memory:'fast'});row.after={preparationMs:performance.now()-start,memoryAfterPreparation:after.metadata.memory};
 const timings={before:[],after:[]},native={before:[],after:[]};
 try{
  for(const q of queries.slice(0,6)){before.combined(q,{includeItem:false});after.combined(q,{includeItem:false});}
  for(let round=0;round<rounds;round++)for(let i=0;i<queries.length;i++){
   const result={};for(const name of (i+round)%2?['after','before']:['before','after']){
    const engine=name==='before'?before:after,t=performance.now();result[name]=engine.combined(queries[i],{includeItem:false});timings[name].push(performance.now()-t);native[name].push(result[name].timings.nativeMs??0);
   }
   assert.equal(result.before.status,result.after.status,queries[i]);assert.deepEqual(result.before.matches,result.after.matches,queries[i]);row.parityComparisons++;
  }
  for(const [name,engine]of [['before',before],['after',after]]){row[name].search=summary(timings[name]);row[name].native=summary(native[name]);row[name].memoryAfterSearch=engine.metadata.memory;}
 }finally{before.dispose();after.dispose();}
 report.cases.push(row);console.log(JSON.stringify(row));
}
report.notes='Interleaved paired queries and exact result/score equality. Descriptive timing across diverse queries, not a statistical-significance claim. Other work may share this host; final isolated benchmarks remain necessary.';
await fs.writeFile(out,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({saved:out,parityComparisons:report.cases.reduce((n,c)=>n+c.parityComparisons,0)}));
