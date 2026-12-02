import fs from 'node:fs/promises';
import{gunzipSync}from'node:zlib';
const args=process.argv.slice(2),arg=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const baselineFile=arg('--baseline','studies/round2/baseline-development.json'),candidateFile=arg('--candidate','studies/round2/candidate-development.json'),output=arg('--out','studies/round2/comparison-development.json');
const baseline=JSON.parse(await fs.readFile(baselineFile)),candidate=JSON.parse(await fs.readFile(candidateFile));
if(baseline.fixturePayloadHash!==candidate.fixturePayloadHash)throw Error('Comparison requires the identical frozen fixture payload');
const observations=async file=>JSON.parse(gunzipSync(await fs.readFile(file.replace(/\.json$/,'.observations.json.gz')))).observations.filter(x=>x.mode==='combined');
const a=await observations(baselineFile),b=await observations(candidateFile),byId=new Map(b.map(x=>[x.id,x]));
if(a.length!==b.length||a.some(x=>!byId.has(x.id)))throw Error('Candidate and baseline must contain the same complete case set');
const mean=a=>a.length?a.reduce((n,x)=>n+x,0)/a.length:null;
const metric={
 targetRecall:x=>x.expectedIds?.length?x.expectedIds.filter(id=>x.returnedIds.includes(id)).length/x.expectedIds.length:null,
 top1:x=>x.expectedIds?.length?Number(x.expectedIds.includes(x.returnedIds[0])):null,
 tieAwareTop1:x=>x.expectedIds?.length?(x.topTieIds?.length?x.topTieIds.filter(id=>x.expectedIds.includes(id)).length/x.topTieIds.length:0):null,
 noAnswerRejection:x=>x.expectedIds?.length===0?Number(x.status==='valid'&&x.returnedIds.length===0):null,
 intendedExclusion:x=>x.blockedIds?.length?(x.status==='valid'?x.blockedIds.filter(id=>!(x.negativeReturnedIds??x.returnedIds).includes(id)).length/x.blockedIds.length:0):null,
 protectedRetention:x=>x.protectedIds?.length?(x.status==='valid'?x.protectedIds.filter(id=>(x.negativeReturnedIds??x.returnedIds).includes(id)).length/x.protectedIds.length:0):null,
};
function compare(rows){
 return Object.fromEntries(Object.entries(metric).map(([name,score])=>{
  const pairs=rows.map(left=>({left,right:byId.get(left.id),before:score(left),after:score(byId.get(left.id))})).filter(x=>x.before!==null&&x.after!==null),before=mean(pairs.map(x=>x.before)),after=mean(pairs.map(x=>x.after)),families=new Map();
  for(const p of pairs){const f=families.get(p.left.family)??[];f.push(p.after-p.before);families.set(p.left.family,f);}
  const familyDeltas=[...families].map(([family,d])=>({family,delta:mean(d)}));
  return[name,{queries:pairs.length,families:families.size,before,after,delta:before===null?null:after-before,improvedCases:pairs.filter(x=>x.after>x.before+1e-12).length,worsenedCases:pairs.filter(x=>x.after<x.before-1e-12).length,unchangedCases:pairs.filter(x=>Math.abs(x.after-x.before)<=1e-12).length,improvedFamilies:familyDeltas.filter(x=>x.delta>1e-12).length,worsenedFamilies:familyDeltas.filter(x=>x.delta< -1e-12).length,strongBaselineDecline:before!==null&&before>=.9&&after<before-1e-12,fellBelow90:before!==null&&before>=.9&&after<.9}];
 }));
}
function groups(key){return Object.fromEntries([...new Set(a.map(x=>x[key]))].sort().map(value=>[value,compare(a.filter(x=>x[key]===value))]));}
const changed=a.flatMap(left=>{const right=byId.get(left.id),deltas=Object.fromEntries(Object.entries(metric).map(([key,f])=>[key,f(left)===null?null:f(right)-f(left)]).filter(([,v])=>v!==null&&Math.abs(v)>1e-12));return Object.keys(deltas).length?[{id:left.id,family:left.family,query:left.query,cohort:left.cohort,category:left.category,kind:left.kind,typo:left.typo,deltas,expectedIds:left.expectedIds,protectedIds:left.protectedIds,blockedIds:left.blockedIds,beforeTop:left.topMatches,afterTop:right.topMatches,beforeReturned:left.returnedIds.slice(0,12),afterReturned:right.returnedIds.slice(0,12)}]:[];});
const report={version:2,date:new Date().toISOString(),split:baseline.split,large:baseline.large,baseline:{file:baselineFile,sourceHashes:baseline.sourceHashes},candidate:{file:candidateFile,sourceHashes:candidate.sourceHashes},fixturePayloadHash:baseline.fixturePayloadHash,summary:compare(a),byCohort:groups('cohort'),byCategory:groups('category'),byKind:groups('kind'),byTypo:groups('typo'),byLanguage:groups('language'),changes:changed,
 interpretation:['Paired comparisons use identical queries, labels, shuffled catalogs and cutoff/options as disclosed in each report.','Improved/worsened family counts describe consistency within this authored dataset; they are not population confidence intervals.','Catalog-specific exact score ties are credited fractionally in tie-aware top1; ordinary top1 retains the actual shuffled order.','A decline from an already strong group is explicitly flagged even if the group remains above90%.','Large short-clause ranking is conditional source placement: background rows may also be legitimate matches. Exclusion/protected-retention measures are the primary diagnostic there.']};
await fs.writeFile(output,JSON.stringify(report,null,2));console.log(JSON.stringify({output,summary:report.summary,byCohort:report.byCohort},null,2));
