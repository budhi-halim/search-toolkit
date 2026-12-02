/** Independent evaluation fixtures. Intents are authored before any engine runs.
 * A target means the source value used to generate a query, not objective human
 * relevance. Ambiguous and all-character-corruption examples are reported apart. */
import {LATIN_VOCABULARY,mix,slug,categories,RECORD_FIELDS,buildCatalog} from './catalog.js';
export const EVALUATION_VERSION='combined-1';
const keyboard={q:'w',w:'e',e:'r',r:'t',t:'y',y:'u',u:'i',i:'o',o:'p',p:'o',a:'s',s:'d',d:'f',f:'g',g:'h',h:'j',j:'k',k:'l',l:'k',z:'x',x:'c',c:'v',v:'b',b:'n',n:'m',m:'n'};
const shift=new Map([...'`1234567890-=[]\\;\',./'].map((c,i)=>[c,[...'~!@#$%^&*()_+{}|:"<>?'][i]]));
const visual={l:'I',I:'l',i:'1','1':'l',o:'0',O:'0','0':'O'};
const wordChar=c=>/[\p{L}\p{N}]/u.test(c);
const pick=(a,seed)=>a[seed%a.length];
const replace=(c,seed,near=false)=>{
 if(near&&keyboard[c.toLowerCase()])return c===c.toUpperCase()?keyboard[c.toLowerCase()].toUpperCase():keyboard[c.toLowerCase()];
 if(/[0-9]/.test(c))return String((Number(c)+1+seed%8)%10);
 let s='abcdefghijklmnopqrstuvwxyz'[seed%26];if(s===c.toLowerCase())s='abcdefghijklmnopqrstuvwxyz'[(seed+11)%26];
 return c===c.toUpperCase()?s.toUpperCase():s;
};
export function mutate(text,kind,seed=1){
 const a=[...text],positions=a.flatMap((c,i)=>wordChar(c)?[i]:[]);if(!positions.length)return null;
 const k=pick(positions,seed);
 if(kind==='substitution'||kind==='keyboard-neighbor'){a[k]=replace(a[k],seed,kind==='keyboard-neighbor');return a.join('');}
 if(kind==='deletion'){a.splice(k,1);return a.join('');}
 if(kind==='insertion'){a.splice(k,0,replace(a[k],seed+13));return a.join('');}
 if(kind==='repetition'){a.splice(k,0,a[k]);return a.join('');}
 if(kind==='transposition'){
  const pairs=a.flatMap((c,i)=>i<a.length-1&&wordChar(c)&&wordChar(a[i+1])&&c!==a[i+1]?[i]:[]);if(!pairs.length)return null;
  const p=pick(pairs,seed);[a[p],a[p+1]]=[a[p+1],a[p]];return a.join('');
 }
 if(kind==='accidental-shift'){const p=a.flatMap((c,i)=>shift.has(c)?[i]:[]);if(!p.length)return null;const j=pick(p,seed);a[j]=shift.get(a[j]);return a.join('');}
 if(kind==='visual-confusion'){const p=a.flatMap((c,i)=>visual[c]?[i]:[]);if(!p.length)return null;const j=pick(p,seed);a[j]=visual[a[j]];return a.join('');}
 if(kind==='separator-change'){const p=a.flatMap((c,i)=>/[ _\-–—.]/u.test(c)?[i]:[]);if(!p.length)return null;const j=pick(p,seed);a[j]=a[j]==='-'?' ':a[j]===' '?'—':'-';return a.join('');}
 if(kind==='two-edits'||kind==='three-edits'){
  let out=mutate(text,'deletion',seed);out=mutate(out,'insertion',seed+Math.floor(a.length/2)+43);if(out===text)out=mutate(text,'substitution',seed+71);
  return kind==='three-edits'?mutate(out,'substitution',seed+103):out;
 }
 if(kind==='unicode-presentation'){const s=text.normalize('NFD');return s!==text?s:null;}
 if(kind==='all-character-corruption')return a.map((c,i)=>wordChar(c)?replace(c,seed+19*i):c).join('');
 throw new Error('Unknown mutation: '+kind);
}
const CATEGORY_TYPE={products:'text',names:'name',phones:'phone',emails:'email',urls:'url',codes:'identifier',addresses:'address',files:'identifier',organizations:'text',numbers:'identifier',dates:'identifier',phrases:'text'};
const fields={products:'description',names:'name',phones:'phone',emails:'email',urls:'url',codes:'code',addresses:'address',files:'filepath',organizations:'organization',numbers:'amount',dates:'date',phrases:'note'};
const labelCategory=Object.fromEntries(categories.map(x=>[x.id,x.label]));
const normalize=s=>String(s).normalize('NFC').toLowerCase();
const values=row=>Object.keys(fields).map(c=>row[fields[c]]).filter(x=>typeof x==='string');

function family(split,category,i){
 const v=LATIN_VOCABULARY[i+(split==='holdout'?8:0)],s=mix(6101+i*137+categories.findIndex(x=>x.id===category)*1597+(split==='holdout'?95021:0));
 const serial=String(470003+s%500000),ref=(s>>>0).toString(36),host=`${slug(v.organization)}-${slug(v.city)}.example`,local=slug(v.name).replaceAll('-','.');
 const primary={
  products:`${v.product} ${['portable','refill','workshop','archive'][i%4]}`,
  names:`${v.name} ${['Jansen','Moreau','Santos','Lindberg','Novák','Müller','Silva','Parker'][i]}`,
  phones:`+${[62,33,34,351,49,90,48,420][i]} ${serial.slice(0,3)} ${serial.slice(3)} ${String(3000+s%6000)}`,
  emails:`${local}.${ref}+orders@${host}`,
  urls:`https://${i%2?'www.':''}${host}/${i%3?'catalog':'docs'}/${slug(v.product)}/${ref}`,
  codes:`${['AZ','BN','CT','DV','EX','FY','GZ','HA'][i]}-${ref.toUpperCase()}[R2]`,
  addresses:`${19+i*41} ${v.street}, ${13000+s%70000} ${v.city}`,
  files:`${i%2?'./documents/':'/var/data/'}${slug(v.organization)}/${slug(v.product)}-${ref}.${['json','csv','pdf','yaml'][i%4]}`,
  organizations:`${v.organization} ${['Atelier','Coöperatie','Studio','Laboratorium'][i%4]} ${v.city}`,
  numbers:`${['USD','EUR','kg','mm','mL','IDR','cm','L'][i]} ${1000+s%80000}.${String(s%100).padStart(2,'0')}`,
  dates:`${2028+i}-${String(1+s%12).padStart(2,'0')}-${String(1+Math.floor(s/12)%28).padStart(2,'0')}T${String(i*3%24).padStart(2,'0')}:${String(i*7%60).padStart(2,'0')}:00${i%2?'+07:00':'Z'}`,
  phrases:`${v.other} (${['travel','backup','repair','return'][i%4]})`,
 }[category];
 const id=`${split}-${category}-${i}`,marker=['bronze','cobalt','ochre','indigo','silver','violet','amber','saffron'][i];
 const row={id,[fields[category]]:primary,category,language:v.language,marker,description:category==='products'?primary:`${marker} department`,note:category==='phrases'?primary:`${marker} approved shipment`,code:category==='codes'?primary:`REF-${split[0].toUpperCase()}-${category.toUpperCase()}-${i+11}`,price:999.99};
 return {id,split,category,language:v.language,primary,type:CATEGORY_TYPE[category],field:fields[category],row,seed:s,marker};
}
export function intentFamilies(split='development'){
 if(!['development','holdout'].includes(split))throw new Error('Unknown split');
 return categories.flatMap(({id})=>Array.from({length:8},(_,i)=>family(split,id,i)));
}
const mutationKinds=['exact','substitution','keyboard-neighbor','deletion','insertion','repetition','transposition','accidental-shift','visual-confusion','separator-change','two-edits','three-edits','unicode-presentation'];
function exactSourceIds(items,text,{caseSensitive=false,whole=false}={}){
 const q=caseSensitive?String(text).normalize('NFC'):normalize(text);
 return items.filter(item=>{const t=caseSensitive?item.text.normalize('NFC'):normalize(item.text);return whole?t===q:t.includes(q);}).map(x=>x.id);
}
function rowSourceIds(items,text,{exactCode=false}={}){
 return items.filter(row=>exactCode?row.code===text:values(row).some(v=>normalize(v).includes(normalize(text)))).map(x=>x.id);
}
const otherAbsent=['quartz observatory','marigold workshop','tamarind archive','blueberry orchard','hemlock conservatory','zinnia monastery','chrysanthemum library','sandalwood warehouse'];
function absentValue(f){
 const ref=(mix(f.seed+811)+0x100000000).toString(36),stem=otherAbsent[f.seed%8].replaceAll(' ','-');
 if(f.category==='emails')return `${stem}.${ref}@unlisted-${ref}.invalid`;
 if(f.category==='urls')return `https://unlisted-${ref}.invalid/archives/${stem}`;
 if(f.category==='phones')return `+81 93 ${300000000+mix(f.seed+922)%500000000}`;
 if(f.category==='codes')return `UNLISTED-${ref.toUpperCase()}[Z9]`;
 if(f.category==='numbers')return `CHF ${930000+mix(f.seed+174)%60000}.73`;
 if(f.category==='dates')return `${2060+f.seed%10}-${String(1+mix(f.seed+1)%12).padStart(2,'0')}-${String(1+mix(f.seed+2)%28).padStart(2,'0')}T23:${String(mix(f.seed+3)%60).padStart(2,'0')}:${String(mix(f.seed+4)%60).padStart(2,'0')}.${String(mix(f.seed+5)%1000).padStart(3,'0')}-03:00`;
 return `${otherAbsent[f.seed%8]} ${ref}`;
}
export function buildIntentPacks(split='development'){
 const families=intentFamilies(split),packs=[];
 // Each type-specific corpus has both unrelated alternatives and close edits.
 for(const {id:category} of categories){
  const fs=families.filter(f=>f.category===category),items=[];
  for(const f of fs){
   items.push({id:f.id,text:f.primary,kind:f.type,match:category==='codes'?'exact':'typo',category,language:f.language});
   const alternative=mutate(f.primary,'substitution',f.seed+23);
   items.push({id:f.id+'-neighbor',text:alternative,kind:f.type,match:category==='codes'?'exact':'typo',category,language:f.language});
   items.push({id:f.id+'-absent-distractor',text:absentValue({...f,seed:f.seed+773}),kind:f.type,match:category==='codes'?'exact':'typo',category});
  }
  const cases=[],ambiguous=[],stress=[];
  for(let fi=0;fi<fs.length;fi++){
   const f=fs[fi],other=fs[(fi+3)%fs.length],protectedId=other.id;
   for(let j=0;j<mutationKinds.length;j++){
    const typo=mutationKinds[j],query=typo==='exact'?f.primary:mutate(f.primary,typo,f.seed+j*29);
    if(query===null||query===f.primary&&typo!=='exact')continue;
    const expected=exactSourceIds(items,f.primary,{caseSensitive:category==='codes',whole:category==='codes'});
    const collision=exactSourceIds(items,query,{caseSensitive:category==='codes',whole:category==='codes'}).filter(x=>!expected.includes(x));
    const c={id:`${f.id}-${typo}`,category,language:f.language,typo,family:f.id,query,expectedIds:category==='codes'&&typo!=='exact'?[]:expected,sourceIds:expected,kind:category==='codes'&&typo!=='exact'?'exact-field-rejection':'retrieval',modes:['nearfind','logical','combined']};
    // A typed value identical to another catalog identity has multiple plausible intents.
    if(collision.length&&category!=='codes'){ambiguous.push({...c,reason:'The corrupted query exactly equals another catalog identity.',alternateIds:collision});continue;}
    cases.push(c);
   }
   for(const typo of ['exact','deletion','transposition','substitution','two-edits']){
    const q=typo==='exact'?f.primary:mutate(f.primary,typo,f.seed+179);if(!q||category==='codes'&&typo!=='exact')continue;
    const source=exactSourceIds(items,f.primary,{caseSensitive:category==='codes',whole:category==='codes'});
    const otherSource=exactSourceIds(items,other.primary,{caseSensitive:category==='codes',whole:category==='codes'});
    cases.push({id:`${f.id}-or-${typo}`,category,language:f.language,typo,family:f.id,query:`${q} OR ${other.primary}`,expectedIds:[...new Set([...source,...otherSource])],kind:'positive-alternative',modes:['logical','combined']});
    cases.push({id:`${f.id}-not-${typo}`,category,language:f.language,typo,family:f.id,query:`NOT ${q}`,negativeQuery:q,blockedIds:source,protectedIds:[protectedId],kind:'exclusion',modes:['logical','combined']});
    cases.push({id:`${f.id}-retain-${typo}`,category,language:f.language,typo,family:f.id,query:`${other.primary} NOT ${q}`,negativeQuery:q,expectedIds:otherSource,blockedIds:source,protectedIds:otherSource,kind:'positive-with-exclusion',modes:['logical','combined']});
   }
   cases.push({id:`${f.id}-missing`,category,language:f.language,typo:'absent-value',family:f.id,query:absentValue(f),expectedIds:[],kind:'declared-no-answer',modes:['nearfind','logical','combined']});
   const token=f.primary.split(/[\s/@._:\-]+/u).find(x=>x.length>=3);
   if(token)ambiguous.push({id:`${f.id}-fragment`,category,language:f.language,typo:'short-fragment',family:f.id,query:token,kind:'underspecified',reason:'Several values may be relevant; there is no complete relevance label.'});
   stress.push({id:`${f.id}-all-corrupt`,category,language:f.language,typo:'all-character-corruption',family:f.id,query:mutate(f.primary,'all-character-corruption',f.seed+977),expectedIds:[f.id],kind:'stress'});
  }
  packs.push({id:`${split}-separate-${category}`,split,layout:'separate',category,items,options:{typeKey:'kind',matchKey:'match'},cases,ambiguous,stress});
 }
 // A genuinely heterogeneous one-dimensional list; category metadata is display-only.
 const mixedItems=packs.flatMap(p=>p.items),mixedCases=[];
 for(const f of families){
  const q=mutate(f.primary,'deletion',f.seed+329),sources=exactSourceIds(mixedItems,f.primary,{caseSensitive:f.category==='codes',whole:f.category==='codes'});
  mixedCases.push({id:`${f.id}-mixed-clean`,category:f.category,language:f.language,typo:'exact',family:f.id,query:f.primary,expectedIds:sources,kind:'retrieval',modes:['nearfind','logical','combined']});
  if(f.category!=='codes'&&q)mixedCases.push({id:`${f.id}-mixed-delete`,category:f.category,language:f.language,typo:'deletion',family:f.id,query:q,expectedIds:sources,kind:'retrieval',modes:['nearfind','logical','combined']});
  const other=families[(families.indexOf(f)+31)%families.length];
  mixedCases.push({id:`${f.id}-mixed-not`,category:f.category,language:f.language,typo:'exact',family:f.id,query:`${f.primary} NOT ${other.primary}`,negativeQuery:other.primary,expectedIds:sources,blockedIds:[other.id],protectedIds:sources,kind:'positive-with-exclusion',modes:['logical','combined']});
 }
 packs.push({id:`${split}-mixed`,split,layout:'mixed',items:mixedItems,options:{typeKey:'kind',matchKey:'match'},cases:mixedCases,ambiguous:[],stress:[]});
 // Multi-field cases cannot be answered by concatenating record fields into text.
 const records=families.map(f=>({...f.row}));
 const recordCases=[];
 for(const f of families){
  const marker=`${f.marker} approved shipment`,q=mutate(f.primary,'transposition',f.seed+211);
  const expect=rowSourceIds(records,f.primary,{exactCode:f.category==='codes'});
  recordCases.push({id:`${f.id}-record-clean`,category:f.category,language:f.language,typo:'exact',family:f.id,query:f.primary,expectedIds:expect,kind:'retrieval',modes:['nearfind','logical','combined']});
  if(f.category!=='phrases'){
   recordCases.push({id:`${f.id}-record-and`,category:f.category,language:f.language,typo:'exact',family:f.id,query:`${f.primary} AND ${marker}`,expectedIds:[f.id],kind:'cross-field-and',modes:['logical','combined']});
   if(q&&f.category!=='codes')recordCases.push({id:`${f.id}-record-typo-and`,category:f.category,language:f.language,typo:'transposition',family:f.id,query:`${q} AND ${marker}`,expectedIds:[f.id],kind:'cross-field-and',modes:['logical','combined']});
   recordCases.push({id:`${f.id}-record-not`,category:f.category,language:f.language,typo:'exact',family:f.id,query:`${f.primary} NOT ${marker}`,expectedIds:[],kind:'cross-field-exclusion',modes:['logical','combined']});
  }
 }
 packs.push({id:`${split}-records`,split,layout:'records',items:records,options:{layout:'records',fields:RECORD_FIELDS},cases:recordCases,ambiguous:[],stress:[]});
 packs.push(...buildChallengePacks(split));
 return packs;
}

// Intentionally hard neighboring words, short conditions and misspelled NOT.
// Distinct vocabulary pools are frozen for development and holdout.
export function buildChallengePacks(split='development'){
 const pairs=split==='development'?[
  ['beef','beer','seasoning'],['cream','dream','powder'],['pork','port','sauce'],['milk','silk','powder'],
  ['rice','rich','flour'],['lime','line','extract'],['mild','wild','blend'],['garlic','gallic','salt'],
  ['cumin','cubic','mix'],['basil','basin','paste'],['Dewi','Devi','employee'],['Anaïs','Annas','employee'],
 ]:[
  ['oats','cats','flour'],['pear','peas','juice'],['corn','cord','starch'],['tuna','tune','salad'],
  ['rosemary','roseberry','blend'],['bitter','better','sauce'],['cocoa','coco','powder'],['Marta','Maria','employee'],
  ['Lena','Lina','employee'],['carte','carta','archive'],['boek','boer','archive'],['kain','main','shipment'],
 ];
 return pairs.map(([a,b,context],pi)=>{
  const family=`${split}-challenge-${pi}`,category=pi>=10?'names':'products',items=[
   {id:`${family}-a0`,text:`${a} ${context} smoked`},{id:`${family}-a1`,text:`${a} ${context} spicy`},
   {id:`${family}-b0`,text:`${b} ${context} plain`},{id:`${family}-b1`,text:`${b} ${context} roasted`},
   {id:`${family}-c0`,text:'onion powder organic'},{id:`${family}-c1`,text:`${context} archived`},
   {id:`${family}-d0`,text:`${a} and ${b} assorted sampler`},
  ];
  const aid=items.filter(x=>normalize(x.text).includes(normalize(a))).map(x=>x.id),bid=items.filter(x=>normalize(x.text).includes(normalize(b))&&!aid.includes(x.id)).map(x=>x.id);
  const all=items.map(x=>x.id),cases=[],ambiguous=[];
  function add(query,expectedIds,typo,kind,more={}){cases.push({id:`${family}-${cases.length}`,family,category,language:'authored-neighbors',query,expectedIds,typo,kind,...more,modes:['logical','combined'],challenge:true});}
  for(const typo of ['exact','deletion','insertion','substitution','keyboard-neighbor','transposition','repetition','two-edits']){
   const q=typo==='exact'?a:mutate(a,typo,mix(pi+541+(split==='holdout'?413:0)));if(!q||q===a&&typo!=='exact')continue;
   if(normalize(b).includes(normalize(q))){ambiguous.push({id:`${family}-collision-${typo}`,query:`NOT ${q}`,category,typo,reason:'The mutated condition literally occurs in the protected alternative. Under the agreed substring language both are valid matches; the intended source cannot be known.',expectedIds:aid,alternateIds:bid});continue;}
   add(`NOT ${q}`,undefined,typo,'short-negative',{negativeQuery:q,blockedIds:aid,protectedIds:bid});
   add(`${context} NOT ${q}`,items.filter(x=>normalize(x.text).includes(normalize(context))&&!normalize(x.text).includes(normalize(a))).map(x=>x.id),typo,'short-positive-with-exclusion',{negativeQuery:q,blockedIds:aid.filter(id=>!id.endsWith('d0')),protectedIds:bid});
   add(`${q} AND ${context}`,aid.filter(id=>!id.endsWith('d0')),typo,'short-positive-and');
  }
  const qa=mutate(a,'deletion',pi+3),qb=mutate(b,'transposition',pi+9),qc=mutate(context,'deletion',pi+23);
  const phrases=items.filter(x=>normalize(x.text).includes(normalize(`${a} ${context}`))||normalize(x.text).includes(normalize(`${b} ${context}`))).map(x=>x.id);
  add(`(${a} OR ${b}) ${context}`,phrases,'exact','phrase-affix');
  add(`(${qa} OR ${qb}) ${qc}`,phrases,'several-misspelled-clauses','phrase-affix');
  add(`(${a} OR ${b}) ${context} NOT smoked`,phrases.filter(id=>!id.endsWith('a0')),'exact','affix-with-exclusion',{negativeQuery:'smoked',blockedIds:[`${family}-a0`],protectedIds:bid});
  add(`(${qa} OR ${qb}) ${context} NOT smkoed`,phrases.filter(id=>!id.endsWith('a0')),'several-misspelled-clauses','affix-with-exclusion',{negativeQuery:'smkoed',blockedIds:[`${family}-a0`],protectedIds:bid});
  add(`(${a} OR ${b}) ${context} AND (smoked OR spicy) NOT archived`,[`${family}-a0`,`${family}-a1`],'exact','long-chain');
  add(`(${qa} OR ${qb}) ${qc} AND (smkoed OR spciy) NOT arhcived`,[`${family}-a0`,`${family}-a1`],'several-misspelled-clauses','long-chain');
  add(`${a} ${context.slice(0,Math.max(2,context.length-2))}`,[`${family}-a0`,`${family}-a1`],'unfinished-word','typing-prefix');
  add(`${context} ${a}`,[`${family}-a0`,`${family}-a1`],'word-order','reordered-phrase');
  // This is an underspecified typing stage; retaining it as a diagnostic avoids
  // pretending that an ambiguous prefix has a single objectively correct answer.
  ambiguous.push({id:`${family}-prefix`,query:`${a.slice(0,Math.min(3,a.length))}`,category,typo:'short-prefix',reason:'An early typing stage may naturally refer to more than one candidate.'});
  return{id:family,split,layout:'challenge',category,items,options:{},cases,ambiguous,stress:[],challenge:true};
 });
}

/** Selection is fixed by category and case position, before seeing outcomes. */
export function buildLargeIntentPack(split='development',size=20000){
 const packs=buildIntentPacks(split),mixed=packs.find(p=>p.layout==='mixed'),challenge=packs.filter(p=>p.challenge);
 const cases=[];
 for(const {id} of categories){
  cases.push(...mixed.cases.filter(c=>c.category===id).slice(0,12));
  const absent=packs.find(p=>p.layout==='separate'&&p.category===id).cases.find(c=>c.kind==='declared-no-answer');
  cases.push(absent);
 }
 for(const pack of challenge)cases.push(...pack.cases.filter(c=>c.kind==='reordered-phrase'||c.kind==='phrase-affix'&&c.typo==='several-misspelled-clauses'||c.kind==='long-chain'&&c.typo==='exact'||c.kind==='short-negative'&&['substitution','keyboard-neighbor'].includes(c.typo)||c.kind==='short-positive-with-exclusion'&&c.typo==='substitution'));
 const anchors=[...mixed.items,...challenge.flatMap(p=>p.items.map(x=>({...x,kind:'text',match:'typo'})))];
 if(size<anchors.length)throw new RangeError('Large pack must accommodate all frozen anchors.');
 const background=buildCatalog({layout:'mixed',size:size-anchors.length}).items;
 return{id:`${split}-large-${size}`,split,layout:'mixed-large',items:[...anchors,...background],options:{typeKey:'kind',matchKey:'match'},cases,ambiguous:[],stress:[],selection:'First twelve mixed-list cases per category plus one absent case per category, and six predefined hard-condition kinds per challenge family. Selection never uses results.'};
}

const contractWords=['mango','parsley','cobalt','saffron','walnut','violet'];
const contractItems=Array.from({length:64},(_,i)=>({id:`contract-${i}`,text:contractWords.filter((_,j)=>i&(1<<j)).join(' ')||'vacant shelf'}));
const astEval=(ast,text)=>ast.type==='leaf'?normalize(text).includes(normalize(ast.value)):ast.type==='all'?true:ast.type==='not'?!astEval(ast.child,text):ast.type==='and'?astEval(ast.left,text)&&astEval(ast.right,text):astEval(ast.left,text)||astEval(ast.right,text);
const renderAst=ast=>ast.type==='leaf'?ast.value:ast.type==='all'?'*':ast.type==='not'?`NOT ${renderAst(ast.child)}`:`(${renderAst(ast.left)} ${ast.type.toUpperCase()} ${renderAst(ast.right)})`;
const L=value=>({type:'leaf',value}),B=(type,left,right)=>({type,left,right}),N=child=>({type:'not',child});
function generatedAst(seed,depth=0){
 const s=mix(seed+depth*31);if(depth>=3||s%5===0)return s%17===0?{type:'all'}:L(contractWords[s%contractWords.length]);
 if(s%7===0)return N(generatedAst(s+731,depth+1));
 return B(s%2?'and':'or',generatedAst(s+187,depth+1),generatedAst(s+719,depth+1));
}
export function buildContractPack(){
 const cases=[];
 for(let i=0;i<1400;i++){const ast=generatedAst(i+9181);cases.push({id:`ast-${i}`,query:renderAst(ast),expectedIds:contractItems.filter(x=>astEval(ast,x.text)).map(x=>x.id),kind:'nested-boolean'});}
 for(let i=0;i<6;i++)for(let j=0;j<6;j++)for(let k=0;k<6;k++){
  const[a,b,c]=[contractWords[i],contractWords[j],contractWords[k]],ast=B('and',B('or',L(a),L(b)),N(L(c)));
  cases.push({id:`ltr-${i}${j}${k}`,query:`${a} OR ${b} NOT ${c}`,expectedIds:contractItems.filter(x=>astEval(ast,x.text)).map(x=>x.id),kind:'left-to-right'});
 }
 return {id:'logical-independent-contract',items:contractItems,options:{},cases};
}
export const EDGE_CASE_PACK=Object.freeze({
 id:'authored-edge-cases',items:[
  {id:'a',name:'smoked cheese seasoning',note:'creamy'},
  {id:'b',name:'spicy bbq seasoning',note:'plain'},
  {id:'c',name:'roasted onion powder',note:'plain'},
  {id:'d',name:'Vitamin C (500mg)',note:'plain'},
  {id:'e',name:'cheese',note:'seasoning'},
  {id:'f',name:'backup and restore',note:'ADN is literal'},
  {id:'g',name:'bracket',code:'AbC-17',price:12345},
  {id:'h',name:'bracket',code:'ABC-17',price:12345},
  {id:'i',name:'red  blue',note:'literal double space'},
  {id:'j',name:'red blue',note:'literal single space'},
 ],options:{layout:'records',fields:[{key:'name'},{key:'note'},{key:'code',typo:false,match:'exact',extent:'whole',caseSensitive:true},{key:'price',searchable:false,match:'disabled'}]},
 cases:[
  {id:'affix-or',query:'(cheese OR bbq) seasoning',expectedIds:['a','b']},
  {id:'affix-and',query:'(cheese AND bbq) seasoning',expectedIds:[]},
  {id:'affix-not',query:'(cheese NOT bbq) seasoning',expectedIds:['a']},
  {id:'affix-nested',query:'((cheese OR bbq) seasoning AND smoked) OR onion powder',expectedIds:['a','c']},
  {id:'literal-parenthesis',query:'Vitamin C (500mg)',expectedIds:['d']},
  {id:'no-cross-field-phrase',query:'cheese seasoning',expectedIds:['a']},
  {id:'cross-field-and',query:'cheese AND seasoning',expectedIds:['a','e']},
  {id:'lowercase-operator',query:'backup and restore',expectedIds:['f']},
  {id:'misspelled-operator',query:'ADN is literal',expectedIds:['f']},
  {id:'exact-code',query:'AbC-17',expectedIds:['g']},
  {id:'exact-code-uppercase',query:'ABC-17',expectedIds:['h']},
  {id:'whole-code',query:'AbC',expectedIds:[]},
  {id:'disabled-price',query:'12345',expectedIds:[]},
  {id:'literal-spaces',query:'red  blue',expectedIds:['i']},
  {id:'operator-padding',query:'cheese   AND   seasoning',expectedIds:['a','e']},
  {id:'eligible-complement',query:'NOT cheese',allowedIds:['a','b','e'],expectedIds:['b']},
  {id:'contradiction',query:'cheese NOT cheese',expectedIds:[]},
  {id:'double-not',query:'NOT NOT cheese',expectedIds:['a','e']},
  {id:'tautology',query:'cheese OR NOT cheese',expectedIds:['a','b','c','d','e','f','g','h','i','j']},
 ],
});

export function summarizeObservations(observations){
 const relevant=observations.filter(x=>x.expectedIds?.length),neg=observations.filter(x=>x.expectedIds&&x.expectedIds.length===0),exclusions=observations.filter(x=>x.blockedIds?.length),protectedCases=observations.filter(x=>x.protectedIds?.length);
 const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
 return {count:observations.length,retrievalQueries:relevant.length,targetRecall:mean(relevant.map(x=>x.expectedIds.filter(id=>x.returnedIds.includes(id)).length/x.expectedIds.length)),anyTargetRecall:mean(relevant.map(x=>x.expectedIds.some(id=>x.returnedIds.includes(id))?1:0)),
  top1:mean(relevant.map(x=>x.expectedIds.includes(x.returnedIds[0])?1:0)),top5:mean(relevant.map(x=>x.returnedIds.slice(0,5).some(id=>x.expectedIds.includes(id))?1:0)),mrr:mean(relevant.map(x=>{const i=x.returnedIds.findIndex(id=>x.expectedIds.includes(id));return i<0?0:1/(i+1);})),
  noAnswerQueries:neg.length,noAnswerRejection:mean(neg.map(x=>x.returnedIds.length===0?1:0)),exclusionQueries:exclusions.length,intendedExclusion:mean(exclusions.map(x=>x.blockedIds.filter(id=>!(x.negativeReturnedIds??x.returnedIds).includes(id)).length/x.blockedIds.length)),
  protectedQueries:protectedCases.length,protectedRetention:mean(protectedCases.map(x=>x.protectedIds.filter(id=>(x.negativeReturnedIds??x.returnedIds).includes(id)).length/x.protectedIds.length)),falseExclusionRate:mean(protectedCases.map(x=>x.protectedIds.filter(id=>!(x.negativeReturnedIds??x.returnedIds).includes(id)).length/x.protectedIds.length)),completeQueryProtectedRetention:mean(protectedCases.map(x=>x.protectedIds.filter(id=>x.returnedIds.includes(id)).length/x.protectedIds.length)),
  meanReturned:mean(observations.map(x=>x.returnedIds.length)),invalidQueries:observations.filter(x=>x.status!=='valid').length};
}
export function groupObservations(observations,key){
 return Object.fromEntries([...new Set(observations.map(x=>x[key]??'unspecified'))].sort().map(k=>[k,summarizeObservations(observations.filter(x=>(x[key]??'unspecified')===k))]));
}
export function describeEvaluation(){
 const splits=Object.fromEntries(['development','holdout'].map(split=>{const p=buildIntentPacks(split);return[split,{families:96,challengeFamilies:12,packs:p.length,cases:p.reduce((n,x)=>n+x.cases.length,0),challengeCases:p.filter(x=>x.challenge).reduce((n,x)=>n+x.cases.length,0),ambiguous:p.reduce((n,x)=>n+x.ambiguous.length,0),stress:p.reduce((n,x)=>n+x.stress.length,0),categories:12,languages:8}];}));
 return {version:EVALUATION_VERSION,splits,contractCases:buildContractPack().cases.length+EDGE_CASE_PACK.cases.length,categoryLabels:labelCategory,
  groundTruth:'Authored source identities and declarative Boolean contracts; never derived from Nearfind scores or a relevance threshold.',
  caveats:['Synthetic queries are not observed user behavior.','A planted source identity is a conditional intent label, not the only possible interpretation of a typo.','Exact-other-identity collisions and underspecified fragments are separate diagnostics.','All-character corruption is separate stress testing; the source often cannot be identified from the input.','Averaged queries are correlated within families; percentages are descriptive, not population estimates.','Codes deliberately reject typos and use exact case-sensitive whole-field matching.']};
}
