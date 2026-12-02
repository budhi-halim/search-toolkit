/** Frozen before/after runtime benchmark; results are never cached. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import Fuse from '../vendor/fuse-7.5.0.js';
import MiniSearch from '../vendor/minisearch-7.2.0.js';

const args=process.argv.slice(2),arg=(name,fallback)=>{const at=args.indexOf(name);return at<0?fallback:args[at+1];};
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const baseline=arg('--baseline'),candidate=arg('--candidate'),out=path.resolve(arg('--out',path.join(root,'studies/round3/performance.json')));
if(!baseline||!candidate)throw new Error('Pass frozen --baseline and --candidate directories.');
const plans=arg('--cases','fast:mixed:500,fast:mixed:20000,fast:records:500,fast:records:20000,compact:mixed:20000').split(',').map(text=>{const[memory,layout,size]=text.split(':');return{memory,layout,size:Number(size)};});
const rounds=Number(arg('--rounds',3)),stressRounds=Number(arg('--stress-rounds',1)),skipComparators=args.includes('--skip-comparators');
if(!Number.isSafeInteger(rounds)||rounds<1||!Number.isSafeInteger(stressRounds)||stressRounds<1)throw new RangeError('rounds and stress-rounds must be positive integers.');
const beforeRoot=path.resolve(baseline),afterRoot=path.resolve(candidate),modes=['nearfind','logical','combined'];
const {createSearch:createBefore}=await import(pathToFileURL(path.join(beforeRoot,'src/index.js')));
const {createSearch:createAfter}=await import(pathToFileURL(path.join(afterRoot,'src/index.js')));
const {buildCatalog,benchmarkQueries}=await import(pathToFileURL(path.join(beforeRoot,'src/catalog.js')));
const beforeBinary=arg('--baseline-wasm',path.join(beforeRoot,'prebuilt/search.wasm'));
const beforeBytes=await fs.readFile(beforeBinary),afterBytes=await fs.readFile(path.join(afterRoot,'prebuilt/search.wasm'));
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const files=['src/core.js','src/vendor/nearfind.js','src/query.js','src/catalog.js','prebuilt/search.wasm'];
const hashes=async base=>Object.fromEntries(await Promise.all(files.map(async file=>[file,hash(await fs.readFile(path.join(base,file)))])));
const [beforeHashes,afterHashes]=await Promise.all([hashes(beforeRoot),hashes(afterRoot)]);
assert.equal(beforeHashes['src/catalog.js'],afterHashes['src/catalog.js'],'Benchmark catalog generation must remain unchanged.');
const stats=values=>{const mean=values.reduce((a,b)=>a+b,0)/values.length,ordered=[...values].sort((a,b)=>a-b);return{samples:values.length,meanMs:mean,stdMs:Math.sqrt(values.reduce((sum,value)=>sum+(value-mean)**2,0)/(values.length-1)),medianMs:ordered[Math.floor(ordered.length/2)],p95Ms:ordered[Math.ceil(ordered.length*.95)-1],minMs:ordered[0],maxMs:ordered.at(-1)};};
const report={version:3,date:new Date().toISOString(),runtime:process.version,platform:`${process.platform}/${process.arch}`,baseline:beforeRoot,candidate:afterRoot,
  sourceHashes:afterHashes,beforeSourceHashes:beforeHashes,effectiveBeforeWasm:{path:path.resolve(beforeBinary),sha256:hash(beforeBytes)},clock:'performance.now',benchmarks:[],beforeBenchmarks:[],comparison:[],
  runtimeDecision:'The bounded second-use preparation cache is retained. The exact-field index experiment was discarded because it slowed common logical searches; its measurements remain archived. The final runtime preserves the established native exact/logical scan.',
  samplingNote:'60 fixed query strings. Normal cohorts use3 rounds (180 calls per mode);20,000-record stress uses1 round (60 calls per mode). Baselines use the same first30 ordinary-text queries,3 rounds normally and2 rounds for the stress case (60 calls).',
  comparisonNote:'Before and after execute in alternating order for each query and mode. Modes rotate. Outputs are fully returned with no result limit and no search-result cache. The final bounded second-use preparation cache remains enabled as a library default. Mean and sample standard deviation describe variation across queries and runs; they are not confidence intervals or a claim of statistical significance.',
  timing:'Synchronous public API time includes parsing, eligibility, JS query preparation/upload, native evaluation/sort, result copy and IDs. Preparation includes copied catalog/normalization/index/build/module instantiation/upload from preloaded WASM, but no network or rendering. Query setup and native time are separately recorded.',
  memoryNote:'WASM committed memory is a page-allocation high-water mark. Native payload and retained JS typed arrays are also reported. Prepared-clause arrays are included in retained JS typed arrays; cache budget bytes additionally include bounded key/history allowances, so do not add that counter again. Original objects, engine-specific JS object/Map overhead, temporary allocations and rendering are excluded. Concurrent refresh can temporarily retain two indexes.'};
report.beforeAfter=report.comparison;
const save=async()=>{await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify(report,null,2)+'\n');};
const comparatorReports=new Map();
const reuseComparators=arg('--reuse-comparators',null);
if(reuseComparators){
  const raw=await fs.readFile(reuseComparators),source=JSON.parse(raw);
  assert.equal(source.sourceHashes['src/catalog.js'],afterHashes['src/catalog.js'],'Comparator reuse requires identical catalog generation.');
  for(const row of source.benchmarks)if(row.baselines?.measured)comparatorReports.set(`${row.layout}:${row.size}`,{...row.baselines,sourceReport:path.basename(reuseComparators)});
  report.comparatorProvenance={sourceReport:path.basename(reuseComparators),sha256:hash(raw),date:source.date,
    reason:'Reuse the original measured Fuse7.5.0 and MiniSearch7.2.0 samples after a native-only correction. Their code, options, data and30 ordinary query strings are unchanged. Raw samples are retained in the source report; no comparator rerun was necessary.'};
}
for(const plan of plans){
  const data=buildCatalog(plan),queries=benchmarkQueries({...plan,items:data.items}),runRounds=plan.layout==='records'&&plan.size===20000?stressRounds:rounds;
  const engines={},results={};
  for(const name of ['before','after']){
    const start=performance.now(),engine=await(name==='before'?createBefore:createAfter)(data.items,{...data.options,memory:plan.memory,wasmBytes:name==='before'?beforeBytes:afterBytes,includeItem:false});
    engines[name]=engine;results[name]={...plan,queryCount:queries.length,rounds:runRounds,preparationMs:performance.now()-start,memoryAfterPreparation:engine.metadata.memory,observations:[]};
    console.log(JSON.stringify({phase:'prepared',name,...plan,values:engine.metadata.searchableValues,preparationMs:results[name].preparationMs}));
  }
  try{
    for(const mode of modes)for(const query of queries.slice(0,6))for(const name of ['before','after'])engines[name][mode](query,{includeItem:false});
    for(let round=0;round<runRounds;round++)for(let queryIndex=0;queryIndex<queries.length;queryIndex++){
      for(let at=0;at<modes.length;at++){
        const mode=modes[(round+queryIndex+at)%modes.length],pairs={};
        for(const name of (round+queryIndex+at)%2?['after','before']:['before','after']){
          const start=performance.now(),result=engines[name][mode](queries[queryIndex],{includeItem:false}),elapsedMs=performance.now()-start;
          results[name].observations.push({round:round+1,queryIndex,query:queries[queryIndex],cohort:queryIndex<30?'ordinary':'operators',mode,elapsedMs,nativeMs:result.timings.nativeMs??0,queryPrepareMs:result.timings.queryPrepareMs??0,returned:result.matches.length,status:result.status});
          assert.equal(result.status,'valid',`${name}/${mode}/${queries[queryIndex]}`);pairs[name]=result;
        }
        // Ranking changes intentionally affect fuzzy scores. Exact logical
        // membership and ordering must still match the frozen baseline.
        if(mode==='logical')assert.deepEqual(pairs.before.matches,pairs.after.matches);
      }
      if((queryIndex+1)%15===0)console.log(JSON.stringify({phase:'search-progress',...plan,round:round+1,query:queryIndex+1,queries:queries.length}));
    }
    for(const name of ['before','after']){
      const row=results[name],engine=engines[name];row.metadata=engine.metadata;row.memoryBytes=engine.memoryBytes;
      row.modes=modes.map(mode=>{
        const all=row.observations.filter(value=>value.mode===mode),ordinary=all.filter(value=>value.cohort==='ordinary'),advanced=all.filter(value=>value.cohort==='operators');
        return{mode,...stats(all.map(value=>value.elapsedMs)),plain:stats(ordinary.map(value=>value.elapsedMs)),advanced:stats(advanced.map(value=>value.elapsedMs)),
          rustMeanMs:stats(all.map(value=>value.nativeMs)).meanMs,queryPrepareMeanMs:stats(all.map(value=>value.queryPrepareMs)).meanMs,
          queryPreparation:stats(all.map(value=>value.queryPrepareMs)),native:stats(all.map(value=>value.nativeMs)),meanReturned:all.reduce((sum,value)=>sum+value.returned,0)/all.length};
      });
    }
  }finally{engines.before.dispose();engines.after.dispose();engines.before=null;engines.after=null;}
  globalThis.gc?.();
  const key=`${plan.layout}:${plan.size}`;
  let baselines=comparatorReports.get(key);
  if(!baselines&&!skipComparators){
    const plain=queries.slice(0,30),compareRounds=plan.layout==='records'&&plan.size===20000?Math.max(2,stressRounds):rounds;
    const docs=data.items.map((item,i)=>({id:String(item.id??i),text:plan.layout==='records'?Object.keys(item).filter(key=>data.options.fields?.some(field=>field.key===key&&field.searchable!==false&&field.match!=='disabled')).map(key=>item[key]).join(' '):item.text??item}));
    let start=performance.now();const fuse=new Fuse(docs,{keys:['text'],includeScore:true,threshold:.4,ignoreLocation:true}),fusePreparationMs=performance.now()-start;
    start=performance.now();const mini=new MiniSearch({fields:['text'],storeFields:['text']});mini.addAll(docs);const miniPreparationMs=performance.now()-start;
    console.log(JSON.stringify({phase:'comparators-prepared',...plan,Fuse:fusePreparationMs,MiniSearch:miniPreparationMs,rounds:compareRounds}));
    const times={Fuse:[],MiniSearch:[]},observations=[];
    for(const query of plain.slice(0,3)){fuse.search(query);mini.search(query,{fuzzy:.2,prefix:true,combineWith:'AND'});}
    for(let round=0;round<compareRounds;round++)for(let index=0;index<plain.length;index++){
      for(const name of (round+index)%2?['MiniSearch','Fuse']:['Fuse','MiniSearch']){
        const began=performance.now(),matches=name==='Fuse'?fuse.search(plain[index]):mini.search(plain[index],{fuzzy:.2,prefix:true,combineWith:'AND'}),elapsedMs=performance.now()-began;
        times[name].push(elapsedMs);observations.push({round:round+1,queryIndex:index,query:plain[index],library:name,elapsedMs,returned:matches.length});
      }
      if((index+1)%10===0)console.log(JSON.stringify({phase:'comparator-progress',...plan,round:round+1,query:index+1,queries:plain.length}));
    }
    baselines={measured:true,cohort:'The same30 ordinary-text inputs only. Fuse/MiniSearch do not implement this custom grammar, field identity policies or scoring. For records, the searchable fields are joined for these comparators; timings are contextual references, not a feature-equivalent contest.',queries:30,
      Fuse:{version:'7.5.0',preparationMs:fusePreparationMs,...stats(times.Fuse)},MiniSearch:{version:'7.2.0',preparationMs:miniPreparationMs,...stats(times.MiniSearch)},observations};
    comparatorReports.set(key,baselines);
  }
  results.after.baselines=baselines??{measured:false,reason:'Skipped by explicit benchmark option.'};
  report.beforeBenchmarks.push(results.before);report.benchmarks.push(results.after);
  report.comparison.push({...plan,beforePreparationMs:results.before.preparationMs,afterPreparationMs:results.after.preparationMs,
    beforeMemoryAfterPreparation:results.before.memoryAfterPreparation,afterMemoryAfterPreparation:results.after.memoryAfterPreparation,
    beforeMemoryAfterWorkload:results.before.metadata.memory,afterMemoryAfterWorkload:results.after.metadata.memory,
    modes:modes.map(mode=>{const before=results.before.modes.find(value=>value.mode===mode),after=results.after.modes.find(value=>value.mode===mode);return{mode,beforeMeanMs:before.meanMs,beforeStdMs:before.stdMs,afterMeanMs:after.meanMs,afterStdMs:after.stdMs,relativeChange:after.meanMs/before.meanMs-1,beforeSamples:before.samples,afterSamples:after.samples,beforePlain:before.plain,afterPlain:after.plain,beforeAdvanced:before.advanced,afterAdvanced:after.advanced,beforeQueryPreparation:before.queryPreparation,afterQueryPreparation:after.queryPreparation,beforeNative:before.native,afterNative:after.native};})});
  console.log(JSON.stringify({phase:'case-complete',...plan,comparison:report.comparison.at(-1).modes.map(({mode,beforeMeanMs,afterMeanMs,relativeChange})=>({mode,beforeMeanMs,afterMeanMs,relativeChange}))}));
  await save();globalThis.gc?.();
}
await save();console.log(JSON.stringify({saved:out,cases:report.benchmarks.length}));
