import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../src/index.js';
import {createSearchClient} from '../src/client.js';
import {createSearchWorkerHandler} from '../src/search-worker.js';

const ids=result=>result.matches.map(match=>match.id);

test('strict whole-field identity preserves punctuation, Unicode, case, duplicates and scope',async()=>{
  // These strings were a collision regression case for the rejected native
  // index experiment. Complete identity remains required in the final scan.
  const collisionA='[$%V-(cf=B',collisionB='UBSb[vYZiz';
  const rows=[{id:'collision-b',code:collisionB},{id:'collision-a',code:collisionA},
    {id:'duplicate-a',code:collisionA},{id:'upper',code:'AbC-7',folded:'Élan'},
    {id:'lower',code:'abc-7',folded:'e\u0301lan'},{id:'plain',code:'ABC-7',folded:'ELAN'},
    {id:'contains',code:'prefix AbC-7 suffix',text:'prefix AbC-7 suffix'},
    {id:'unicode',code:'🧪-東京-7'},{id:'canon',code:'É-8'}];
  const index=await createSearch(rows,{fields:[{key:'code',match:'exact'},
    {key:'folded',typo:false,extent:'whole',caseSensitive:false},{key:'text',typo:false,extent:'contains',caseSensitive:true}]});
  try{
    for(const mode of ['nearfind','logical','combined']){
      assert.deepEqual(ids(index[mode](collisionA)),['collision-a','duplicate-a']);
      assert.deepEqual(ids(index[mode](collisionB)),['collision-b']);
      assert.deepEqual(ids(index[mode](collisionA,{allowedIds:['collision-b','duplicate-a']})),['duplicate-a']);
      assert.deepEqual(ids(index[mode]('AbC-7')),['upper','contains']);
      assert.deepEqual(ids(index[mode]('abc-7')),['lower']);
      assert.deepEqual(ids(index[mode]('ÉLAN')),['upper','lower']);
      assert.deepEqual(ids(index[mode]('ELAN')),['plain']);
      assert.deepEqual(ids(index[mode]('🧪-東京-7')),['unicode']);
      assert.deepEqual(ids(index[mode]('E\u0301-8')),['canon']);
      assert.deepEqual(ids(index[mode]('AbC')),['contains']);
    }
    assert.deepEqual(ids(index.logical('(AbC-7 OR abc-7)')),['upper','lower','contains']);
    assert.deepEqual(ids(index.logical('NOT (AbC-7 OR abc-7)',{allowedIds:['upper','lower','plain','contains']})),['plain']);
  }finally{index.dispose();}
});

test('whole exact fields retain compact NFA semantics for more than 64 alternatives',async()=>{
  const rows=['acegikm','bdfhjln','prefix acegikm suffix','acegikn','abcdefgh'];
  const index=await createSearch(rows,{match:'exact'});
  try{
    const expression='(a OR b)(c OR d)(e OR f)(g OR h)(i OR j)(k OR l)(m OR n)';
    assert.deepEqual(ids(index.logical(expression)),['0','1','3']);
    assert.deepEqual(ids(index.logical(expression,{allowedIds:['1','2']})),['1']);
    assert.deepEqual(ids(index.logical('NOT ('+expression+')')),['2','4']);
  }finally{index.dispose();}
});

test('prepared-clause reuse preserves all results and scores across cutoffs, scopes, modes and smart settings',async()=>{
  const rows=[{id:'one',text:'cheese seasoning creamy',kind:'text'},
    {id:'two',text:'bbq seasoning plain',kind:'text'},{id:'three',text:'cream cheese',kind:'text'},
    {id:'lower',text:'abc',kind:'identifier'},{id:'upper',text:'ABC',kind:'identifier'},
    {id:'url',text:'https://www.example.com/catalog',kind:'url'},
    ...Array.from({length:100},(_,i)=>({id:`f${i}`,text:`warehouse north package ${i}`,kind:'text'}))];
  const cached=await createSearch(rows,{typeKey:'kind'}),uncached=await createSearch(rows,{typeKey:'kind',maxPreparedQueryCacheBytes:0});
  try{
    const queries=['cheese NOT creamy','cheese NOT creamy','bbq NOT creamy','ABC','abc','ABC','example.com/catalog','seasnoing','cheese NOT creamy'];
    for(const mode of ['combined','nearfind','logical'])for(const query of queries){
      for(const options of [{},{threshold:.3},{threshold:.85,allowedIds:['two','three','lower','url']},{smart:false}]){
        const actual=cached[mode](query,options),expected=uncached[mode](query,options);
        assert.equal(actual.status,expected.status);
        assert.deepEqual(actual.matches,expected.matches,`${mode}/${query}/${JSON.stringify(options)}`);
      }
    }
    assert.ok(cached.metadata.preparedQueryCache.hits>0);
    assert.equal(cached.metadata.preparedQueryCache.resultCache,false);
    assert.ok(cached.metadata.memory.preparedQueryCacheBytes>0);
    assert.ok(cached.metadata.memory.retainedJsTypedArrayBytes>=cached.metadata.memory.preparedQueryCacheTypedArrayBytes);
    assert.equal(uncached.metadata.preparedQueryCache.hits,0);
    assert.equal(uncached.metadata.preparedQueryCache.entries,0);
    assert.equal(uncached.metadata.memory.preparedQueryCacheBytes,0);
    // Preparation is reusable, but scope and cutoff always execute afresh.
    assert.deepEqual(cached.combined('ABC',{allowedIds:[]}).matches,[]);
    assert.deepEqual(cached.combined('cheese NOT cheese').matches,[]);
  }finally{cached.dispose();uncached.dispose();}
});

test('prepared-clause cache evicts within its cap and yields to the active query workspace',async()=>{
  const rows=['alpha beta north','gamma delta south','epsilon zeta west','eta theta east','iota kappa store'];
  const settings={memory:'compact',maxQueryWorkspaceBytes:32*1024};
  const cached=await createSearch(rows,{...settings,maxPreparedQueryCacheBytes:2048}),uncached=await createSearch(rows,{...settings,maxPreparedQueryCacheBytes:0});
  try{
    for(const query of ['alpha','gamma','delta','theta','gamma','iota','alpha','eta','eta','eta','kappa','alpha beta gamma delta','x'.repeat(70),'alpha']){
      const actual=cached.combined(query),expected=uncached.combined(query);
      assert.equal(actual.status,expected.status,query);assert.deepEqual(actual.matches,expected.matches,query);
      assert.ok(cached.metadata.memory.preparedQueryCacheBytes<=2048);
    }
    assert.ok(cached.metadata.preparedQueryCache.evictions>0);
  }finally{cached.dispose();uncached.dispose();}
  for(const value of [-1,Infinity,NaN,1.5,'0'])await assert.rejects(createSearch(rows,{maxPreparedQueryCacheBytes:value}),/maxPreparedQueryCacheBytes/);
});

test('one-off typing prefixes retain bounded history rather than typed preparation',async()=>{
  const index=await createSearch(['alpha north','beta south','archived records']);
  try{
    for(let i=0;i<300;i++)index.combined(`prefix-${i}`);
    assert.equal(index.metadata.preparedQueryCache.entries,0);
    assert.ok(index.metadata.preparedQueryCache.historyEntries<=256);
    assert.ok(index.metadata.memory.preparedQueryHistoryBytes<=64*1024);
    assert.equal(index.metadata.memory.preparedQueryCacheTypedArrayBytes,0);
    const first=index.combined('alpha NOT archived').matches;
    assert.equal(index.metadata.preparedQueryCache.entries,0);
    index.combined('beta NOT archived');
    assert.equal(index.metadata.preparedQueryCache.entries,1);
    const before=index.metadata.preparedQueryCache.hits;
    assert.deepEqual(index.combined('alpha NOT archived').matches,first);
    assert.ok(index.metadata.preparedQueryCache.hits>before);
  }finally{index.dispose();}
});

test('worker preparation forwards the prepared-clause cache option, including zero',async()=>{
  const received=[];
  class ProtocolWorker{
    constructor(){this.handle=createSearchWorkerHandler({
      postMessage:message=>queueMicrotask(()=>this.onmessage?.({data:structuredClone(message)})),
      createIndex:async(catalog,options)=>{received.push(options.maxPreparedQueryCacheBytes);return{metadata:{},dispose(){}};},
    });}
    postMessage(message){queueMicrotask(()=>this.handle({data:structuredClone(message)}));}
    terminate(){}
  }
  for(const maxPreparedQueryCacheBytes of [0,4096]){
    const client=createSearchClient({workerFactory:()=>new ProtocolWorker(),maxPreparedQueryCacheBytes});
    try{await client.replace(['first']);}finally{client.dispose();}
  }
  assert.deepEqual(received,[0,4096]);
});
