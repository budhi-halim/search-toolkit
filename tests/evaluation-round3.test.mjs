import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {buildRound3Packs,buildRound3Large,unitEdits} from '../src/evaluation-round3.js';
test('Round3 label references, complete top sets and disjoint vocabulary are valid before scoring',()=>{
 const targets=[];
 for(const split of ['development','holdout']){
  const packs=buildRound3Packs(split),caseIds=new Set();
  targets.push(new Set(packs.flatMap(p=>p.cases.map(c=>c.target).filter(Boolean))));
  for(const p of packs){
   const ids=new Set(p.items.map(x=>x.id));assert.equal(ids.size,p.items.length);
   for(const c of p.cases){
    assert.ok(!caseIds.has(c.id));caseIds.add(c.id);
    for(const key of ['expectedIds','acceptableTopIds','blockedIds','protectedIds','contractExpectedIds','fullValueIds'])for(const id of c[key]??[])assert.ok(ids.has(id),`${c.id}: missing ${key} ${id}`);
    if(!c.contract&&c.rankingLabel==='complete'&&c.expectedIds?.length)assert.ok(c.acceptableTopIds?.length);
    if(c.contract)assert.ok(Array.isArray(c.contractExpectedIds));
    if(c.protectedIds?.length)assert.ok(['identifiable-under-one-edit-model','ambiguous'].includes(c.protectedLabel));
    for(const id of c.protectedIds??[])assert.ok(!(c.blockedIds??[]).includes(id));
    for(const id of c.queryOptions?.allowedIds??[])assert.ok(ids.has(id));
   }
  }
  assert.ok(caseIds.size>4000);assert.deepEqual(packs,buildRound3Packs(split));
 }
 for(const target of targets[0])assert.ok(!targets[1].has(target),`Target leaks across splits: ${target}`);
 const source=fs.readFileSync(new URL('../src/evaluation-round3.js',import.meta.url),'utf8');
 assert.doesNotMatch(source,/from ['"].*(?:index|core|nearfind|query)\.js/);
});
test('Independent one-edit assumption includes adjacent swaps and Unicode code points',()=>{
 for(const[a,b,n]of[['cavas','canvas',1],['cavas','canvass',2],['capal','kapal',1],['ba','ab',1],['mận','mặn',1],['é','é',0],['','ab',2]]){
  assert.equal(unitEdits(a,b),n);assert.equal(unitEdits(b,a),n);
 }
});
test('Round3 large catalogs preserve selected labels and explicitly downgrade source ranking',()=>{
 for(const split of ['development','holdout']){
  const p=buildRound3Large(split),ids=new Set(p.items.map(x=>x.id));assert.equal(p.items.length,20000);assert.equal(ids.size,20000);assert.ok(p.cases.length>200);
  for(const c of p.cases){assert.equal(c.rankingLabel,'source-only');for(const key of ['expectedIds','blockedIds','protectedIds'])for(const id of c[key]??[])assert.ok(ids.has(id));}
 }
});
