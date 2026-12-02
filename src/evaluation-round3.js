/** Round 3: importance-aware, engine-independent authored fixtures.
 * No search engine, score, cutoff or measured outcome is imported here. */
import {mutate} from './evaluation.js';
import {mix,buildCatalog} from './catalog.js';
export const ROUND3_VERSION='3.0-frozen';
export const ROUND3_SEEDS=Object.freeze({development:0x173b04d,holdout:0x2c59187});
const norm=x=>String(x).normalize('NFC').toLowerCase();
const unique=x=>[...new Set(x)];
const difference=(a,b)=>a.filter(x=>!b.includes(x));
const intersection=(a,b)=>a.filter(x=>b.includes(x));
const ids=rows=>rows.map(x=>x.id);
export function shuffle(rows,seed){const a=[...rows];for(let i=a.length-1;i>0;i--){seed=mix(seed+i*47);const j=seed%(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}
const literal=(items,q)=>items.filter(x=>norm(x.text).includes(norm(q))).map(x=>x.id);
// Independent unit-cost optimal-string-alignment distance. Used only to label
// identifiability under the declared one-operation generator, never to rank.
export function unitEdits(left,right){
 const a=[...norm(left)],b=[...norm(right)],rows=Array.from({length:a.length+1},()=>new Array(b.length+1).fill(0));
 for(let i=0;i<=a.length;i++)rows[i][0]=i;for(let j=0;j<=b.length;j++)rows[0][j]=j;
 for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){
  rows[i][j]=Math.min(rows[i-1][j]+1,rows[i][j-1]+1,rows[i-1][j-1]+Number(a[i-1]!==b[j-1]));
  if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])rows[i][j]=Math.min(rows[i][j],rows[i-2][j-2]+1);
 }return rows[a.length][b.length];
}
// Small authored spelling pools. Labels are not a claim of dictionary completeness.
// Development and holdout use disjoint target terms, with a shared experiment design.
const POOLS=[
 ['en','dispatch',['canvas/canvass','folder/holder'],['planet/planer','basket/gasket']],
 ['fr','réserve',['chambre/chance','région/religion'],['plume/pluie','tasse/masse']],
 ['id','kiriman',['kapal/kepal','beras/berat'],['panas/pantas','surat/syarat']],
 ['es','almacén',['canto/santo','libro/libre'],['plato/plata','marco/barco']],
 ['pt','reserva',['porta/porca','folha/bolha'],['tempo/templo','farol/fatal']],
 ['de','Bestand',['Boden/Bogen','Bücher/Tücher'],['Flasche/Fläche','Schale/Schule']],
 ['nl','opslag',['kamer/hamer','stoel/staal'],['broek/brood','water/kater']],
 ['sv','förråd',['bok/bod','ficka/flicka'],['boken/boven','märke/mörke']],
 ['da','lagersted',['brød/brud','hytte/hylde'],['heste/feste','bille/bilde']],
 ['fi','varasto',['omena/omera','maito/maino'],['kirja/virja','lehti/lahti']],
 ['pl','magazyn',['lista/lisca','rower/rowek'],['butelka/butelki','mleko/mleki']],
 ['cs','zásoba',['karta/karpa','město/místo'],['okno/oko','kniha/knihy']],
 ['ro','depozit',['floare/soare','pahar/pazar'],['cheie/chele','frate/brate']],
 ['tr','depo',['kitap/hitap','deniz/beniz'],['çanta/çanlı','çiçek/çilek']],
 ['vi','kho',['đường/đương','trăng/trắng'],['mận/mặn','biển/biên']],
 ['hu','raktár',['alma/álma','kert/kért'],['levél/levés','ablak/ablac']],
];
export const ROUND3_LANGUAGES=Object.freeze(POOLS.map(p=>p[0]));
export const PRIORITIES=Object.freeze(['core','extended','stress']);
const CORE_ERRORS=['exact','deletion','insertion','substitution','keyboard-neighbor','transposition','repetition','visual-confusion','unicode-presentation'];
const STRESS_ERRORS=['two-edits','three-edits'];
function plausibleWordRows(items,q,{context}={}){
 const tokens=unique(items.flatMap(x=>norm(x.text).match(/[\p{L}\p{M}]+/gu)??[]));
 const exact=literal(items,context?`${q} ${context}`:q);
 if(exact.length)return exact;
 const possible=tokens.filter(t=>unitEdits(q,t)<=1);
 return items.filter(x=>possible.some(t=>context?norm(x.text).includes(`${t} ${norm(context)}`):(norm(x.text).match(/[\p{L}\p{M}]+/gu)??[]).includes(t))).map(x=>x.id);
}
function packCases(pack){let count=0;return c=>{pack.cases.push({id:`${pack.id}-${++count}`,family:pack.id,category:pack.category,language:pack.language,rankingLabel:'complete',priority:'core',modes:['combined'],...c});};}

function wordPacks(split){
 const packs=[];
 for(let li=0;li<POOLS.length;li++){
  const[language,context,dev,hold]=POOLS[li],pairs=split==='development'?dev:hold;
  for(let pi=0;pi<pairs.length;pi++){
   const[a,b]=pairs[pi].split('/'),seed=mix(ROUND3_SEEDS[split]+li*1009+pi*479),family=`r3-${split}-words-${language}-${pi}`;
   const items=[
    {id:family+'-a0',text:a},{id:family+'-a1',text:`${a} ${context} north`},{id:family+'-a2',text:`portable ${a} ${context} refill`},
    {id:family+'-b0',text:b},{id:family+'-b1',text:`${b} ${context} east`},{id:family+'-b2',text:`portable ${b} ${context} reserve`},
    {id:family+'-both',text:`${a} ${b} ${context} shared`},{id:family+'-context',text:`${context} receipt`},{id:family+'-other',text:'quartz walnut station'},
   ];
   const pack={id:family,split,cohort:'word-contrasts',category:'words',language,items,options:{},cases:[],ambiguous:[],familyCount:1},add=packCases(pack);
   for(let direction=0;direction<2;direction++){
    const target=direction?b:a,other=direction?a:b,source=literal(items,target),protectedIds=difference(literal(items,other),source),contextIds=literal(items,context);
    for(let k=0;k<CORE_ERRORS.length+STRESS_ERRORS.length;k++){
     const typo=[...CORE_ERRORS,...STRESS_ERRORS][k],priority=STRESS_ERRORS.includes(typo)?'stress':'core',q=typo==='exact'?target:mutate(target,typo,seed+direction*7013+k*139);
     if(!q||q===target&&typo!=='exact')continue;
     const identifiable=typo==='exact'||unitEdits(q,target)<=1&&unitEdits(q,other)>1;
     const common={target,mutated:q,typo,direction,priority,protectedLabel:identifiable?'identifiable-under-one-edit-model':'ambiguous',rankingLabel:identifiable?'complete':'ambiguous'};
     const typed=literal(items,q),collision=intersection(typed,protectedIds);
     if(collision.length||[...q].length<2){
      pack.ambiguous.push({...common,id:`${family}-ambiguous-${direction}-${typo}`,query:q,sourceIds:source,alternateIds:collision,reason:'Declared before scoring: the typed substring literally names an alternative, or has fewer than two code points.'});
      if(typed.length)add({...common,query:q,expectedIds:typed,acceptableTopIds:typed,literalMustRecover:true,priority:'core',kind:'literal-collision-preservation',rankingLabel:'ambiguous',modes:['nearfind','combined']});
      continue;
     }
     const complete=priority==='core'&&unitEdits(q,target)<=1;
     add({...common,query:q,expectedIds:source,acceptableTopIds:complete?plausibleWordRows(items,q):source,rankingLabel:complete?'complete':'ambiguous',kind:'word-retrieval',literalMustRecover:typo==='exact',fullValueIds:typo==='exact'?items.filter(x=>norm(x.text)===norm(q)).map(x=>x.id):undefined,modes:['nearfind','combined']});
     const phrase=`${q} ${context}`,phraseSources=literal(items,`${target} ${context}`);
     add({...common,query:phrase,expectedIds:phraseSources,acceptableTopIds:complete?plausibleWordRows(items,q,{context}):phraseSources,rankingLabel:complete?'complete':'ambiguous',kind:'phrase-retrieval',literalMustRecover:typo==='exact',modes:['nearfind','combined']});
     if(protectedIds.length){
      add({...common,query:`NOT ${q}`,negativeQuery:q,blockedIds:source,protectedIds,kind:'word-exclusion',rankingLabel:'ambiguous'});
      const remain=difference(contextIds,source);
      add({...common,query:`${context} NOT ${q}`,negativeQuery:q,expectedIds:remain,acceptableTopIds:remain,blockedIds:source,protectedIds,kind:'context-with-exclusion'});
     }
     if(['exact','deletion','transposition','two-edits'].includes(typo)){
      add({...common,priority:typo==='two-edits'?'stress':'extended',query:`${context} ${q}`,expectedIds:phraseSources,acceptableTopIds:phraseSources,kind:'reordered-phrase',literalMustRecover:false});
     }
    }
    const qa=mutate(target,'transposition',seed+direction+307)??target;
    const expected=unique([...literal(items,`${target} ${context}`),...literal(items,`${other} ${context}`)]).filter(id=>!id.endsWith('both'));
    add({query:`(${qa} OR ${other}) ${context} NOT shared`,expectedIds:expected,acceptableTopIds:expected,kind:'nested-alternatives',typo:'multiple-clauses',priority:'extended',target});
   }
   pack.items=shuffle(items,seed+0x5abc);packs.push(pack);
  }
 }
 return packs;
}
const digits=(seed,n)=>Array.from({length:n},(_,i)=>String(mix(seed+i*619)%10)).join('');
const word=seed=>(mix(seed)+0x100000000).toString(36);
const NAMES={development:['Élodie Martin','Bima Prakoso','Sofía Alvarez','Miklós Farkas','İlker Aydın','Thảo Nguyễn','Jürgen Weber','Łukasz Kowal'],holdout:['Anaëlle Bernard','Ratna Wibowo','Lucía Herrera','Ágnes Balogh','Çağla Yılmaz','Hạnh Trần','Günther Becker','Żaneta Wójcik']};
const TYPES=[['names','name'],['addresses','address'],['phones','phone'],['emails','email'],['urls','url'],['files','identifier'],['amounts','identifier'],['codes','identifier']];
function identity(category,split,i,seed){
 const h=word(seed),n=digits(seed,10),host=`${word(seed+13)}-${word(seed+41)}.example`;
 if(category==='names')return `${NAMES[split][i%8]} ${h}`;
 if(category==='addresses')return `${10+i*17} ${NAMES[split][i%8].split(' ')[0]} Avenue, ${digits(seed+71,5)} sector ${h}`;
 if(category==='phones')return `+${[62,49,31,46,48,33,84,90][i%8]} ${n.slice(0,3)} ${n.slice(3,6)} ${n.slice(6)}`;
 if(category==='emails')return `${h}.supply+${word(seed+53)}@${host}`;
 if(category==='urls')return `https://${i%2?'www.':''}${host}/dispatch/${h}/${word(seed+57)}`;
 if(category==='files')return `./shipments/${h}/${word(seed+79)}.${['json','csv','pdf','toml'][i%4]}`;
 if(category==='amounts')return `${['NOK','AUD','cm','mL'][i%4]} ${digits(seed,6)}.${digits(seed+99,2)}`;
 return `REF-${h.toUpperCase()}[S${i+3}]`;
}
function identityPacks(split){
 const packs=[];
 for(let ci=0;ci<TYPES.length;ci++){
  const[category,type]=TYPES[ci],pack={id:`r3-${split}-${category}`,split,cohort:'identities',category,language:'structured',items:[],options:{typeKey:'kind',matchKey:'match'},cases:[],ambiguous:[],familyCount:8};
  const fs=Array.from({length:8},(_,i)=>{const seed=mix(ROUND3_SEEDS[split]+ci*2107+i*503);return{family:`${pack.id}-${i}`,seed,i,text:identity(category,split,i,seed)};});
  for(const f of fs)pack.items.push({id:f.family,text:f.text,kind:type,match:category==='codes'?'exact':'typo'},{id:f.family+'-neighbor',text:mutate(f.text,'substitution',f.seed+173),kind:type,match:category==='codes'?'exact':'typo'},{id:f.family+'-other',text:identity(category,split,f.i,mix(f.seed+909)),kind:type,match:category==='codes'?'exact':'typo'});
  const add=packCases(pack);
  for(const f of fs){
   const common={family:f.family,target:f.text};
   for(const typo of [...CORE_ERRORS,'accidental-shift','separator-change',...STRESS_ERRORS]){
    const q=typo==='exact'?f.text:mutate(f.text,typo,f.seed+typo.length*43);if(!q||q===f.text&&typo!=='exact')continue;
    const collisions=pack.items.filter(x=>x.id!==f.family&&norm(x.text)===norm(q)).map(x=>x.id);
    if(collisions.length&&category!=='codes'){pack.ambiguous.push({...common,typo,query:q,alternateIds:collisions,reason:'Typed query equals another complete catalog identity before scoring.'});continue;}
    const exact=category==='codes',expected=exact?pack.items.filter(x=>x.text===q).map(x=>x.id):[f.family];
    const acceptable=typo==='exact'?expected:pack.items.filter(x=>unitEdits(q,x.text)<=1).map(x=>x.id);
    add({...common,query:q,expectedIds:expected,acceptableTopIds:acceptable.length?acceptable:expected,rankingLabel:STRESS_ERRORS.includes(typo)?'ambiguous':'complete',typo,priority:exact?'core':STRESS_ERRORS.includes(typo)?'stress':'core',kind:exact?'exact-field-policy':'identity-retrieval',literalMustRecover:typo==='exact',fullValueIds:typo==='exact'?expected:undefined,contractExpectedIds:exact?expected:undefined,contract:exact,modes:['nearfind','combined']});
   }
   const missing=identity(category,split,(f.i+3)%8,mix(f.seed+95337));
   add({...common,query:missing,expectedIds:[],absence:true,kind:category==='codes'?'exact-field-policy':'declared-absent',typo:'absent-value',priority:'core',contract:category==='codes',contractExpectedIds:category==='codes'?[]:undefined,modes:['nearfind','combined']});
   if(category==='urls')add({...common,query:f.text.replace(/^https:/,'http:').replace('://www.', '://'),expectedIds:[f.family],acceptableTopIds:[f.family],kind:'identity-presentation',typo:'protocol-presentation',priority:'core',modes:['nearfind','combined']});
   if(category==='phones')add({...common,query:f.text.replaceAll(' ',''),expectedIds:[f.family],acceptableTopIds:[f.family],kind:'identity-presentation',typo:'phone-formatting',priority:'core',modes:['nearfind','combined']});
  }
  // Complete labels for selected nearby identity exclusion tasks, with the source
  // evaluated independently of the positive branch to isolate false exclusions.
  for(const f of fs)if(category!=='codes')for(const typo of ['exact','transposition']){
   const q=typo==='exact'?f.text:mutate(f.text,typo,f.seed+451);if(!q)continue;
   const protectedIds=[f.family+'-neighbor',f.family+'-other'];
   if(protectedIds.some(id=>norm(pack.items.find(x=>x.id===id).text).includes(norm(q))))continue;
   const identifiable=typo==='exact'||protectedIds.every(id=>unitEdits(q,pack.items.find(x=>x.id===id).text)>1);
   add({family:f.family,target:f.text,query:`NOT ${q}`,negativeQuery:q,blockedIds:[f.family],protectedIds,protectedLabel:identifiable?'identifiable-under-one-edit-model':'ambiguous',kind:'identity-exclusion',typo,rankingLabel:'ambiguous',priority:'core'});
  }
  pack.items=shuffle(pack.items,ROUND3_SEEDS[split]+ci*131);packs.push(pack);
 }
 return packs;
}

function contractPacks(split){
 const packs=[];
 for(let i=0;i<16;i++){
  const language=POOLS[i][0],[a,b]=(split==='development'?POOLS[i][2]:POOLS[i][3])[0].split('/'),context=POOLS[i][1],family=`r3-${split}-contract-${i}`;
  const rows=[
   {id:family+'-a',name:`${a} ${context}`,note:'approved north',code:`ID-${split[0].toUpperCase()}-${i+31}[A]`,hidden:'hidden-only needle'},
   {id:family+'-b',name:`${b} ${context}`,note:'approved south',code:`ID-${split[0].toUpperCase()}-${i+31}[B]`,hidden:'hidden-only needle'},
   {id:family+'-c',name:`Vitamin C (${300+i}mg)`,note:'pending north',code:`ID-${i+31}[C]`,hidden:'secret search value'},
   {id:family+'-d',name:'salt and pepper',note:'pending south',code:`literal*${i}?`,hidden:'unsearchable'},
  ];
  const pack={id:family,split,cohort:'contracts',category:'records',language,layout:'records',items:rows,options:{fields:[{key:'name',typo:false},{key:'note',typo:false},{key:'code',typo:false,extent:'whole',caseSensitive:true},{key:'hidden',searchable:false}]},cases:[],ambiguous:[],familyCount:1},add=packCases(pack),all=ids(rows);
  const p=q=>rows.filter(r=>norm(r.name).includes(norm(q))||norm(r.note).includes(norm(q))||r.code===q).map(r=>r.id),and=(a,b)=>intersection(a,b),or=(a,b)=>unique([...a,...b]);
  const scenarios=[
   ['',all],['*',all],[a,p(a)],[`${a} AND approved`,and(p(a),p('approved'))],[`${a} OR ${b} NOT south`,difference(or(p(a),p(b)),p('south'))],
   [`(${a} OR ${b}) ${context}`,or(p(`${a} ${context}`),p(`${b} ${context}`))],
   [`(${a} AND ${b}) ${context}`,and(p(`${a} ${context}`),p(`${b} ${context}`))],
   [`(${a} NOT ${b}) ${context}`,difference(p(`${a} ${context}`),p(`${b} ${context}`))],
   [`NOT NOT ${a}`,p(a)],[`${a} NOT ${a}`,[]],[`${a} OR NOT ${a}`,all],
   [`${a} AND *`,p(a)],[`Vitamin C (${300+i}mg)`,p(`Vitamin C (${300+i}mg)`)],['salt and pepper',p('salt and pepper')],
   ['hidden-only needle',[]],[`${a} ${context} approved`,[]],
   [rows[0].code,[rows[0].id]],[rows[0].code.toLowerCase(),[]],[rows[0].code.slice(0,-1),[]],[rows[3].code,[rows[3].id]],
  ];
  for(const[query,expected]of scenarios)add({query,contract:true,contractExpectedIds:expected,expectedIds:undefined,acceptableTopIds:undefined,typo:'exact',kind:'language-field-contract',priority:'core',rankingLabel:'ambiguous',modes:['logical','combined']});
  const allowed=[rows[0].id,rows[2].id];
  for(const[query,expected]of [['',allowed],['*',allowed],[`NOT ${a}`,difference(allowed,p(a))],[`${a} OR NOT ${a}`,allowed],[rows[1].code,[]]])add({query,queryOptions:{allowedIds:allowed},contract:true,contractExpectedIds:expected,typo:'exact',kind:'external-scope-contract',priority:'core',rankingLabel:'ambiguous',modes:['logical','combined']});
  pack.items=shuffle(rows,ROUND3_SEEDS[split]+i*179);packs.push(pack);
 }
 return packs;
}

export function buildRound3Packs(split='development'){
 if(!(split in ROUND3_SEEDS))throw Error('Unknown Round3 split');
 return[...wordPacks(split),...identityPacks(split),...contractPacks(split)];
}
export function buildRound3Large(split='development',size=20000){
 const packs=buildRound3Packs(split).filter(p=>p.cohort!=='contracts');
 const anchors=packs.flatMap(p=>p.items.map(x=>({...x,kind:x.kind??'text',match:x.match??'typo'})));
 const filler=buildCatalog({layout:'mixed',size:size-anchors.length}).items.map((x,i)=>typeof x==='string'?{id:`r3-background-${i}`,text:x,kind:'text',match:'typo'}:{...x,id:`r3-background-${i}`});
 const cases=[];
 for(const p of packs)if(p.cohort==='word-contrasts'){
  for(const kind of ['word-retrieval','phrase-retrieval','word-exclusion','context-with-exclusion']){
   const c=p.cases.find(c=>c.kind===kind&&c.typo==='transposition'&&c.direction===0);if(c)cases.push({...c,rankingLabel:'source-only'});
  }
 }else for(const family of unique(p.cases.map(c=>c.family)).slice(0,4))for(const kind of ['identity-retrieval','identity-exclusion','declared-absent','exact-field-policy']){
  const c=p.cases.find(c=>c.family===family&&c.kind===kind&&(c.typo==='transposition'||c.typo==='absent-value'));if(c)cases.push({...c,rankingLabel:'source-only'});
 }
 return{id:`r3-${split}-large`,split,cohort:'large',category:'mixed',language:'mixed',layout:'mixed',items:shuffle([...anchors,...filler],ROUND3_SEEDS[split]+0xdead),options:{typeKey:'kind',matchKey:'match'},cases,ambiguous:[],familyCount:unique(cases.map(c=>c.family)).length};
}
export function round3Manifest(packs){
 const cases=packs.flatMap(p=>p.cases),byPriority=Object.fromEntries(PRIORITIES.map(p=>[p,cases.filter(c=>c.priority===p&&!c.contract).length]));
 return{version:ROUND3_VERSION,totalCases:cases.length,qualityCases:cases.filter(c=>!c.contract).length,contractCases:cases.filter(c=>c.contract).length,packs:packs.length,families:unique(cases.map(c=>c.family)).length,byPriority,languages:ROUND3_LANGUAGES,seeds:ROUND3_SEEDS,ambiguityDiagnostics:packs.reduce((n,p)=>n+p.ambiguous.length,0),labels:'Author-defined source identities and complete small-catalog acceptable top sets; no scoring-threshold labels.',priorityStatement:'Exact/literal and one-operation errors are core; reordered/multiple-clause queries extended; two/three operations stress. Exact-field and language/scope contracts are non-negotiable.',rankingStatement:'Complete small-catalog top labels are used for decision cost. Source-only large-catalog ranking is diagnostic and never treated as complete relevance.',sampling:'Case counts are correlated authored mutations, not independent user observations or observed traffic prevalence.'};
}
