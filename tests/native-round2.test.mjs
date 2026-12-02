import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../src/index.js';
import {createNearfind,canonicalizeQuery} from '../src/vendor/nearfind.js';

test('native six-word reorder records preserve JS, memory-mode and pruning parity',async()=>{
  const targets=['beef seasoning smoked','beef seasoning spicy','beer seasoning plain','beer seasoning roasted','beef and beer assorted sampler',
    'prefix beef seasoning suffix','beef seasoning archived beef seasoning fresh','alpha alpha beta suffix','prefix alpha beta alpha suffix',
    'alpha gamma beta','basil paste plain','cream powder organic','powder cream'];
  const values=[...targets,...Array.from({length:300},(_,i)=>`catalog filler ${i}`)];
  const queries=['seasoning beev','seasoning beeg','seasoning beef','alpha beta alpa','alpa beta alpha','paste basli','powder creem','prefix seasoning beev'];
  const full=values.map((_,i)=>String(i)),masks=[null,full,full.filter((_,i)=>i%4!==0)],expected=new Map();
  for(const memory of ['fast','compact'])for(const prune of [false,true]){
    const native=await createSearch(values,{memory,prune}),js=createNearfind(values.map((text,id)=>({text,id:String(id)})),{memory,prune});
    try{for(const query of queries)for(let maskIndex=0;maskIndex<masks.length;maskIndex++){
      const allowed=masks[maskIndex],wanted=allowed?new Set(allowed):null,eligible=allowed?Uint8Array.from(values,(_,i)=>wanted.has(String(i))?1:0):null;
      const actual=native.nearfind(query,{...(allowed?{allowedIds:allowed}:{})}).matches.map(({id,score})=>({id,score}));
      const reference=js.search(canonicalizeQuery(query),{...(eligible?{eligible}:{})}).map(({id,score})=>({id,score}));
      assert.deepEqual(actual.map(m=>m.id),reference.map(m=>m.id),`${memory}/${prune}/${query}`);
      for(let i=0;i<actual.length;i++)assert.ok(Math.abs(actual[i].score-reference[i].score)<1e-12);
      const key=JSON.stringify([query,maskIndex]);
      if(!expected.has(key))expected.set(key,actual);
      else assert.deepEqual(actual,expected.get(key),`native pruning/memory changed scores: ${query}`);
      if(query==='seasoning beev'&&!allowed)assert.ok(actual.some(m=>m.id==='0')&&actual.some(m=>m.id==='1'));
    }}finally{native.dispose();}
  }
});

test('selected native UTF16 field representation preserves case, normalization and literal spacing',async()=>{
  const rows=[{id:'a',normal:'CAFÉ  nitrate',exact:'AbC-7',folded:'Élan'},
    {id:'b',normal:'café nitrate',exact:'ABC-7',folded:'élan'},
    {id:'c',normal:'cafe\u0301 nitrate',exact:'abc-7',folded:'ELAN'}];
  const e=await createSearch(rows,{fields:[{key:'normal',typo:false,extent:'contains'},{key:'exact',match:'exact'},{key:'folded',typo:false,extent:'whole',caseSensitive:false}]});
  try{
    const ids=r=>r.matches.map(m=>m.id);
    assert.deepEqual(ids(e.logical('café  nitrate')),['a']);assert.deepEqual(ids(e.logical('CAFÉ nitrate')),['b','c']);
    for(const mode of ['logical','combined','nearfind']){
      assert.deepEqual(ids(e[mode]('AbC-7')),['a']);assert.deepEqual(ids(e[mode]('ABC-7')),['b']);assert.deepEqual(ids(e[mode]('abc-7')),['c']);
      assert.deepEqual(ids(e[mode]('ÉLAN')),['a','b']);assert.deepEqual(ids(e[mode]('ELAN')),['c']);
    }
  }finally{e.dispose();}
});

test('controlled whole-word evidence matches JS and preserves pruning, profiles and external scope',async()=>{
  const rows=['paume registre east','paume registre west','pomme paume registre central','pomme registre north',
    'paku barang north','palu barang west','paku palu barang central','sol lager north','stol sol lager central',
    'cable inventory north','table inventory east','cable table inventory central','café nitrate','Élan','ELAN',
    'foo@example.com','24983.10','24983.80','AbC','ABC'].map((text,id)=>({id:String(id),text,kind:/[@\d]/u.test(text)?'identifier':'text'}));
  rows.push({id:'text-l',text:'lll',kind:'text'},{id:'code-l',text:'lll',kind:'identifier'});
  for(let i=0;i<300;i++)rows.push({id:`f${i}`,text:`filler catalog ${i}`,kind:'text'});
  const queries=['pame','pku','pau','dol','cabl','ablie','iii','AbC','ABC','café','cafe','Élan','ELAN','café nitrate','24983.10','foo@example.com'];
  const scopes=[null,rows.filter((_,i)=>i%3!==0).map(x=>x.id)],expected=new Map();
  for(const memory of ['fast','compact'])for(const prune of [false,true]){
    const settings={memory,prune,scoring:{wordEvidence:1}},native=await createSearch(rows,{...settings,typeKey:'kind'}),js=createNearfind(rows,settings);
    try{for(const query of queries)for(let scope=0;scope<scopes.length;scope++){
      const allowed=scopes[scope],set=allowed?new Set(allowed):null,eligible=set?Uint8Array.from(rows,row=>set.has(row.id)?1:0):null;
      const actual=native.nearfind(query,{...(allowed?{allowedIds:allowed}:{})}).matches.map(({id,score})=>({id,score}));
      const reference=js.search(canonicalizeQuery(query,{kind:'identifier'}),{...(eligible?{eligible}:{})}).map(({id,score})=>({id,score}));
      assert.deepEqual(actual.map(x=>x.id),reference.map(x=>x.id),`${memory}/${prune}/${scope}/${query}`);
      for(let i=0;i<actual.length;i++)assert.ok(Math.abs(actual[i].score-reference[i].score)<1e-12,query);
      const key=JSON.stringify([query,scope]);if(!expected.has(key))expected.set(key,actual);else assert.deepEqual(actual,expected.get(key),`native cache/pruning changed ${query}`);
      if(!allowed&&query==='pame')assert.ok(['0','1','2'].every(id=>actual.some(x=>x.id===id)));
      if(!allowed&&query==='pku')assert.ok(['4','6'].every(id=>actual.some(x=>x.id===id)));
    }
    assert.deepEqual(native.combined('pame NOT pame').matches,[]);
    assert.deepEqual(native.combined('NOT NOT pame').matches,native.combined('pame').matches);
    }finally{native.dispose();}
  }
});

test('selected exact-word dominance respects eligible scope, identity floors and literal partials',async()=>{
  const rows=[{id:'bowl',text:'skål inventory north',kind:'text'},{id:'shell',text:'skal inventory south',kind:'text'},
    {id:'partial-bowl',text:'underskål housing',kind:'text'},{id:'bridge',text:'most shelf',kind:'text'},{id:'drink',text:'mošt shelf',kind:'text'},
    {id:'table',text:'masa order',kind:'text'},{id:'tongs',text:'maşa order',kind:'text'},{id:'oast',text:'oast',kind:'text'},{id:'roasted',text:'roasted beans',kind:'text'}];
  const acrossConfigurations=new Map();
  for(const memory of ['fast','compact'])for(const prune of [false,true]){
    const settings={memory,prune,scoring:{wordEvidence:2}},native=await createSearch(rows,{...settings,typeKey:'kind'}),js=createNearfind(rows,settings);
    try{
      for(const query of ['skål','most','masa','oast','skal','maşa'])for(const allowed of [null,['shell','drink','tongs','roasted']]){
        const set=allowed?new Set(allowed):null,eligible=set?Uint8Array.from(rows,row=>set.has(row.id)?1:0):null;
        const actual=native.nearfind(query,{...(allowed?{allowedIds:allowed}:{})}).matches.map(({id,score})=>({id,score}));
        const reference=js.search(query,{...(eligible?{eligible}:{})}).map(({id,score})=>({id,score}));
        assert.deepEqual(actual.map(x=>x.id),reference.map(x=>x.id));for(let i=0;i<actual.length;i++)assert.ok(Math.abs(actual[i].score-reference[i].score)<1e-12);
        const key=JSON.stringify([query,allowed]);
        if(!acrossConfigurations.has(key))acrossConfigurations.set(key,actual);
        else assert.deepEqual(actual,acrossConfigurations.get(key),`selected word evidence changed across memory/pruning: ${query}`);
      }
      const bowl=native.nearfind('skål').matches.map(x=>x.id);assert.ok(bowl.includes('bowl')&&bowl.includes('partial-bowl'));assert.ok(!bowl.includes('shell'));
      assert.ok(native.nearfind('most',{allowedIds:['drink']}).matches.some(x=>x.id==='drink'));
      assert.ok(!native.nearfind('most').matches.some(x=>x.id==='drink'));
      assert.ok(native.nearfind('oast').matches.some(x=>x.id==='roasted'));
      assert.ok(!native.combined('NOT oast').matches.some(x=>x.id==='roasted'));
      assert.deepEqual(native.combined('most NOT most').matches,[]);
      assert.deepEqual(native.combined('NOT NOT most').matches,native.combined('most').matches);
    }finally{native.dispose();}
  }
  // A normalized exact word with a nonzero raw-identity floor must not activate
  // the stronger competition rule. It is not a true literal identity.
  const codes=[{id:'a',text:'abc',kind:'identifier'},{id:'b',text:'ABX',kind:'identifier'}];
  const one=await createSearch(codes,{typeKey:'kind',scoring:{wordEvidence:1}}),two=await createSearch(codes,{typeKey:'kind',scoring:{wordEvidence:2}});
  try{assert.deepEqual(two.nearfind('ABC',{threshold:0}).matches,one.nearfind('ABC',{threshold:0}).matches);}finally{one.dispose();two.dispose();}
});

test('oversized substitution tables are rejected before native upload and leave the index usable',async()=>{
  for(const memory of ['fast','compact']){
    const e=await createSearch(['abcdefghijklmnopqrstuvwxyz','ordinary catalog'],{memory,maxQueryWorkspaceBytes:32*1024});
    try{
      const expected=e.combined('ordinary').matches,before=e.metadata.memory;
      const refused=e.combined('x'.repeat(512));
      assert.equal(refused.status,'invalid');assert.equal(refused.diagnostics[0].code,'too_complex');
      assert.match(refused.diagnostics[0].message,/substitution tables/);
      assert.equal(e.memoryBytes,before.wasmCommittedBytes);
      assert.equal(e.metadata.memory.bridgeBufferBytes,before.bridgeBufferBytes);
      assert.deepEqual(e.combined('ordinary').matches,expected);
    }finally{e.dispose();}
  }
});

test('native column and component budgets reject costly queries without poisoning later searches',async()=>{
  // A deep trie needs a column per prefix. Compact traversal reuses three rows,
  // so this same query fits the explicit budget there without changing logic.
  for(const memory of ['fast','compact']){
    const e=await createSearch(['alpha '+'x'.repeat(1000),'beta north'],{memory,maxQueryWorkspaceBytes:256*1024});
    try{
      const before=e.memoryBytes,result=e.combined('alpha '.repeat(20).trim());
      assert.equal(result.status,memory==='fast'?'invalid':'valid');
      if(memory==='fast'){
        assert.equal(result.diagnostics[0].code,'too_complex');assert.match(result.diagnostics[0].message,/native caches/);
        assert.equal(e.memoryBytes,before);
      }
      assert.equal(e.combined('alpha').status,'valid');
      assert.ok(e.combined('alpha').matches.some(m=>m.id==='0'));
    }finally{e.dispose();}
  }
  const words=Array.from({length:100},(_,i)=>String.fromCharCode(97+Math.floor(i/26),97+i%26));
  const rows=words.flatMap(word=>[word+' storage north',word+' storage south']);
  const e=await createSearch(rows,{memory:'compact',maxQueryWorkspaceBytes:256*1024});
  try{
    const before=e.memoryBytes,refused=e.combined(words.slice(0,80).join(' '));
    assert.equal(refused.status,'invalid');assert.equal(refused.diagnostics[0].code,'too_complex');
    assert.match(refused.diagnostics[0].message,/native caches/);assert.equal(e.memoryBytes,before);
    assert.equal(e.combined('storage').status,'valid');
  }finally{e.dispose();}
});

test('retained native caches remain part of the workspace budget on later smaller-component queries',async()=>{
  const words=Array.from({length:100},(_,i)=>String.fromCharCode(97+Math.floor(i/26),97+i%26));
  const rows=words.flatMap(word=>[word+' storage north',word+' storage south']);
  const options={memory:'compact',maxQueryWorkspaceBytes:256*1024};
  const used=await createSearch(rows,options),fresh=await createSearch(rows,options);
  try{
    const short=used.combined('storage').matches;
    assert.equal(used.combined(words.slice(0,40).join(' ')).status,'valid');
    const before=used.memoryBytes,query='x'.repeat(400),refused=used.combined(query);
    assert.equal(refused.status,'invalid');assert.equal(refused.diagnostics[0].code,'too_complex');
    assert.equal(used.memoryBytes,before);
    // A fresh index can fit this request; it has no earlier component cache.
    assert.equal(fresh.combined(query).status,'valid');
    assert.deepEqual(used.combined('storage').matches,short);
  }finally{used.dispose();fresh.dispose();}
});
