const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const retained=x=>x.negativeReturnedIds??x.returnedIds;
export const identifiable=x=>x.protectedLabel==='identifiable'||x.protectedLabel==='identifiable-under-one-edit-model';
export const metrics={
 targetRecall:x=>!x.contract&&x.expectedIds?.length?x.expectedIds.filter(id=>x.returnedIds.includes(id)).length/x.expectedIds.length:null,
 plainPositiveTargetRecall:x=>!x.contract&&x.expectedIds?.length&&!/\bNOT\b/.test(x.query)?x.expectedIds.filter(id=>x.returnedIds.includes(id)).length/x.expectedIds.length:null,
 anyTargetRecall:x=>!x.contract&&x.expectedIds?.length?Number(x.expectedIds.some(id=>x.returnedIds.includes(id))):null,
 sourceTop1:x=>!x.contract&&x.expectedIds?.length?Number(x.expectedIds.includes(x.returnedIds[0])):null,
 sourceTieCredit:x=>!x.contract&&x.expectedIds?.length?(x.topTieIds.length?x.topTieIds.filter(id=>x.expectedIds.includes(id)).length/x.topTieIds.length:0):null,
 acceptableAvailability:x=>!x.contract&&x.rankingLabel==='complete'&&x.acceptableTopIds?.length?Number(x.acceptableTopIds.some(id=>x.returnedIds.includes(id))):null,
 acceptableTop1:x=>!x.contract&&x.rankingLabel==='complete'&&x.acceptableTopIds?.length?Number(x.acceptableTopIds.includes(x.returnedIds[0])):null,
 acceptableTieCredit:x=>!x.contract&&x.rankingLabel==='complete'&&x.acceptableTopIds?.length?(x.topTieIds.length?x.topTieIds.filter(id=>x.acceptableTopIds.includes(id)).length/x.topTieIds.length:0):null,
 intendedExclusion:x=>x.blockedIds?.length?x.blockedIds.filter(id=>!retained(x).includes(id)).length/x.blockedIds.length:null,
 protectedRetention:x=>x.protectedIds?.length?x.protectedIds.filter(id=>retained(x).includes(id)).length/x.protectedIds.length:null,
 identifiableProtectedRetention:x=>identifiable(x)&&x.protectedIds?.length?x.protectedIds.filter(id=>retained(x).includes(id)).length/x.protectedIds.length:null,
 noAnswerRejection:x=>!x.contract&&x.absence?Number(x.status==='valid'&&x.returnedIds.length===0):null,
};
export function summarize(rows){
 const quality=rows.filter(x=>!x.contract),out={cases:rows.length,qualityCases:quality.length,contractCases:rows.filter(x=>x.contract).length,contractsFailed:rows.filter(x=>!x.contractPass).length,literalChecks:rows.filter(x=>x.literalMustRecover).length,literalFailures:rows.filter(x=>!x.literalPreserved).length,fullValueChecks:rows.filter(x=>x.fullValueIds?.length).length,fullValueFailures:rows.filter(x=>!x.fullValueFirst).length,invalidQueries:rows.filter(x=>x.status!=='valid').length,families:new Set(rows.map(x=>x.family)).size};
 for(const[key,fn]of Object.entries(metrics)){const values=quality.map(fn).filter(x=>x!==null);out[key]=mean(values);out[key+'Queries']=values.length;}
 out.meanReturned=mean(rows.map(x=>x.returnedCount));return out;
}
export function macro(rows,fn){
 const categories=new Map();
 for(const row of rows){const value=fn(row);if(value===null)continue;const category=row.category??'unknown',family=row.family??row.id;let cat=categories.get(category);if(!cat)categories.set(category,cat=new Map());let list=cat.get(family);if(!list)cat.set(family,list=[]);list.push(value);}
 const byCategory=Object.fromEntries([...categories].map(([key,families])=>[key,{value:mean([...families.values()].map(mean)),families:families.size,queries:[...families.values()].reduce((n,a)=>n+a.length,0),byFamily:Object.fromEntries([...families].map(([f,a])=>[f,mean(a)]))}]));
 return{value:mean(Object.values(byCategory).map(x=>x.value)),categories:categories.size,families:[...categories.values()].reduce((n,c)=>n+c.size,0),queries:Object.values(byCategory).reduce((n,c)=>n+c.queries,0),byCategory};
}
export const errors={
 M:x=>{const a=metrics.targetRecall(x);return a===null?null:1-a;},
 R:x=>{const a=metrics.acceptableAvailability(x),r=metrics.acceptableTieCredit(x);return a===null||r===null?null:Math.max(0,a-r);},
 F:x=>{const f=metrics.protectedRetention(x);return f===null?null:1-f;},
 E:x=>{const e=metrics.intendedExclusion(x);return e===null?null:1-e;},
 A:x=>{const a=metrics.noAnswerRejection(x);return a===null?null:1-a;},
};
export function decisionSummary(rows){
 const quality=rows.filter(x=>!x.contract),byPriority={};
 for(const priority of['core','extended','stress'])byPriority[priority]=Object.fromEntries(Object.entries(errors).map(([k,fn])=>[k,macro(quality.filter(x=>x.priority===priority),fn)]));
 const core=quality.filter(x=>x.priority==='core');
 const gates={coreRecovery:macro(core,metrics.targetRecall),coreRanking:macro(core,metrics.acceptableTieCredit),identifiableProtectedRetention:macro(quality,metrics.identifiableProtectedRetention),contractErrors:rows.filter(x=>x.status!=='valid'||!x.contractPass||!x.literalPreserved||!x.fullValueFirst).length};
 const grids=[];
 for(const M of[2,3,4])for(const R of[1,2])for(const F of[4,6,8])for(const A of[1,2,3])for(const stressWeight of[0,.25,.5]){
  const costs={M,R,F,E:1,A},tierWeights={core:1,extended:.5,stress:stressWeight};let loss=0;
  for(const[priority,weight]of Object.entries(tierWeights))for(const[key,cost]of Object.entries(costs))loss+=weight*cost*(byPriority[priority][key].value??0);
  grids.push({costs,tierWeights,loss});
 }
 const identifiableFalseExclusion=Object.fromEntries(['core','extended','stress'].map(priority=>[priority,macro(quality.filter(x=>x.priority===priority&&identifiable(x)),errors.F)]));
 return{aggregation:'Per-component mean within family, then equal family mean within category, then equal category mean; no empirical traffic-frequency claim.',byPriority,gates,identifiableFalseExclusion,profileCount:grids.length,profiles:grids,meanProfileLoss:mean(grids.map(x=>x.loss))};
}
