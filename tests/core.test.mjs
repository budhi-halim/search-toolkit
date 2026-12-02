import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../src/index.js';
import {createCore} from '../src/core.js';
import {createNearfind,canonicalizeQuery} from './baseline/nearfind-v051.js';
import {createNearfind as createCurrentNearfind,prepareCatalog,exactRouteCosts} from '../src/vendor/nearfind.js';

const ids=r=>r.matches.map(m=>m.id);
const sorted=r=>ids(r).sort();
const leaf=text=>({text});

test('legacy alignment contract remains identical with legacy numeric and word-evidence settings',async()=>{
  const values=['cheese seasoning','bbq seasoning','creamy cheese','smoked paprika','spicy pepper','onion powder','garlic granules',
    'São Paulo','José Álvarez','Jörg Müller','Łódź Centrum','İstanbul İzmir','crème brûlée','résumé.docx','invoice-2025.pdf',
    'alpha_beta','device[12]','Vitamin C (500mg)','not for sale','cheese','chexse','chrese','cheesee','24983.10','24983.80','29813.10',
    'https://example.com/CasePath','https://example.com/casepath','test@example.com','Test@example.com','+62 812-3456-7890','SKU-1234','SKU-1243'];
  const queries=['chese seasoning','cheese seasnoing','chesse seasoning','cheees seasoning','cheese-seasoning','CH33SE seasoning','cheese',
    'chexse','bbq seasonin','garlic granule','onoin powder','Jsoe Alvarez','jorg muller','sao paulo','resumé.docx','24983.10',
    '24983.80','24983.!0','device{12}','Vitamin C (500mg)','test@example.com','Test@example.com','http://www.example.com/CasePath','+6281234567890','SKU-1243','unrelated xyz'];
  for(const memory of ['fast','compact']){
    // New releases intentionally refine numeric/word evidence. Pin their old
    // settings here to isolate the unchanged native alignment/route contract.
    const index=await createSearch(values,{memory,scoring:{numericComponentCap:Number.MAX_VALUE,wordEvidence:0}}),reference=createNearfind(values.map((text,id)=>({id:String(id),text})),{memory});
    try{
      for(const threshold of [0,0.53,0.8,1])for(const mask of [null,Uint8Array.from(values,(_,i)=>i%4!==0?1:0)])for(const query of queries){
        const expected=reference.search(canonicalizeQuery(query),{threshold,...(mask?{eligible:mask}:{})});
        const actual=index.nearfind(query,{threshold,...(mask?{allowedIds:values.flatMap((_,i)=>mask[i]?[String(i)]:[])}:{})}).matches;
        assert.deepEqual(actual.map(m=>m.id),expected.map(m=>m.id),`${memory} threshold=${threshold} query=${query}`);
        for(let i=0;i<actual.length;i++)assert.ok(Math.abs(actual[i].score-expected[i].score)<1e-12,`score changed: ${query}`);
        const combined=index.combined(query,{literal:true,threshold,...(mask?{allowedIds:values.flatMap((_,i)=>mask[i]?[String(i)]:[])}:{})});
        assert.deepEqual(combined.matches.map(m=>[m.id,m.score]),actual.map(m=>[m.id,m.score]));
      }
    }finally{index.dispose();reference.dispose?.();}
  }
});

test('one frozen scope preserves Boolean identities and branch-order scores',async()=>{
  const e=await createSearch(['cheese','chexse','chrese','cheesee','cheese seasoning','creamy','cream']);
  try{
    for(const options of [{},{allowedIds:['1','2','3','4','5','6']}]){
      assert.deepEqual(ids(e.combined('cheese NOT cheese',options)),[]);
      assert.deepEqual(e.combined('NOT NOT cheese',options).matches,e.combined('cheese',options).matches);
      assert.deepEqual(sorted(e.combined('cheese OR NOT cheese',options)),(options.allowedIds??['0','1','2','3','4','5','6']).sort());
      assert.deepEqual(e.combined('cheese AND creamy',options).matches,e.combined('creamy AND cheese',options).matches);
      assert.deepEqual(sorted(e.combined('NOT (cheese OR creamy)',options)),sorted(e.combined('NOT cheese AND NOT creamy',options)));
    }
    assert.ok(!ids(e.combined('cheese')).includes('2'));
    // Exact words and literal spans are both catalog evidence. Removing the
    // words helps "chrese", but "cheesee" still contains the literal query.
    const full=e.combined('cheese',{threshold:0}).matches.find(m=>m.id==='2').score;
    const wordsRemoved=e.combined('cheese',{threshold:0,allowedIds:['1','2','3','5','6']}).matches.find(m=>m.id==='2').score;
    assert.ok(wordsRemoved>full);
    assert.ok(wordsRemoved<0.53);
    // Remove every literal occurrence. Hidden rows must no longer compete
    // with the remaining fuzzy hypotheses, even when their words were indexed.
    assert.ok(ids(e.combined('cheese',{allowedIds:['1','2','5','6']})).includes('2'));
  }finally{e.dispose();}
});

test('exact field policy is identical across modes; AND can span fields but a phrase cannot',async()=>{
  const rows=[{id:'a',name:'cheese seasoning',code:'SKU-123',phone:'+62 812 340',price:'499'},
    {id:'b',name:'bbq seasoning',code:'sku-123',phone:'+62 812 341',price:'cheese'},
    {id:'c',name:'cheese',code:'seasoning',phone:'other',price:'SKU-123'}];
  const e=await createSearch(rows,{fields:[{key:'name'},{key:'code',typo:false,extent:'whole',caseSensitive:true},{key:'phone',type:'phone'},{key:'price',searchable:false}]});
  try{
    for(const mode of ['nearfind','logical','combined']){
      assert.deepEqual(ids(e[mode]('SKU-123')),['a']);assert.deepEqual(ids(e[mode]('sku-123')),['b']);assert.deepEqual(ids(e[mode]('SKU-12')),[]);assert.deepEqual(ids(e[mode]('SKU-124')),[]);
    }
    assert.deepEqual(ids(e.logical('cheese seasoning')),['a']);
    assert.deepEqual(ids(e.logical('cheese AND seasoning')),['a','c']);
    assert.deepEqual(ids(e.combined('chese AND SKU-123')),['a']);
    assert.deepEqual(ids(e.logical('499')),[]);
    assert.deepEqual(ids(e.combined('NOT SKU-123')),['b','c']);
  }finally{e.dispose();}
});

test('positive and neutral branches retain distributive ranking and neutral exclusion has no score boost',async()=>{
  const docs={rows:[{id:'0',item:'a',index:0},{id:'1',item:'b',index:1}],values:[{row:0,field:'text',text:'cheese creamy',typo:true,extent:'contains',caseSensitive:false},{row:1,field:'text',text:'cheese seasoning',typo:true,extent:'contains',caseSensitive:false}]};
  const e=await createCore(docs);
  try{
    const leaves=[leaf('chese'),leaf('bbq'),leaf('cheese')];
    const left={mode:'combined',leaves,nodes:[{op:'leaf',leaf:0},{op:'leaf',leaf:1,negated:true},{op:'or',left:0,right:1},{op:'leaf',leaf:2},{op:'and',left:2,right:3}],root:4};
    const right={mode:'combined',leaves,nodes:[{op:'leaf',leaf:0},{op:'leaf',leaf:2},{op:'and',left:0,right:1},{op:'leaf',leaf:1,negated:true},{op:'and',left:3,right:1},{op:'or',left:2,right:4}],root:5};
    assert.deepEqual(e.run(left).matches,e.run(right).matches);
    const all={mode:'combined',leaves:[leaf('chese')],nodes:[{op:'leaf',leaf:0},{op:'all'},{op:'or',left:0,right:1}],root:2};
    assert.ok(e.run(all).matches.every(m=>m.score!==null));
  }finally{e.dispose();}
});

test('large exact phrase NFA respects contains, whole, case and nested alternatives',async()=>{
  const options=Array.from({length:7},(_,i)=>`(x${i} OR Y${i})`).join(' ');
  const a=Array.from({length:7},(_,i)=>`x${i}`).join(' '),b=Array.from({length:7},(_,i)=>`Y${i}`).join(' ');
  const records=[{id:'a',value:a},{id:'b',value:b},{id:'c',value:`prefix ${a} suffix`},{id:'d',value:b.toLowerCase()}];
  for(const extent of ['contains','whole'])for(const caseSensitive of [false,true]){
    const e=await createSearch(records,{fields:[{key:'value',typo:false,extent,caseSensitive}]});
    try{assert.deepEqual(ids(e.logical(options)),extent==='contains'?(caseSensitive?['a','b','c']:['a','b','c','d']):(caseSensitive?['a','b']:['a','b','d']));}
    finally{e.dispose();}
  }
});

test('empty catalogs, disabled fields, strict cutoffs and native lifetime are explicit',async()=>{
  const e=await createSearch([]);assert.deepEqual(ids(e.combined('NOT missing')),[]);e.dispose();assert.throws(()=>e.combined('a'),/disposed/);
  const disabled=await createSearch([{id:'a',price:1}],{fields:[{key:'price',searchable:false}]});
  try{assert.deepEqual(ids(disabled.combined('NOT missing')),['a']);assert.deepEqual(ids(disabled.logical('*')),['a']);assert.deepEqual(ids(disabled.nearfind('x')),[]);}finally{disabled.dispose();}
  const exact=await createSearch(['abc'],{typo:false,extent:'whole'});
  try{assert.deepEqual(ids(exact.nearfind('abc',{threshold:1})),[]);assert.deepEqual(ids(exact.logical('abc',{threshold:1})),['0']);}finally{exact.dispose();}
});

test('0.5.2 completes exact token reorders within contiguous smart phrase windows',async()=>{
  const values=['alpha beta suffix','prefix beta alpha','alpha suffix beta','alpha beta','beta alpha suffix','  alpha beta suffix  ','alpha alpha beta suffix'];
  for(const memory of ['fast','compact']){
    const items=values.map((text,id)=>({text,id})),prepared=prepareCatalog(items,{memory});
    const routes=exactRouteCosts(prepared,'beta alpha');
    assert.ok(Math.abs(routes[0]-0.6)<1e-12); // swap + unfinished suffix
    assert.ok(Math.abs(routes[5]-0.92)<1e-12); // swap + leading/trailing padding
    assert.equal(routes[2],Infinity); // no unordered match across a gap
    assert.equal(exactRouteCosts(prepared,'beta alpha',false)[0],Infinity);
    const dup=exactRouteCosts(prepared,'alpha beta alpha');assert.ok(Number.isFinite(dup[6]));assert.equal(dup[0],Infinity);
    const native=await createSearch(values,{memory}),js=createCurrentNearfind(items,{memory});
    try{for(const query of ['beta alpha','alpha beta','alpha beta alpha','prefix alpha beta']){
      const a=native.nearfind(query).matches,b=js.search(query);
      assert.deepEqual(a.map(m=>m.index),b.map(m=>m.id));
      for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i].score-b[i].score)<1e-12);
    }}finally{native.dispose();}
  }
});

test('unfiltered and explicit all-row masks are score-identical after filtered component-cache reuse',async()=>{
  const first=['beef','cream','bbq','cheese','garlic','smoked','spicy'],second=['seasoning','powder','salt','sauce','blend','extract','flour'];
  const values=Array.from({length:320},(_,i)=>`${first[i%first.length]} ${second[Math.floor(i/first.length)%second.length]} batch ${i}`);
  values.push('beef seasoning smoked','beef seasoning spicy','cream powder organic');
  const all=values.map((_,i)=>String(i)),subset=all.filter((_,i)=>i%3!==0);
  for(const memory of ['fast','compact']){
    const e=await createSearch(values,{memory});
    try{for(const query of ['beef seasoning','seasoning beef','bbq seasonin','cream powder','powder cream','cream powder','beef','beef seasonng','seasoning beef']){
      const original=e.combined(query).matches;
      assert.deepEqual(e.combined(query,{allowedIds:all}).matches,original);
      e.combined(query,{allowedIds:subset});
      assert.deepEqual(e.combined(query).matches,original);
      assert.deepEqual(e.combined(query,{allowedIds:all}).matches,original);
    }}finally{e.dispose();}
  }
});
