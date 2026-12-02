import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createSearch} from '../src/index.js';
import {buildIntentPacks,buildContractPack,EDGE_CASE_PACK,summarizeObservations,groupObservations,describeEvaluation} from '../src/evaluation.js';
const args=process.argv.slice(2),arg=(name,fallback)=>{const at=args.indexOf(name);return at<0?fallback:args[at+1];};
const split=arg('--split','development'),memory=arg('--memory','fast'),out=arg('--out',`studies/evaluation-${split}.json`);
const modeOnly=arg('--mode',null),contractOnly=args.includes('--contract-only');
if(!['development','holdout'].includes(split))throw new Error('Use --split development or holdout.');
const bytes=await fs.readFile(arg('--wasm',new URL('../prebuilt/search.wasm',import.meta.url)));
const fixtureHash=crypto.createHash('sha256').update(await fs.readFile(new URL('../src/evaluation.js',import.meta.url))).digest('hex');
const wasmHash=crypto.createHash('sha256').update(bytes).digest('hex');
const scorerSourceHash=crypto.createHash('sha256').update(await fs.readFile(new URL('../src/vendor/nearfind.js',import.meta.url))).digest('hex');
const coreSourceHash=crypto.createHash('sha256').update(await fs.readFile(new URL('../src/core.js',import.meta.url))).digest('hex');
const started=performance.now();
const contractFailures=[],contractDetails=[];
let contractCount=0;
for(const pack of [buildContractPack(),EDGE_CASE_PACK]){
 const engine=await createSearch(pack.items,{...pack.options,wasmBytes:bytes,memory});
 const at=performance.now();
 for(const c of pack.cases){
  const result=engine.logical(c.query,{allowedIds:c.allowedIds,includeItem:false});
  const got=result.matches.map(x=>x.id).sort(),expected=[...c.expectedIds].sort();
  contractCount++;
  if(result.status!=='valid'||JSON.stringify(got)!==JSON.stringify(expected))contractFailures.push({pack:pack.id,id:c.id,query:c.query,expected,got,status:result.status,diagnostics:result.diagnostics});
 }
 contractDetails.push({pack:pack.id,count:pack.cases.length,elapsedMs:performance.now()-at});engine.dispose();
}
console.log(JSON.stringify({contract:{count:contractCount,failures:contractFailures.length,examples:contractFailures.slice(0,5)}}));
const observations=[],ambiguities=[],stress=[],packDetails=[];let plainParity=0;const parityFailures=[];
if(!contractOnly)for(const pack of buildIntentPacks(split)){
 const engine=await createSearch(pack.items,{...pack.options,wasmBytes:bytes,memory});
 const at=performance.now();
 for(const c of pack.cases){
  let plainNear=null;
  for(const mode of c.modes??['combined']){
   if(modeOnly&&mode!==modeOnly)continue;
   const result=engine[mode](c.query,{includeItem:false}),returnedIds=result.matches.map(x=>x.id);
   const negativeReturnedIds=c.negativeQuery?engine[mode](`NOT ${c.negativeQuery}`,{includeItem:false}).matches.map(x=>x.id):undefined;
   observations.push({...c,mode,layout:pack.layout,pack:pack.id,status:result.status,returnedIds,negativeReturnedIds,timings:result.timings});
   if(mode==='nearfind')plainNear=result;
   if(mode==='combined'&&plainNear){
    plainParity++;
    const a=plainNear.matches,b=result.matches;
    if(a.length!==b.length||a.some((x,i)=>x.id!==b[i]?.id||Math.abs((x.score??0)-(b[i]?.score??0))>1e-12))parityFailures.push({query:c.query,nearfind:a,combined:b});
   }
  }
 }
 for(const c of pack.ambiguous){const r=engine.combined(c.query,{includeItem:false});ambiguities.push({...c,pack:pack.id,status:r.status,returned:r.matches.slice(0,10),returnedCount:r.matches.length});}
 for(const c of pack.stress){const r=engine.combined(c.query,{includeItem:false});stress.push({...c,pack:pack.id,status:r.status,returnedIds:r.matches.map(x=>x.id)});}
 packDetails.push({id:pack.id,rows:pack.items.length,queries:pack.cases.length,elapsedMs:performance.now()-at,preparationMs:engine.metadata.preparationMs,memoryBytes:engine.memoryBytes});
 console.log(JSON.stringify({pack:pack.id,queries:pack.cases.length,elapsedMs:Math.round(performance.now()-at)}));
 engine.dispose();
}
const failures=observations.filter(x=>x.status!=='valid'||x.expectedIds?.length&&!x.expectedIds.some(id=>x.returnedIds.includes(id))||x.expectedIds?.length===0&&x.returnedIds.length||x.protectedIds?.some(id=>!x.returnedIds.includes(id))||x.blockedIds?.some(id=>x.returnedIds.includes(id)));
const report={version:1,date:new Date().toISOString(),runtime:process.version,platform:`${process.platform}/${process.arch}`,split,memory,fixtureHash,wasmHash,scorerSourceHash,coreSourceHash,protocol:describeEvaluation(),
 contract:{count:contractCount,passed:contractCount-contractFailures.length,failed:contractFailures.length,details:contractDetails,failures:contractFailures},
 plainParity:{count:plainParity,failed:parityFailures.length,failures:parityFailures.slice(0,20)},
 summary:groupObservations(observations.filter(x=>x.layout!=='challenge'),'mode'),challengeSummary:groupObservations(observations.filter(x=>x.layout==='challenge'),'mode'),combinedByCategory:groupObservations(observations.filter(x=>x.mode==='combined'),'category'),combinedByTypo:groupObservations(observations.filter(x=>x.mode==='combined'),'typo'),combinedByLayout:groupObservations(observations.filter(x=>x.mode==='combined'),'layout'),combinedByKind:groupObservations(observations.filter(x=>x.mode==='combined'),'kind'),
 ambiguity:{count:ambiguities.length,examples:ambiguities.slice(0,24)},stress:{count:stress.length,summary:summarizeObservations(stress),examples:stress.slice(0,12)},
 failures:failures.filter(x=>x.mode==='combined').map(({id,category,typo,kind,query,expectedIds,protectedIds,blockedIds,returnedIds,status,layout})=>({id,category,typo,kind,query,expectedIds,protectedIds,blockedIds,returnedIds:returnedIds.slice(0,10),returnedCount:returnedIds.length,status,layout})),packDetails,elapsedMs:performance.now()-started};
await fs.mkdir(new URL('../studies',import.meta.url),{recursive:true});
await fs.writeFile(out,JSON.stringify(report,null,2));
await fs.writeFile(out.replace(/\.json$/,'.observations.json.gz'),gzipSync(JSON.stringify({observations,ambiguities,stress})));
console.log(JSON.stringify({out,elapsedMs:Math.round(report.elapsedMs),summary:report.summary,contract:report.contract.passed+'/'+report.contract.count,parity:report.plainParity.count-report.plainParity.failed+'/'+report.plainParity.count,combinedFailures:report.failures.length},null,2));
if(contractFailures.length||parityFailures.length)process.exitCode=1;
