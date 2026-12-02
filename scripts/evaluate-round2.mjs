import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import crypto from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {buildRound2Packs,buildRound2Large,round2Manifest} from '../src/evaluation-round2.js';
const args=process.argv.slice(2),arg=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const root=path.resolve(new URL('..',import.meta.url).pathname),folder=path.join(root,'studies/round2');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
await fs.mkdir(folder,{recursive:true});
if(args.includes('--freeze-only')){
 const manifest={version:2,createdAt:new Date().toISOString(),statement:'All labels, catalog order, mutation seeds and large-catalog selections frozen before any engine outcomes on these fresh fixtures.',providers:{},splits:{}};
 for(const name of ['src/evaluation-round2.js','src/evaluation.js','src/catalog.js'])manifest.providers[name]=hash(await fs.readFile(path.join(root,name)));
 for(const split of ['development','holdout']){
  const packs=buildRound2Packs(split),large=buildRound2Large(split),normalPayload=JSON.stringify(packs),largePayload=JSON.stringify([large]);
  const ordinaryFile=`fixtures-${split}.json.gz`,largeFile=`fixtures-large-${split}.json.gz`;
  await fs.writeFile(path.join(folder,ordinaryFile),gzipSync(normalPayload));await fs.writeFile(path.join(folder,largeFile),gzipSync(largePayload));
  manifest.splits[split]={...round2Manifest(packs),ordinaryFile,ordinaryPayloadHash:hash(normalPayload),largeFile,largePayloadHash:hash(largePayload),large:{rows:large.items.length,cases:large.cases.length,families:large.familyCount,selection:large.selection}};
 }
 await fs.writeFile(path.join(folder,'fixture-manifest.json'),JSON.stringify(manifest,null,2));console.log(JSON.stringify(manifest,null,2));process.exit(0);
}
const split=arg('--split','development'),large=args.includes('--large'),engineRoot=path.resolve(arg('--engine-root',root)),label=arg('--label',engineRoot===root?'candidate':'baseline'),modeOnly=arg('--mode',null),limit=Number(arg('--limit',Infinity));
const fixtureManifest=JSON.parse(await fs.readFile(path.join(folder,'fixture-manifest.json'))),definition=fixtureManifest.splits[split];if(!definition)throw Error('Unknown split');
const fixturePayload=gunzipSync(await fs.readFile(path.join(folder,large?definition.largeFile:definition.ordinaryFile)));
if(hash(fixturePayload)!==(large?definition.largePayloadHash:definition.ordinaryPayloadHash))throw Error('Frozen fixture checksum mismatch');
const packs=JSON.parse(fixturePayload),{createSearch}=await import(pathToFileURL(path.join(engineRoot,'src/index.js'))),wasmBytes=await fs.readFile(path.join(engineRoot,'prebuilt/search.wasm'));
const extraOptions=args.includes('--options-file')?JSON.parse(await fs.readFile(arg('--options-file'))):{};
const sourceHashes={};for(const p of ['src/core.js','src/vendor/nearfind.js','src/query.js','src/index.js','prebuilt/search.wasm'])sourceHashes[p]=hash(await fs.readFile(path.join(engineRoot,p)));
const observations=[],ambiguities=[],details=[];const began=performance.now();let parityCount=0,parityFailed=0,totalCases=0;
for(const pack of packs){
 if(totalCases>=limit)break;
 const e=await createSearch(pack.items,{...pack.options,...extraOptions,wasmBytes,memory:'fast'}),start=performance.now();
 for(const c of pack.cases){
  if(totalCases++>=limit)break;let near=null;
  for(const mode of c.modes??['combined']){
   if(modeOnly&&modeOnly!==mode)continue;
   const r=e[mode](c.query,{includeItem:false}),ids=r.matches.map(x=>x.id),expected=c.expectedIds??[];
   const topScore=r.matches[0]?.score,topTies=r.matches.filter(x=>topScore===null?x.score===null:typeof topScore==='number'&&Math.abs(x.score-topScore)<=1e-12).map(x=>x.id);
   const negative=c.negativeQuery?e[mode](`NOT ${c.negativeQuery}`,{includeItem:false}):null;
   observations.push({...c,pack:pack.id,cohort:pack.cohort,layout:pack.layout,mode,status:r.status,returnedIds:ids,returnedCount:ids.length,topMatches:r.matches.slice(0,12).map(x=>({id:x.id,score:x.score})),topScore:topScore??null,topTieIds:expected.length?topTies:[],negativeReturnedIds:negative?.matches.map(x=>x.id),timings:r.timings});
   if(mode==='nearfind')near=r;
   if(mode==='combined'&&near){parityCount++;if(JSON.stringify(near.matches)!==JSON.stringify(r.matches))parityFailed++;}
  }
 }
 for(const c of pack.ambiguous.slice(0,12)){const r=e.combined(c.query,{includeItem:false});ambiguities.push({...c,pack:pack.id,status:r.status,returnedCount:r.matches.length,topMatches:r.matches.slice(0,8).map(x=>({id:x.id,score:x.score}))});}
 details.push({id:pack.id,cohort:pack.cohort,rows:pack.items.length,cases:pack.cases.length,preparationMs:e.metadata.preparationMs,elapsedMs:performance.now()-start});e.dispose();
 if(details.length%8===0||large)console.log(JSON.stringify({completedPacks:details.length,totalPacks:packs.length,cases:Math.min(totalCases,limit),elapsedMs:Math.round(performance.now()-began)}));
}
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
function summary(rows){
 const positive=rows.filter(x=>x.expectedIds?.length),absent=rows.filter(x=>x.expectedIds?.length===0),negative=rows.filter(x=>x.blockedIds?.length),protectedRows=rows.filter(x=>x.protectedIds?.length);
 return{cases:rows.length,families:new Set(rows.map(x=>x.family)).size,positiveQueries:positive.length,targetRecall:mean(positive.map(x=>x.expectedIds.filter(id=>x.returnedIds.includes(id)).length/x.expectedIds.length)),anyTargetRecall:mean(positive.map(x=>Number(x.expectedIds.some(id=>x.returnedIds.includes(id))))),top1:mean(positive.map(x=>Number(x.expectedIds.includes(x.returnedIds[0])))),tieAwareTop1:mean(positive.map(x=>x.topTieIds?.length?x.topTieIds.filter(id=>x.expectedIds.includes(id)).length/x.topTieIds.length:0)),topScoreTieFrequency:mean(positive.map(x=>Number(x.topTieIds?.length>1))),mrr:mean(positive.map(x=>{const p=x.returnedIds.findIndex(id=>x.expectedIds.includes(id));return p<0?0:1/(p+1);})),absentQueries:absent.length,noAnswerRejection:mean(absent.map(x=>Number(x.returnedIds.length===0))),exclusionQueries:negative.length,intendedExclusion:mean(negative.map(x=>x.blockedIds.filter(id=>!(x.negativeReturnedIds??x.returnedIds).includes(id)).length/x.blockedIds.length)),protectedQueries:protectedRows.length,protectedRetention:mean(protectedRows.map(x=>x.protectedIds.filter(id=>(x.negativeReturnedIds??x.returnedIds).includes(id)).length/x.protectedIds.length)),meanReturned:mean(rows.map(x=>x.returnedCount)),invalidQueries:rows.filter(x=>x.status!=='valid').length};
}
const group=(rows,key)=>Object.fromEntries([...new Set(rows.map(x=>x[key]))].sort().map(k=>[k,summary(rows.filter(x=>x[key]===k))]));
const combined=observations.filter(x=>x.mode==='combined');
const failures=combined.filter(x=>x.status!=='valid'||x.expectedIds?.length&&!x.expectedIds.some(id=>x.returnedIds.includes(id))||x.expectedIds?.length===0&&x.returnedIds.length||x.protectedIds?.some(id=>!(x.negativeReturnedIds??x.returnedIds).includes(id))||x.blockedIds?.some(id=>(x.negativeReturnedIds??x.returnedIds).includes(id))).map(x=>({...x,returnedIds:x.returnedIds.slice(0,12),negativeReturnedIds:undefined,timings:undefined}));
const report={version:2,date:new Date().toISOString(),label,split,large,engineRoot,sourceHashes,fixturePayloadHash:hash(fixturePayload),extraOptions,provenance:definition,runtime:process.version,summary:group(observations,'mode'),byCohort:group(combined,'cohort'),byCategory:group(combined,'category'),byKind:group(combined,'kind'),byTypo:group(combined,'typo'),byLanguage:group(combined,'language'),plainParity:{count:parityCount,failed:parityFailed},ambiguity:{total:packs.reduce((n,p)=>n+p.ambiguous.length,0),sampled:ambiguities.length,examples:ambiguities.slice(0,24)},failures,details,elapsedMs:performance.now()-began,
 caveats:['Synthetic conditional source intent, not observed-user relevance.','Catalog rows are shuffled using a frozen seed; top1 ties are separately credited fractionally.','Many queries share families and templates; case count is not independent population sample size.','Exact literal collisions are declared ambiguity diagnostics before outcomes; old round1 failures remain unchanged in regression reports.','No target count cap, no score-based relabeling and no thresholds used to define relevance.','The large cohort reuses selected existing cases with distractors; it is not a fresh holdout by itself.']};
const output=path.join(folder,`${label}-${large?'large-':''}${split}.json`);await fs.writeFile(output,JSON.stringify(report,null,2));await fs.writeFile(output.replace(/\.json$/,'.observations.json.gz'),gzipSync(JSON.stringify({observations,ambiguities})));
console.log(JSON.stringify({output,summary:report.summary,byCohort:report.byCohort,plainParity:report.plainParity,elapsedMs:Math.round(report.elapsedMs)},null,2));if(parityFailed)process.exitCode=1;
