import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
const args=process.argv.slice(2),arg=(key,fallback)=>{const i=args.indexOf(key);return i<0?fallback:args[i+1];};
const folder='studies/round3',beforeRoot=path.resolve(arg('--before','/workspace/scratch/c5a1cc86b1b2/round3-final-frozen')),afterRoot=path.resolve(arg('--after','/workspace/scratch/c5a1cc86b1b2/round3-release-frozen'));
const hash=x=>crypto.createHash('sha256').update(x).digest('hex'),manifest=JSON.parse(await fs.readFile(`${folder}/fixture-manifest.json`)),freeze=JSON.parse(await fs.readFile(`${folder}/model-freeze.json`));
const files=Object.keys(freeze.sourceHashes),readHashes=async root=>Object.fromEntries(await Promise.all(files.map(async file=>[file,hash(await fs.readFile(path.join(root,file)))])));
const beforeHashes=await readHashes(beforeRoot),afterHashes=await readHashes(afterRoot);
for(const file of files)if(beforeHashes[file]!==freeze.sourceHashes[file])throw Error('Original validated runtime differs from the original model freeze: '+file);
for(const file of ['rust/nearfind.rs','src/vendor/nearfind.js','src/core.js','src/query.js'])if(beforeHashes[file]!==afterHashes[file])throw Error('This validation is for a native execution-only reversion; scorer/core/grammar changed: '+file);
const [beforeModule,afterModule,beforeWasm,afterWasm]=await Promise.all([import(pathToFileURL(path.join(beforeRoot,'src/index.js'))),import(pathToFileURL(path.join(afterRoot,'src/index.js'))),fs.readFile(path.join(beforeRoot,'prebuilt/search.wasm')),fs.readFile(path.join(afterRoot,'prebuilt/search.wasm'))]);
const began=performance.now(),cohorts=[],failures=[];let comparisons=0,matchedRowsCompared=0;
for(const large of[false,true]){
 const def=manifest.splits.holdout,payload=gunzipSync(await fs.readFile(`${folder}/${large?def.largeFile:def.ordinaryFile}`));
 if(hash(payload)!==(large?def.largePayloadHash:def.ordinaryPayloadHash))throw Error('Frozen holdout payload mismatch');
 const packs=JSON.parse(payload),oldDigest=crypto.createHash('sha256'),newDigest=crypto.createHash('sha256');let count=0,rows=0,negativeChecks=0;
 for(const pack of packs){
  const old=await beforeModule.createSearch(pack.items,{...pack.options,...freeze.options,wasmBytes:beforeWasm}),current=await afterModule.createSearch(pack.items,{...pack.options,...freeze.options,wasmBytes:afterWasm});
  const check=(c,mode,query,negative)=>{
   const options={...c.queryOptions,includeItem:false},left=old[mode](query,options),right=current[mode](query,options);
   const oldOutput=JSON.stringify({id:c.id,mode,query,status:left.status,matches:left.matches}),newOutput=JSON.stringify({id:c.id,mode,query,status:right.status,matches:right.matches});
   oldDigest.update(oldOutput);newDigest.update(newOutput);count++;rows+=left.matches.length;if(negative)negativeChecks++;
   if(oldOutput!==newOutput)failures.push({cohort:large?'holdout-20000':'holdout-small',id:c.id,mode,query,beforeStatus:left.status,afterStatus:right.status,beforeCount:left.matches.length,afterCount:right.matches.length,beforeFirst:left.matches.slice(0,5),afterFirst:right.matches.slice(0,5)});
  };
  for(const c of pack.cases)for(const mode of c.modes??['combined']){check(c,mode,c.query,false);if(c.negativeQuery)check(c,mode,`NOT ${c.negativeQuery}`,true);}
  old.dispose();current.dispose();
 }
 const record={cohort:large?'holdout-20000':'holdout-small',fixturePayloadHash:hash(payload),authoredCases:packs.reduce((n,p)=>n+p.cases.length,0),packs:packs.length,comparisons:count,independentNegativeChecks:negativeChecks,matchedRowsCompared:rows,beforeOutputSha256:oldDigest.digest('hex'),afterOutputSha256:newDigest.digest('hex')};
 record.identical=record.beforeOutputSha256===record.afterOutputSha256;cohorts.push(record);comparisons+=count;matchedRowsCompared+=rows;console.log(JSON.stringify(record));
}
for(const[root,expected]of[[beforeRoot,beforeHashes],[afterRoot,afterHashes]]){const actual=await readHashes(root);for(const file of files)if(expected[file]!==actual[file])throw Error('Runtime changed during validation: '+file);}
const report={version:3,date:new Date().toISOString(),type:'Post-holdout performance-only runtime reversion validation',before:{engineRoot:beforeRoot,sourceHashes:beforeHashes,originalFreeze:'studies/round3/model-freeze.json'},after:{engineRoot:afterRoot,sourceHashes:afterHashes},policyHash:manifest.policyHash,options:freeze.options,comparisons,matchedRowsCompared,cohorts,failures,passed:failures.length===0&&cohorts.every(x=>x.identical),scoringChanged:false,grammarChanged:false,labelsChanged:false,selectionRetuned:false,elapsedMs:performance.now()-began,statement:'The original heldout-validated runtime was preserved. A postvalidation performance experiment reverted the native exact-index orchestration to Round2; the selected scoring model and labels were unchanged. The formerly fresh holdout is reused here as regression evidence, not represented as a new unseen validation.',comparison:'Every status and full ordered match object, including IDs and scores, is compared exactly for each configured mode and each independent negative clause. No count cap or score tolerance is used.',performanceCorrection:'studies/round3/runtime-performance-correction.json'};
await fs.writeFile(`${folder}/final-runtime-validation.json`,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({output:`${folder}/final-runtime-validation.json`,passed:report.passed,comparisons,matchedRowsCompared,failures:failures.length,elapsedMs:Math.round(report.elapsedMs)}));if(!report.passed)process.exitCode=1;
