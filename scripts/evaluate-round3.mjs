import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {gzipSync,gunzipSync} from 'node:zlib';
import {buildRound3Packs,buildRound3Large,round3Manifest} from '../src/evaluation-round3.js';
import {summarize,decisionSummary} from './priority-metrics.mjs';
const args=process.argv.slice(2),arg=(key,fallback)=>{const i=args.indexOf(key);return i<0?fallback:args[i+1];};
const root=path.resolve(new URL('..',import.meta.url).pathname),folder=path.join(root,'studies/round3'),hash=x=>crypto.createHash('sha256').update(x).digest('hex');
await fs.mkdir(folder,{recursive:true});
if(args.includes('--freeze-only')){
 await fs.access(path.join(folder,'fixture-manifest.json')).then(()=>{throw Error('Round3 fixtures are already frozen; do not overwrite an evaluated manifest');},()=>{});
 const manifest={version:3,createdAt:new Date().toISOString(),statement:'Labels, priority classes, ambiguity rules, catalog order, and large selections were fixed before any engine outcome on this new set.',providers:{},policyFile:'docs/ROUND3-PRIORITIES.md',policyHash:hash(await fs.readFile(path.join(root,'docs/ROUND3-PRIORITIES.md'))),splits:{}};
 for(const file of['src/evaluation-round3.js','src/evaluation.js','src/catalog.js'])manifest.providers[file]=hash(await fs.readFile(path.join(root,file)));
 for(const split of['development','holdout']){
  const packs=buildRound3Packs(split),large=buildRound3Large(split),ordinary=JSON.stringify(packs),scaled=JSON.stringify([large]),ordinaryFile=`fixtures-${split}.json.gz`,largeFile=`fixtures-large-${split}.json.gz`;
  await fs.writeFile(path.join(folder,ordinaryFile),gzipSync(ordinary));await fs.writeFile(path.join(folder,largeFile),gzipSync(scaled));
  manifest.splits[split]={...round3Manifest(packs),ordinaryFile,ordinaryPayloadHash:hash(ordinary),largeFile,largePayloadHash:hash(scaled),large:{rows:large.items.length,cases:large.cases.length,families:large.familyCount,selection:'Metadata-selected exact/one-operation identity, word, phrase and exclusion replays. No outcome-dependent selection.'}};
 }
 await fs.writeFile(path.join(folder,'fixture-manifest.json'),JSON.stringify(manifest,null,2)+'\n');console.log(JSON.stringify(manifest,null,2));process.exit(0);
}
const split=arg('--split','development'),large=args.includes('--large'),engineRoot=path.resolve(arg('--engine-root',root)),label=arg('--label',engineRoot===root?'candidate':'baseline'),modeOnly=arg('--mode',null);
if(split==='holdout')await fs.access(path.join(folder,'model-freeze.json')).catch(()=>{throw Error('Freeze the selected model before opening the fresh held-out set');});
const manifest=JSON.parse(await fs.readFile(path.join(folder,'fixture-manifest.json'))),definition=manifest.splits[split];if(!definition)throw Error('Unknown split');
const payload=gunzipSync(await fs.readFile(path.join(folder,large?definition.largeFile:definition.ordinaryFile)));if(hash(payload)!==(large?definition.largePayloadHash:definition.ordinaryPayloadHash))throw Error('Frozen fixture checksum mismatch');
const packs=JSON.parse(payload),{createSearch}=await import(pathToFileURL(path.join(engineRoot,'src/index.js'))),wasmBytes=await fs.readFile(path.join(engineRoot,'prebuilt/search.wasm'));
const extraOptions=args.includes('--options-file')?JSON.parse(await fs.readFile(arg('--options-file'))):{};
const sourceHashes={};for(const file of['src/core.js','src/vendor/nearfind.js','src/query.js','src/index.js','rust/lib.rs','rust/nearfind.rs','prebuilt/search.wasm'])sourceHashes[file]=hash(await fs.readFile(path.join(engineRoot,file)));
const observations=[],details=[],began=performance.now();let parityCount=0,parityFailed=0;
const sorted=x=>[...x].sort(),sameSet=(a,b)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));
for(const pack of packs){
 const engine=await createSearch(pack.items,{...pack.options,...extraOptions,wasmBytes,memory:'fast'}),started=performance.now();
 for(const c of pack.cases){let near;
  for(const mode of c.modes??['combined']){
   if(modeOnly&&modeOnly!==mode)continue;
   const options={...c.queryOptions,includeItem:false},result=engine[mode](c.query,options),returnedIds=result.matches.map(x=>x.id),topScore=result.matches[0]?.score;
   const topTieIds=result.matches.filter(x=>topScore===null?x.score===null:typeof topScore==='number'&&Math.abs(x.score-topScore)<=1e-12).map(x=>x.id);
   const negative=c.negativeQuery?engine[mode](`NOT ${c.negativeQuery}`,options):null;
   const literalPreserved=!c.literalMustRecover||c.expectedIds.every(id=>returnedIds.includes(id));
   const fullValueFirst=!c.fullValueIds?.length||c.fullValueIds.includes(returnedIds[0]);
   const contractPass=!c.contract||result.status==='valid'&&sameSet(returnedIds,c.contractExpectedIds);
   observations.push({...c,pack:pack.id,cohort:pack.cohort,layout:pack.layout??'mixed',mode,status:result.status,returnedIds,returnedCount:returnedIds.length,topTieIds:c.expectedIds?.length?topTieIds:[],topMatches:result.matches.slice(0,12).map(x=>({id:x.id,score:x.score})),negativeReturnedIds:negative?.matches.map(x=>x.id),contractPass,literalPreserved,fullValueFirst});
   if(mode==='nearfind')near=result;
   if(mode==='combined'&&near){parityCount++;if(JSON.stringify(near.matches)!==JSON.stringify(result.matches))parityFailed++;}
  }
 }
 details.push({id:pack.id,cohort:pack.cohort,rows:pack.items.length,cases:pack.cases.length,preparationMs:engine.metadata.preparationMs,elapsedMs:performance.now()-started});engine.dispose();
 if(details.length%8===0||large)console.log(JSON.stringify({completedPacks:details.length,totalPacks:packs.length,observations:observations.length,elapsedMs:Math.round(performance.now()-began)}));
}
const group=(rows,key)=>Object.fromEntries([...new Set(rows.map(x=>x[key]??'unspecified'))].sort().map(value=>[value,summarize(rows.filter(x=>(x[key]??'unspecified')===value))]));
const combined=observations.filter(x=>x.mode==='combined'),violations=observations.filter(x=>x.status!=='valid'||!x.contractPass||!x.literalPreserved||!x.fullValueFirst);
const failures=combined.filter(x=>x.status!=='valid'||!x.contractPass||!x.literalPreserved||!x.fullValueFirst||x.expectedIds?.length&&!x.expectedIds.every(id=>x.returnedIds.includes(id))||x.absence&&x.returnedCount||x.protectedIds?.some(id=>!(x.negativeReturnedIds??x.returnedIds).includes(id))||x.blockedIds?.some(id=>(x.negativeReturnedIds??x.returnedIds).includes(id))).map(x=>({...x,returnedIds:x.returnedIds.slice(0,12),negativeReturnedIds:undefined}));
const report={version:3,date:new Date().toISOString(),label,split,large,engineRoot,sourceHashes,fixturePayloadHash:hash(payload),policyHash:manifest.policyHash,extraOptions,provenance:definition,runtime:process.version,summary:group(observations,'mode'),byPriority:group(combined,'priority'),byCategory:group(combined,'category'),byKind:group(combined,'kind'),byTypo:group(combined,'typo'),byLanguage:group(combined,'language'),decision:decisionSummary(combined),plainParity:{count:parityCount,failed:parityFailed},violations:violations.map(x=>({id:x.id,mode:x.mode,query:x.query,status:x.status,contractPass:x.contractPass,literalPreserved:x.literalPreserved,fullValueFirst:x.fullValueFirst,expected:x.contractExpectedIds??x.expectedIds,returned:x.returnedIds.slice(0,12)})),failures,details,elapsedMs:performance.now()-began,
 caveats:['Synthetic conditional intent, not observed usage or universal relevance.','Priority classes and cost ratios are explicit engineering assumptions. Case frequency is not traffic prevalence.','Primary decision false-exclusion cost includes all authored protected outcomes, including ambiguous intent. Strict protected-retention gate additionally reports a predeclared one-edit-separated subset.','Complete core ranking labels include all known unit-one-edit alternatives in the authored small catalog; source-only ranking remains a separate diagnostic.','The vocabulary pools are small spelling probes, not representative language-wide tests.','Large runs replay selected queries and do not increase independent case count.','Timing during quality evaluation is incidental; use separately measured performance reports.']};
const output=path.join(folder,`${label}-${large?'large-':''}${split}.json`);await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');await fs.writeFile(output.replace(/\.json$/,'.observations.json.gz'),gzipSync(JSON.stringify({observations,ambiguities:packs.flatMap(p=>p.ambiguous)})));
console.log(JSON.stringify({output,summary:report.summary,byPriority:report.byPriority,decision:report.decision,plainParity:report.plainParity,violations:violations.length,elapsedMs:Math.round(report.elapsedMs)},null,2));if(parityFailed)process.exitCode=1;
