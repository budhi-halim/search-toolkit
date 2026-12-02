/** Follow-up for the single long JS setup pause in the mixed-mode stress run. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const args=process.argv.slice(2),arg=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const baseline=arg('--baseline'),candidate=arg('--candidate'),out=arg('--out','studies/round3/logical-latency-diagnostic.json');
if(!baseline||!candidate)throw new Error('Pass frozen --baseline and --candidate paths.');
const {createSearch:createBefore}=await import(pathToFileURL(path.join(baseline,'src/index.js')));
const {createSearch:createAfter}=await import(pathToFileURL(path.join(candidate,'src/index.js')));
const {buildCatalog,benchmarkQueries}=await import(pathToFileURL(path.join(baseline,'src/catalog.js')));
const settings={layout:'records',size:20000},data=buildCatalog(settings),queries=benchmarkQueries({...settings,items:data.items});
const before=await createBefore(data.items,{...data.options,wasmBytes:await fs.readFile(arg('--baseline-wasm',path.join(baseline,'prebuilt/search.wasm')))}),after=await createAfter(data.items,{...data.options,wasmBytes:await fs.readFile(path.join(candidate,'prebuilt/search.wasm'))});
const observations={before:[],after:[]};
const summary=values=>{const meanMs=values.reduce((a,b)=>a+b,0)/values.length,ordered=[...values].sort((a,b)=>a-b);return{samples:values.length,meanMs,stdMs:Math.sqrt(values.reduce((sum,v)=>sum+(v-meanMs)**2,0)/(values.length-1)),medianMs:ordered[Math.floor(ordered.length/2)],p95Ms:ordered[Math.ceil(ordered.length*.95)-1],maxMs:ordered.at(-1)};};
try{
  for(const q of queries.slice(0,6)){before.logical(q,{includeItem:false});after.logical(q,{includeItem:false});}
  globalThis.gc?.();
  for(let round=0;round<3;round++)for(let i=0;i<queries.length;i++){
    const pair={};for(const name of (round+i)%2?['before','after']:['after','before']){
      const engine=name==='before'?before:after,start=performance.now(),result=engine.logical(queries[i],{includeItem:false}),elapsedMs=performance.now()-start;
      pair[name]=result;observations[name].push({round:round+1,queryIndex:i,query:queries[i],elapsedMs,queryPrepareMs:result.timings.queryPrepareMs,nativeMs:result.timings.nativeMs});
    }
    assert.deepEqual(pair.before.matches,pair.after.matches);
  }
  const report={date:new Date().toISOString(),settings,baseline,candidate,comparisons:180,
    method:'The same60 frozen stress queries,3 rounds, logical mode only, paired alternating version order. One explicit GC occurs before timed samples; none occurs intentionally between searches. Both indexes remain resident. This follow-up isolates exact matching from the fuzzy-work allocation stream; it supplements rather than replaces the full original timings.',
    originalObservation:'The full mixed-mode run had one139.479ms logical call,134.874ms of it in JS setup. Native time on that call was4.338ms. There is no GC trace proving the cause; a runtime/allocator pause is an inference.',observations};
  for(const name of ['before','after'])report[name]={search:summary(observations[name].map(row=>row.elapsedMs)),queryPreparation:summary(observations[name].map(row=>row.queryPrepareMs)),native:summary(observations[name].map(row=>row.nativeMs))};
  await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({saved:out,comparisons:report.comparisons,before:report.before,after:report.after}));
}finally{before.dispose();after.dispose();}
