/** Score-preserving optimization experiment. No search-result cache is used. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const args=process.argv.slice(2),read=(name,fallback)=>{const at=args.indexOf(name);return at<0?fallback:args[at+1];};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const baseline=read('--baseline'),candidate=path.resolve(read('--candidate',root));
if(!baseline)throw new Error('Pass --baseline with a frozen source directory using the same scorer.');
const samples=Number(read('--samples',50)),output=path.resolve(read('--out',path.join(root,'studies/round3-speed.json')));
if(!Number.isSafeInteger(samples)||samples<10)throw new RangeError('Use at least 10 samples.');
const configurations=read('--cases','mixed:500,mixed:20000,records:500').split(',').map(value=>{const[layout,size]=value.split(':');return{layout,size:Number(size)};});
const phases=read('--phases','native,cold,reuse,exact').split(',');
const importAt=(base,name)=>import(pathToFileURL(path.join(base,name)));
const {createSearch:createBefore}=await importAt(path.resolve(baseline),'src/index.js');
const {createSearch:createAfter}=await importAt(candidate,'src/index.js');
const {buildCatalog}=await importAt(path.resolve(baseline),'src/catalog.js');
const beforeBytes=await fs.readFile(read('--baseline-wasm',path.join(baseline,'prebuilt/search.wasm'))),afterBytes=await fs.readFile(path.join(candidate,'prebuilt/search.wasm'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const beforeModel=sha(await fs.readFile(path.join(baseline,'src/vendor/nearfind.js'))),afterModel=sha(await fs.readFile(path.join(candidate,'src/vendor/nearfind.js')));
assert.equal(beforeModel,afterModel,'Native/cache experiment requires identical frozen scoring/preparation sources.');
const report={date:new Date().toISOString(),baseline:path.resolve(baseline),candidate,samples,hashes:{beforeWasm:sha(beforeBytes),afterWasm:sha(afterBytes),scorer:beforeModel},
  method:'Paired, interleaved searches; order alternates. Native optimization uses cache disabled in both builds. Cold tests use previously unseen complete leaf strings; typing tests retain a shared NOT clause while the positive text changes. All scored memberships are compared exactly. No result cache.',cases:[]};
const summary=values=>{const mean=values.reduce((s,x)=>s+x,0)/values.length,order=[...values].sort((a,b)=>a-b);return{samples:values.length,meanMs:mean,stdMs:Math.sqrt(values.reduce((s,x)=>s+(x-mean)**2,0)/(values.length-1)),medianMs:order[Math.floor(order.length/2)],p95Ms:order[Math.ceil(order.length*.95)-1]};};
const valuesOf=({items,options})=>options.layout==='records'?items.flatMap(item=>['description','name','email','url','phone','address','filepath','amount','note'].map(key=>item[key]).filter(Boolean)):items.map(item=>item.text);
function uniqueQueries(data,count){
  const values=valuesOf(data),chosen=new Set();
  for(let offset=0;chosen.size<count&&offset<values.length*2;offset++){
    let value=String(values[(offset*137+11)%values.length]);
    if(/(?:^|\s)(?:AND|OR|NOT)(?:$|\s)/u.test(value))continue;
    const mid=Math.floor(value.length/2);
    if(offset%2===0&&value.length>8)value=value.slice(0,mid)+value.slice(mid+1);
    chosen.add(value);
  }
  if(chosen.size<count)throw new Error('Catalog did not provide enough distinct query leaves.');
  return[...chosen].slice(0,count);
}
function typingQueries(data,count){
  const values=valuesOf(data),chosen=new Set();
  for(const value of values){
    if(/(?:^|\s)(?:AND|OR|NOT)(?:$|\s)/u.test(value))continue;
    for(let end=3;end<=Math.min(value.length,24);end++){
      const prefix=value.slice(0,end).trim();if(prefix.length<3)continue;
      chosen.add(`${prefix} NOT archived`);if(chosen.size===count)return[...chosen];
    }
  }
  throw new Error('Not enough typing trace inputs.');
}
function compactResult(result){return{status:result.status,matches:result.matches.map(({index,score,id})=>({index,score,id}))};}
async function make(create,data,wasmBytes,cacheBytes){
  const started=performance.now(),engine=await create(data.items,{...data.options,wasmBytes,memory:'fast',includeItem:false,maxPreparedQueryCacheBytes:cacheBytes});
  return{engine,preparationMs:performance.now()-started,memoryAfterPreparation:engine.metadata.memory};
}
function paired(label,left,right,queries,mode='combined'){
  const all={label,mode,queries:[...queries],comparisons:0,left:{},right:{}},timings={left:[],right:[]},prep={left:[],right:[]},native={left:[],right:[]};
  for(let i=0;i<queries.length;i++){
    const results={};
    for(const name of i%2?['right','left']:['left','right']){
      const engine=name==='left'?left:right,start=performance.now();
      results[name]=engine[mode](queries[i],{includeItem:false});
      timings[name].push(performance.now()-start);prep[name].push(results[name].timings.queryPrepareMs??0);native[name].push(results[name].timings.nativeMs??0);
    }
    assert.deepEqual(compactResult(results.left),compactResult(results.right),`${label}: ${queries[i]}`);all.comparisons++;
  }
  for(const[name,engine]of [['left',left],['right',right]])all[name]={search:summary(timings[name]),queryPreparation:summary(prep[name]),native:summary(native[name]),memoryAfterSearch:engine.metadata.memory,preparedQueryCache:engine.metadata.preparedQueryCache??null};
  console.log(JSON.stringify({label,left:all.left.search,right:all.right.search,comparisons:all.comparisons}));return all;
}
for(const config of configurations){
  const data=buildCatalog(config),cold=uniqueQueries(data,samples),typing=typingQueries(data,samples),entry={...config,phases:[]};
  const off=await make(createAfter,data,afterBytes,0);entry.currentOffPreparation=off;
  // Keep snapshots, never engine objects, in the report.
  entry.currentOffPreparation={preparationMs:off.preparationMs,memoryAfterPreparation:off.memoryAfterPreparation};
  try{
    if(phases.includes('native')){
      const before=await make(createBefore,data,beforeBytes,0);entry.beforePreparation={preparationMs:before.preparationMs,memoryAfterPreparation:before.memoryAfterPreparation};
      try{
        for(const query of ['warming unique stage one','warming unique stage two','warming unique stage three']){before.engine.combined(query);off.engine.combined(query);}
        entry.phases.push(paired('native-no-cache',before.engine,off.engine,cold));
        entry.phases.push(paired('logical-no-cache',before.engine,off.engine,cold,'logical'));
      }finally{before.engine.dispose();}
    }
    if(phases.includes('cold')||phases.includes('reuse')){
      const enabled=await make(createAfter,data,afterBytes,4*1024*1024);entry.cachePreparation={preparationMs:enabled.preparationMs,memoryAfterPreparation:enabled.memoryAfterPreparation};
      try{
        for(const query of ['warming unique stage one','warming unique stage two','warming unique stage three']){off.engine.combined(query);enabled.engine.combined(query);}
        if(phases.includes('cold'))entry.phases.push(paired('cold-preparation-cache-off-vs-on',off.engine,enabled.engine,cold));
        if(phases.includes('reuse'))entry.phases.push(paired('changing-positive-shared-negative-cache-off-vs-on',off.engine,enabled.engine,typing));
      }finally{enabled.engine.dispose();}
    }
  }finally{off.engine.dispose();}
  if(phases.includes('exact')){
    const items=Array.from({length:config.size},(_,i)=>({id:String(i),text:`REF-${String(i*7919+17).padStart(12,'0')}/AbC`})),exact={items,options:{match:'exact'}};
    const before=await make(createBefore,exact,beforeBytes,0),after=await make(createAfter,exact,afterBytes,0);
    try{
      const queries=Array.from({length:samples},(_,i)=>items[(i*137+11)%items.length].text);
      for(const query of queries.slice(0,5)){before.engine.combined(query);after.engine.combined(query);}
      entry.phases.push(paired('whole-field-index-no-cache',before.engine,after.engine,queries));
    }finally{before.engine.dispose();after.engine.dispose();}
  }
  report.cases.push(entry);await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');globalThis.gc?.();
}
report.notes='These are descriptive paired timing samples, not a claim of statistical significance or independent user observations. Preparation is a single observed build per engine; WASM committed memory is an allocation high-water mark. The caller can explicitly disable prepared-clause caching.';
await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({saved:output,parityComparisons:report.cases.reduce((sum,row)=>sum+row.phases.reduce((n,phase)=>n+phase.comparisons,0),0)}));
