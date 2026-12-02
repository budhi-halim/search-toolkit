import test from 'node:test';
import assert from 'node:assert/strict';
import {buildIntentPacks,buildContractPack,describeEvaluation} from '../src/evaluation.js';
import {buildCatalog,benchmarkQueries,categories} from '../src/catalog.js';
test('intent fixtures keep labels external to the search engine and preserve source identities',()=>{
 for(const split of ['development','holdout'])for(const p of buildIntentPacks(split)){
  const ids=new Set(p.items.map(x=>x.id));assert.equal(ids.size,p.items.length);
  assert.equal(new Set(p.cases.map(x=>x.id)).size,p.cases.length);
  for(const c of p.cases){assert.equal(typeof c.query,'string');for(const key of ['expectedIds','sourceIds','blockedIds','protectedIds'])for(const id of c[key]??[])assert.ok(ids.has(id),`${c.id}: unknown ${id}`);
   if(c.kind==='declared-no-answer')assert.ok(!p.items.some(x=>String(x.text??'').normalize('NFC').toLowerCase().includes(c.query.normalize('NFC').toLowerCase())),`${c.id}: declared absent query exists verbatim in the catalog`);
  }
 }
 const d=describeEvaluation();assert.ok(d.splits.development.cases>3000);assert.ok(d.splits.holdout.cases>3000);assert.ok(buildContractPack().cases.length>1500);
});
test('all catalog layouts meet requested cardinality and have sixty benchmark queries',()=>{
 for(const layout of ['mixed','records','separate'])for(const category of layout==='separate'?categories.map(x=>x.id):['products']){
  const c=buildCatalog({layout,category,size:500});assert.equal(c.items.length,500);assert.equal(new Set(c.items.map(x=>x.id)).size,500);assert.equal(benchmarkQueries({layout,category,items:c.items}).length,60);
 }
});
