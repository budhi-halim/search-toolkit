import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createSearch} from '../src/index.js';
import {buildLargeIntentPack,summarizeObservations,groupObservations} from '../src/evaluation.js';
const args=process.argv.slice(2),arg=(n,d)=>{const i=args.indexOf(n);return i<0?d:args[i+1];};
const split=arg('--split','development'),size=Number(arg('--size',20000)),out=arg('--out',`studies/evaluation-large-${split}.json`);
const bytes=await fs.readFile(arg('--wasm',new URL('../prebuilt/search.wasm',import.meta.url))),p=buildLargeIntentPack(split,size);
const scorerSourceHash=crypto.createHash('sha256').update(await fs.readFile(new URL('../src/vendor/nearfind.js',import.meta.url))).digest('hex');
const coreSourceHash=crypto.createHash('sha256').update(await fs.readFile(new URL('../src/core.js',import.meta.url))).digest('hex');
const started=performance.now(),e=await createSearch(p.items,{...p.options,wasmBytes:bytes,memory:'fast'}),preparationMs=performance.now()-started,observations=[];
for(let i=0;i<p.cases.length;i++){
 const c=p.cases[i],r=e.combined(c.query,{includeItem:false}),negativeReturnedIds=c.negativeQuery?e.combined(`NOT ${c.negativeQuery}`,{includeItem:false}).matches.map(x=>x.id):undefined;
 observations.push({...c,mode:'combined',layout:'mixed-large',status:r.status,returnedIds:r.matches.map(x=>x.id),negativeReturnedIds,timings:r.timings});
 if((i+1)%30===0)console.log(JSON.stringify({done:i+1,total:p.cases.length,elapsedMs:Math.round(performance.now()-started)}));
}
const report={version:1,date:new Date().toISOString(),runtime:process.version,split,size,selection:p.selection,fixtureHash:crypto.createHash('sha256').update(await fs.readFile(new URL('../src/evaluation.js',import.meta.url))).digest('hex'),wasmHash:crypto.createHash('sha256').update(bytes).digest('hex'),scorerSourceHash,coreSourceHash,preparationMs,memoryBytes:e.memoryBytes,metadata:e.metadata,elapsedMs:performance.now()-started,
 summary:summarizeObservations(observations.filter(x=>!x.challenge)),challengeSummary:summarizeObservations(observations.filter(x=>x.challenge)),byCategory:groupObservations(observations.filter(x=>!x.challenge),'category'),byKind:groupObservations(observations,'kind'),
 failures:observations.filter(x=>x.status!=='valid'||x.expectedIds?.length&&!x.expectedIds.some(id=>x.returnedIds.includes(id))||x.expectedIds?.length===0&&x.returnedIds.length||x.protectedIds?.some(id=>!(x.negativeReturnedIds??x.returnedIds).includes(id))||x.blockedIds?.some(id=>(x.negativeReturnedIds??x.returnedIds).includes(id))).map(x=>({...x,returnedCount:x.returnedIds.length,returnedIds:x.returnedIds.slice(0,10),negativeReturnedIds:undefined}))};
e.dispose();await fs.writeFile(out,JSON.stringify(report,null,2));await fs.writeFile(out.replace(/\.json$/,'.observations.json.gz'),gzipSync(JSON.stringify({observations})));console.log(JSON.stringify({out,...report,metadata:undefined,byCategory:undefined,byKind:undefined,failures:undefined},null,2));
