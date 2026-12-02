/** Round 2 fixtures. No production search engine, score, or threshold is imported.
 * Families and catalog order are fixed before any new-model outcomes are read. */
import {mutate} from './evaluation.js';
import {mix,slug,buildCatalog} from './catalog.js';
export const ROUND2_SEEDS=Object.freeze({development:0x531ca17,holdout:0x6b908d3});
export const ROUND2_VERSION='2.0-frozen';
const norm=s=>String(s).normalize('NFC').toLowerCase();
export function seededShuffle(array,seed){const a=[...array];for(let i=a.length-1;i>0;i--){seed=mix(seed+i*31);const j=seed%(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}
// Tokens are authored Latin-script labels, not a linguistic corpus or dictionary.
const POOLS=[
 ['en','inventory', ['cable/table','plane/plate','stone/stove','glass/grass'], ['panel/parcel','grain/train','paste/waste','spark/shark']],
 ['fr','registre', ['pomme/paume','porte/poste','rouge/roule','bague/barque'], ['livre/libre','verre/verte','perle/perte','caisse/baisse']],
 ['id','barang', ['batu/baru','buku/bulu','paku/palu','kaca/kaya'], ['sapu/satu','pita/pipa','kayu/kaku','tali/tari']],
 ['es','artículo', ['casa/caza','palo/pato','manta/marca','roca/ropa'], ['masa/mesa','copa/cola','cinta/tinta','lata/lana']],
 ['pt','produto', ['faca/fada','gato/galo','mola/moda','prato/prazo'], ['vela/veia','sala/saga','pasta/pauta','canto/campo']],
 ['de','Artikel', ['Karte/Kante','Wand/Wald','Leiter/Reiter','Topf/Kopf'], ['Kiste/Küste','Tasse/Tasche','Miete/Mitte','Welle/Wolle']],
 ['nl','voorraad', ['kast/gast','draad/graad','veld/geld','brief/bries'], ['lamp/ramp','dak/dag','blad/bad','vuur/duur']],
 ['sv','lager', ['glas/gräs','karta/kasta','stol/sol','väg/våg'], ['bord/bort','bana/vana','korg/borg','sida/sila']],
 ['da','vare', ['bog/bro','lampe/lamme','kasse/klasse','skål/skal'], ['hånd/ånd','pose/rose','sæk/sæbe','kurv/kurs']],
 ['fi','tuote', ['talo/valo','pala/kala','puu/kuu','sora/sota'], ['tuli/tuoli','saha/sana','lasi/laki','kori/koti']],
 ['pl','produkt', ['kasa/kawa','rama/rana','kula/kura','most/moc'], ['pasek/piasek','talerz/tancerz','torba/trawa','zamek/zamiar']],
 ['cs','položka', ['most/mošt','kosa/koza','drát/vrat','rám/ráj'], ['les/led','sůl/stůl','pila/síla','mísa/místo']],
 ['ro','produs', ['carte/parte','masă/casă','lac/sac','fir/fier'], ['pat/sat','pâine/mâine','roată/poartă','linie/liniște']],
 ['tr','ürün', ['masa/maşa','kutu/koku','kalem/kadem','taş/yaş'], ['kapı/yapı','dal/bal','tuz/muz','söz/göz']],
 ['vi','mục', ['bàn/bán','cá/cà','bút/bụt','vải/vài'], ['cây/cày','mũ/mủ','gỗ/gõ','sơn/sân']],
 ['hu','tétel', ['ház/hát','kép/kéz','tál/táj','kor/kar'], ['szék/szél','por/bor','lap/láb','tér/tél']],
];
export const ROUND2_LANGUAGES=Object.freeze(POOLS.map(x=>x[0]));
const sourceIds=(items,query)=>items.filter(x=>norm(x.text).includes(norm(query))).map(x=>x.id);
const setIntersection=(a,b)=>a.filter(x=>b.includes(x));
const setDifference=(a,b)=>a.filter(x=>!b.includes(x));
const CONDITIONS=['exact','keyboard-neighbor','substitution','deletion','insertion','transposition','repetition','two-edits','visual-confusion','unicode-presentation'];

function contrastPacks(split){
 const packs=[],splitSeed=ROUND2_SEEDS[split];
 for(let languageIndex=0;languageIndex<POOLS.length;languageIndex++){
  const[language,context,development,holdout]=POOLS[languageIndex];
  const pairs=split==='development'?development:holdout;
  for(let p=0;p<pairs.length;p++){
   const[a,b]=pairs[p].split('/'),family=`r2-${split}-contrast-${language}-${p}`,seed=mix(splitSeed+languageIndex*197+p*719);
   let items=[
    {id:family+'-a0',text:`${a} ${context} north`,kind:'text'},
    {id:family+'-a1',text:`${a} ${context} south`,kind:'text'},
    {id:family+'-b0',text:`${b} ${context} east`,kind:'text'},
    {id:family+'-b1',text:`${b} ${context} west`,kind:'text'},
    {id:family+'-both',text:`${a} ${b} ${context} central`,kind:'text'},
    {id:family+'-context',text:`${context} depot`,kind:'text'},
    {id:family+'-other',text:'quartz walnut station',kind:'text'},
    {id:family+'-symbol',text:`${context} [Q7] / -`,kind:'text'},
   ];
   const cases=[],ambiguous=[];
   for(let direction=0;direction<2;direction++){
    const target=direction?b:a,other=direction?a:b;
    const intended=sourceIds(items,target),protectedIds=setDifference(sourceIds(items,other),intended),contextIds=sourceIds(items,context);
    for(let k=0;k<CONDITIONS.length;k++){
     const typo=CONDITIONS[k],query=typo==='exact'?target:mutate(target,typo,seed+k*113+direction*7001);
     if(query===null||query===target&&typo!=='exact')continue;
     const collision=protectedIds.filter(id=>norm(items.find(x=>x.id===id).text).includes(norm(query)));
     const common={family,language,category:'short-contrasts',typo,direction,target,mutated:query,sourceIds:intended};
     if([...query].length<2||collision.length){
      ambiguous.push({...common,id:`${family}-${direction}-${typo}-ambiguous`,query:`NOT ${query}`,alternateIds:collision,reason:'Before outcomes: the condition literally occurs in a protected value, or has fewer than two code points. The substring contract cannot identify a unique intended source.'});
      continue;
     }
     cases.push({...common,id:`${family}-${direction}-${typo}-positive`,query:`${query} AND ${context}`,expectedIds:setIntersection(intended,contextIds),kind:'short-positive-and',modes:['combined']});
     // One negative measurement per changed condition/direction, alternating forms.
     const negativeOnly=(k+direction)%2===0;
     cases.push({...common,id:`${family}-${direction}-${typo}-negative`,query:negativeOnly?`NOT ${query}`:`${context} NOT ${query}`,negativeQuery:query,expectedIds:negativeOnly?undefined:setDifference(contextIds,intended),blockedIds:intended,protectedIds,kind:negativeOnly?'short-negative':'short-positive-with-exclusion',modes:['combined']});
    }
    const expected=items.filter(x=>norm(x.text).includes(norm(`${target} ${context}`))).map(x=>x.id),qa=mutate(target,'transposition',seed+direction+223)??mutate(target,'insertion',seed+direction+331),qc=mutate(context,'deletion',seed+direction+191);
    for(const[typo,query]of [['exact-reorder',`${context} ${target}`],['reorder-plus-typo',`${context} ${qa}`],['reorder-plus-typo',`${qc} ${target}`]])cases.push({family,language,category:'short-contrasts',id:`${family}-${direction}-reorder-${cases.length}`,query,expectedIds:expected,kind:'reorder-in-context',typo,target,direction,modes:['combined']});
    cases.push({family,language,category:'short-contrasts',id:`${family}-${direction}-nested`,query:`(${qa} OR ${other}) ${context} NOT central`,expectedIds:items.filter(x=>(norm(x.text).includes(norm(`${target} ${context}`))||norm(x.text).includes(norm(`${other} ${context}`)))&&!norm(x.text).includes('central')).map(x=>x.id),kind:'nested-affix',typo:'multiple-clause-typos',modes:['combined']});
   }
   items=seededShuffle(items,seed+0x314159);
   packs.push({id:family,split,cohort:'contrasts',layout:'mixed',items,options:{typeKey:'kind'},cases,ambiguous,familyCount:1,catalogOrderSeed:seed+0x314159});
  }
 }
 return packs;
}

const IDENTITY_TYPES=[['phones','phone',24],['amounts','identifier',24],['emails','email',12],['urls','url',12],['files','identifier',12],['references','text',12]];
const digits=(seed,n)=>{let out='';for(let i=0;i<n;i++)out+=String(mix(seed+i*419)%10);return out;};
const hashWord=seed=>(mix(seed)+0x100000000).toString(36);
const hamming=(a,b)=>[...a].reduce((n,c,i)=>n+(c!==b[i]),0)+Math.max(0,b.length-a.length);
function identityValue(category,seed,i){
 const word=hashWord(seed),n=digits(seed,10),amount=digits(seed,6),host=`${hashWord(seed+13)}-${hashWord(seed+37)}.example`;
 if(category==='phones')return `+${[61,31,46,45][i%4]} ${n.slice(0,3)} ${n.slice(3,6)} ${n.slice(6)}`;
 if(category==='amounts')return `${['EUR','CAD','kg','mm'][i%4]} ${amount}.${digits(seed+97,2)}`;
 if(category==='emails')return `${word}.dispatch+${hashWord(seed+91)}@${host}`;
 if(category==='urls')return `https://${i%2?'www.':''}${host}/catalog/${word}/${hashWord(seed+91)}`;
 if(category==='files')return `./records/${word}/${hashWord(seed+91)}.${['json','toml','pdf','csv'][i%4]}`;
 return `${['cedar archive','silver depot','cobalt register','granite inventory'][i%4]} ${word}`;
}
function replacePayload(text,category,seed,{far=false}={}){
 if(category==='phones'||category==='amounts'){
  const parts=text.match(/\d+/g),positions=[...text].flatMap((c,i)=>/[0-9]/.test(c)?[i]:[]),out=[...text];
  const start=category==='phones'?positions.length-10:Math.max(0,positions.length-8),body=positions.slice(start);
  const old=body.map(i=>out[i]).join('');let d=digits(seed,body.length),attempt=0;
  while(far&&hamming(old,d)<Math.min(4,body.length)){d=digits(seed+(++attempt)*271,body.length);}
  for(let i=0;i<body.length;i++)out[body[i]]=d[i];return out.join('');
 }
 if(category==='emails')return text.replace(/^[^@]+/,`unlisted.${hashWord(seed)}+${hashWord(seed+17)}`);
 if(category==='urls')return text.replace(/\/catalog\/.*$/,`/catalog/unlisted-${hashWord(seed)}/${hashWord(seed+37)}`);
 if(category==='files')return text.replace(/[^/]+\.[a-z]+$/,`${hashWord(seed)}-${hashWord(seed+97)}.yaml`);
 return text.replace(/[^ ]+$/,`${hashWord(seed)}${hashWord(seed+113).slice(-2)}`);
}
function identityPacks(split){
 const packs=[],splitSeed=ROUND2_SEEDS[split];
 for(const[category,kind,count]of IDENTITY_TYPES){
  const families=Array.from({length:count},(_,i)=>{const seed=mix(splitSeed+120031+i*1009+category.length*737),family=`r2-${split}-${category}-${i}`,text=identityValue(category,seed,i);return{family,seed,text,i};});
  let items=families.flatMap(f=>[{id:f.family,text:f.text,kind},{id:f.family+'-neighbor',text:mutate(f.text,'substitution',f.seed+91),kind},{id:f.family+'-distant',text:identityValue(category,mix(f.seed+55103),f.i),kind}]);
  const cases=[],ambiguous=[];
  for(const f of families){
   for(const typo of ['exact','substitution','keyboard-neighbor','insertion','deletion','transposition','repetition','two-edits','three-edits','accidental-shift','visual-confusion']){
    const query=typo==='exact'?f.text:mutate(f.text,typo,f.seed+typo.length*199),common={family:f.family,category,language:'structured',typo,target:f.text,modes:['nearfind','combined']};
    if(!query||query===f.text&&typo!=='exact')continue;
    const collision=items.filter(x=>x.id!==f.family&&norm(x.text)===norm(query)).map(x=>x.id);
    if(collision.length){ambiguous.push({...common,id:`${f.family}-${typo}-collision`,query,alternateIds:collision,reason:'Before outcomes: the corrupted input exactly equals another catalog identity.'});continue;}
    cases.push({...common,id:`${f.family}-${typo}`,query,expectedIds:[f.family],kind:'structured-positive'});
   }
   const near=replacePayload(f.text,category,f.seed+871,{far:false}),far=replacePayload(f.text,category,f.seed+2753,{far:true}),novel=identityValue(category,mix(f.seed+139981),f.i+2);
   for(const[absence,query]of [['shared-scaffold',far],['independent-identity',novel]]){
    if(items.some(x=>norm(x.text)===norm(query)))throw Error('An absent identity collided with the frozen catalog');
    cases.push({family:f.family,category,language:'structured',typo:'absent-value',id:`${f.family}-absent-${absence}`,query,expectedIds:[],kind:'declared-no-answer',absence,modes:['nearfind','combined']});
   }
   ambiguous.push({family:f.family,category,language:'structured',typo:'unknown-intent',id:`${f.family}-absence-boundary`,query:near,target:f.text,reason:'An independent identity sharing the same scaffold may also be a multi-character typo. This boundary has no unique user-intent label.'});
  }
  items=seededShuffle(items,mix(splitSeed+category.length*919));
  packs.push({id:`r2-${split}-${category}`,split,cohort:'identities',layout:'mixed',items,options:{typeKey:'kind'},cases,ambiguous,familyCount:count});
 }
 return packs;
}

function reorderPacks(split){
 const packs=[],splitSeed=ROUND2_SEEDS[split];
 for(let i=0;i<32;i++){
  const[language,context,dev,hold]=POOLS[i%16],terms=(split==='development'?dev:hold)[Math.floor(i/16)].split('/'),[a,b]=terms;
  const seed=mix(splitSeed+730031+i*173),family=`r2-${split}-reorder-${i}`;
  let items=[{id:family+'-target',text:`${a} ${context} notebook`,kind:'text'},{id:family+'-near',text:`${b} ${context} notebook`,kind:'text'},{id:family+'-other',text:`${a} storage notebook`,kind:'text'},{id:family+'-scaffold',text:`${context} archive`,kind:'text'},{id:family+'-multi',text:`portable ${a} ${context} notebook refill`,kind:'text'}];
  const targetIds=[family+'-target',family+'-multi'],cases=[],ambiguous=[];
  for(const typo of ['exact','deletion','substitution','transposition','insertion','keyboard-neighbor','two-edits']){
   const q=typo==='exact'?a:mutate(a,typo,seed+typo.length*31);if(!q)continue;
   for(const[form,query]of [['swap-two',`${context} ${q}`],['swap-with-third',`notebook ${q} ${context}`],['logical-clause',`${context} ${q} AND notebook`]]){
    if(items.some(x=>!targetIds.includes(x.id)&&norm(x.text).includes(norm(query)))){ambiguous.push({id:`${family}-${typo}-${form}-collision`,family,query,reason:'Before outcomes: input is literal text in a non-source identity.'});continue;}
    cases.push({id:`${family}-${typo}-${form}`,family,language,category:'reordered-text',typo:typo==='exact'?'exact-reorder':'reorder-plus-'+typo,query,expectedIds:targetIds,kind:'reorder-plus-error',modes:['combined']});
   }
  }
  items=seededShuffle(items,seed+713);
  packs.push({id:family,split,cohort:'reorders',layout:'mixed',items,options:{typeKey:'kind'},cases,ambiguous,familyCount:1});
 }
 return packs;
}

export function buildRound2Packs(split='development'){
 if(!(split in ROUND2_SEEDS))throw new Error('Unknown round2 split');
 return[...contrastPacks(split),...identityPacks(split),...reorderPacks(split)];
}
export function buildRound2Large(split='development',size=20000){
 const packs=buildRound2Packs(split),contrast=packs.filter(x=>x.cohort==='contrasts'),identities=packs.filter(x=>x.cohort==='identities'),reorders=packs.filter(x=>x.cohort==='reorders');
 const anchors=packs.flatMap(p=>p.items),items=seededShuffle([...anchors,...buildCatalog({layout:'mixed',size:size-anchors.length}).items],ROUND2_SEEDS[split]+0x23abc);
 // Balanced selection depends only on case metadata, never on outcomes.
 const cases=[];
 for(const p of contrast)cases.push(...p.cases.filter(x=>x.kind==='short-negative'&&['substitution','keyboard-neighbor'].includes(x.typo)).slice(0,1),...p.cases.filter(x=>x.kind==='short-positive-with-exclusion'&&x.typo==='substitution').slice(0,1));
 for(const p of identities)for(const family of [...new Set(p.cases.map(x=>x.family))].slice(0,6))cases.push(...p.cases.filter(x=>x.family===family&&(x.typo==='three-edits'||x.kind==='declared-no-answer')).slice(0,3));
 for(const p of reorders)cases.push(...p.cases.filter(x=>x.typo==='reorder-plus-transposition').slice(0,1));
 return{id:`r2-${split}-large-${size}`,split,cohort:'large',layout:'mixed',items,options:{typeKey:'kind'},cases,ambiguous:[],familyCount:new Set(cases.map(x=>x.family)).size,selection:'One uniform-substitution and one keyboard-neighbor negative family condition when present; three metadata-selected identity cases from six families per category; one transposition+reorder case per reorder family. Rows seeded-shuffled.'};
}
export function round2Manifest(packs){
 const cohorts={};for(const p of packs){const a=cohorts[p.cohort]??={packs:0,families:0,cases:0,ambiguities:0};a.packs++;a.families+=p.familyCount;a.cases+=p.cases.length;a.ambiguities+=p.ambiguous.length;}
 return{version:ROUND2_VERSION,cohorts,totalCases:packs.reduce((n,p)=>n+p.cases.length,0),languages:ROUND2_LANGUAGES,seeds:ROUND2_SEEDS,labels:'Authored source identities and independent literal substring rules; no score-derived labels.',catalogOrder:'Seeded shuffle before any engine output. Both members of a contrast pair are used as intended sources.',tieMetric:'Tie-aware top1 is the fraction of authored source IDs among the highest-scoring returned candidates, using1e-12score equality. Ordinary top1 is also shown. Neutral logical scores are treated as one unranked tie.'};
}
