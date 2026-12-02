import test from 'node:test';
import assert from 'node:assert/strict';
import{buildRound2Packs,buildRound2Large,round2Manifest}from'../src/evaluation-round2.js';
test('round2 fixtures have stable shuffled catalogs and source labels independent of the scorer',()=>{
 for(const split of ['development','holdout']){
  const packs=buildRound2Packs(split);assert.equal(packs.filter(x=>x.cohort==='contrasts').length,64);
  assert.equal(packs.filter(x=>x.cohort==='reorders').length,32);
  for(const p of packs){const ids=new Set(p.items.map(x=>x.id));assert.equal(ids.size,p.items.length);for(const c of p.cases){assert.equal(typeof c.query,'string');for(const key of ['expectedIds','blockedIds','protectedIds'])for(const id of c[key]??[])assert.ok(ids.has(id));if(c.kind==='declared-no-answer')assert.ok(!p.items.some(x=>x.text.normalize('NFC').toLowerCase()===c.query.normalize('NFC').toLowerCase()));}}
  assert.ok(round2Manifest(packs).totalCases>2500);
  assert.deepEqual(packs,buildRound2Packs(split));
 }
});
test('round2 large selection is deterministic and complete',()=>{
 for(const split of ['development','holdout']){const p=buildRound2Large(split);assert.equal(p.items.length,20000);assert.equal(new Set(p.items.map(x=>x.id)).size,20000);assert.ok(p.cases.length>200);}
});
