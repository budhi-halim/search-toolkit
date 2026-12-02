import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../src/index.js';
import {createNearfind,canonicalizeQuery} from '../src/vendor/nearfind.js';

const scores=r=>r.matches.map(({id,score})=>({id,score}));
const sortedIds=r=>r.matches.map(x=>x.id).sort();

test('literal placement remains useful while word evidence preserves default-cutoff membership',async()=>{
  const rows=['inventory panel','panel inventory','inventory spark','shark inventory','inventory',
    'cheese seasoning','creamy cheese seasoning','cheese','skål storage','storage skål','underskål housing',
    'Réserve item','item réserve','réserve','AbC','ABC','aabc'].map((text,id)=>({id:String(id),text,kind:id>=14?'identifier':'text'}));
  const before=await createSearch(rows,{typeKey:'kind',scoring:{wordEvidence:2}});
  const after=await createSearch(rows,{typeKey:'kind'});
  try{
    for(const query of ['inventory','panel','cheese','skål','Réserve','ABC','pnel','sark','cheese seasoning']){
      for(const allowedIds of [undefined,rows.filter((_,i)=>i%3!==0).map(x=>x.id)]){
        const options={includeItem:false,...(allowedIds?{allowedIds}:{})};
        for(const expression of [query,`NOT ${query}`,`${query} OR NOT ${query}`,`${query} NOT ${query}`]){
          assert.deepEqual(sortedIds(after.combined(expression,options)),sortedIds(before.combined(expression,options)),expression);
        }
      }
    }
    const found=after.nearfind('inventory').matches;
    assert.equal(found[0].id,'4');
    assert.ok(found.find(x=>x.id==='0').score>found.find(x=>x.id==='1').score);
    assert.equal(before.nearfind('inventory').matches.find(x=>x.id==='0').score,before.nearfind('inventory').matches.find(x=>x.id==='1').score);
    // Cutoffs remain developer-controlled. A score correction can legitimately
    // change membership at a higher custom cutoff; no universal claim is made.
    assert.notDeepEqual(sortedIds(after.nearfind('cheese',{threshold:.93})),sortedIds(before.nearfind('cheese',{threshold:.93})));
  }finally{before.dispose();after.dispose();}
});

test('selected literal-placement scorer agrees across JS, WASM, memory profiles, pruning and scopes',async()=>{
  const rows=['inventory panel','panel inventory','inventory spark','shark inventory','inventory',
    'cheese seasoning','creamy cheese seasoning','cheese','skål storage','storage skål','underskål housing',
    'Réserve item','item réserve','réserve','alfa beta north','beta alfa north',
    ...Array.from({length:300},(_,i)=>`ordinary catalog storage ${i}`)].map((text,id)=>({id:String(id),text,kind:'text'}));
  const queries=['inventory','panel','cheese','skål','Réserve','pnel','sark','beta alaf','cheese seasoning','storag'];
  const expected=new Map();
  for(const memory of ['fast','compact'])for(const prune of [true,false]){
    const native=await createSearch(rows,{memory,prune,typeKey:'kind'}),js=createNearfind(rows,{memory,prune});
    try{for(const query of queries)for(const threshold of [.53,.85,.95])for(const scoped of [false,true]){
      const allowedIds=scoped?rows.filter((_,i)=>i%3!==0).map(x=>x.id):null,set=allowedIds?new Set(allowedIds):null;
      const options={threshold,...(allowedIds?{allowedIds}:{})};
      const result=scores(native.nearfind(query,options));
      const reference=js.search(canonicalizeQuery(query),{threshold,...(set?{eligible:Uint8Array.from(rows,x=>Number(set.has(x.id)))}:{})}).map(({id,score})=>({id,score}));
      assert.deepEqual(result.map(x=>x.id),reference.map(x=>x.id),`${memory}/${prune}/${query}/${threshold}/${scoped}`);
      for(let i=0;i<result.length;i++)assert.ok(Math.abs(result[i].score-reference[i].score)<1e-12);
      const key=JSON.stringify([query,threshold,scoped]);
      if(expected.has(key))assert.deepEqual(result,expected.get(key));else expected.set(key,result);
      assert.deepEqual(scores(native.combined(query,options)),result);
    }}finally{native.dispose();js.dispose();}
  }
});
