import test from 'node:test';
import assert from 'node:assert/strict';
import {metrics,errors,macro,decisionSummary} from '../scripts/priority-metrics.mjs';
const row={id:'a',query:'cavas',priority:'core',category:'words',family:'word-a',rankingLabel:'complete',expectedIds:['canvas','canvass'],acceptableTopIds:['canvas'],returnedIds:['canvass','canvas'],topTieIds:['canvass'],status:'valid',contractPass:true,literalPreserved:true,fullValueFirst:true};
test('Ranking availability differs from broader source recovery without silently crediting an absent best candidate',()=>{
 assert.equal(metrics.targetRecall(row),1);assert.equal(errors.R(row),1);
 const missing={...row,returnedIds:['canvass']};assert.equal(metrics.targetRecall(missing),.5);assert.equal(metrics.acceptableAvailability(missing),0);assert.equal(metrics.acceptableTieCredit(missing),0);assert.equal(errors.R(missing),0);
 const tied={...row,topTieIds:['canvass','canvas']};assert.equal(metrics.acceptableTieCredit(tied),.5);assert.equal(errors.R(tied),.5);
});
test('Category and family macro weighting is not mutation-count weighting',()=>{
 const rows=[...Array.from({length:100},()=>({...row,value:0})),{...row,family:'word-b',value:1},{...row,category:'email',family:'email-a',value:1}];
 const result=macro(rows,x=>x.value);assert.equal(result.value,.75);assert.equal(result.families,3);assert.equal(result.queries,102);
});
test('Conditional false exclusions enter every primary cost profile, but identifiable gate remains distinct',()=>{
 const ambiguous={...row,expectedIds:undefined,acceptableTopIds:undefined,rankingLabel:'ambiguous',protectedIds:['safe'],protectedLabel:'ambiguous',returnedIds:[],topTieIds:[]};
 const decision=decisionSummary([ambiguous]);assert.equal(decision.profileCount,162);assert.equal(decision.byPriority.core.F.value,1);assert.equal(decision.gates.identifiableProtectedRetention.value,null);assert.equal(Math.min(...decision.profiles.map(x=>x.loss)),4);assert.equal(Math.max(...decision.profiles.map(x=>x.loss)),8);
});
