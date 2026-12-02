/** Authored database examples and deterministic synthetic extensions.
 * No scorer, threshold, or production query parser is imported by this file. */
export const categories = Object.freeze([
 ['products','Products and inventory'],['names','Names'],['phones','Phone numbers'],
 ['emails','Email addresses'],['urls','Web and repository addresses'],['codes','Exact product codes'],
 ['addresses','Postal addresses'],['files','Paths and filenames'],['organizations','Organizations'],
 ['numbers','Amounts and measurements'],['dates','Dates and timestamps'],['phrases','Notes and everyday phrases'],
].map(([id,label])=>Object.freeze({id,label})));
const categoryLabels=Object.fromEntries(categories.map(x=>[x.id,x.label]));
export const LATIN_VOCABULARY=Object.freeze([
 ['id','Dewi Kusuma','Jalan Melati','Bogor','buku catatan','kantong kain','Nusantara'],
 ['fr','Anaïs Leroux','Rue des Lilas','Dijon','carnet quadrillé','boîte à outils','Lumière'],
 ['es','Álvaro Cortés','Calle del Río','Toledo','cuaderno pequeño','caja de madera','Brisa'],
 ['pt','Gonçalo Ribeiro','Rua da Fonte','Évora','pasta de arquivo','estojo pequeno','Laranjeira'],
 ['de','Björn Kühn','Gartenstraße','Lübeck','kleine Werkzeugtasche','kariertes Notizbuch','Birke'],
 ['tr','Gözde Çelik','Çınar Sokak','Ankara','küçük not defteri','bez taşıma çantası','Yelken'],
 ['pl','Joanna Wójcik','Ulica Leśna','Poznań','mały notatnik','płócienna torba','Brzoza'],
 ['cs','Ondřej Novotný','Jabloňová','Olomouc','malý zápisník','krabice na díly','Lípa'],
 ['vi','Đỗ Ngọc Lan','Đường Lê Lợi','Huế','sổ tay nhỏ','túi vải gấp','Bình Minh'],
 ['sv','Göran Bergström','Skogsvägen','Örebro','liten anteckningsbok','låda för delar','Björk'],
 ['ro','Cătălin Popescu','Strada Florilor','Brașov','caiet de notițe','cutie pentru piese','Mesteacăn'],
 ['hu','Ágnes Kovács','Kert utca','Pécs','kis jegyzetfüzet','vászontáska','Hajnal'],
 ['fi','Väinö Hämäläinen','Puistokatu','Turku','pieni muistikirja','kangaskassi','Koivu'],
 ['cy','Bethan Llewellyn','Heol y Parc','Caernarfon','llyfr nodiadau','bag lliain','Bedwen'],
 ['ga','Aoife Ó Briain','Sráid na hAbhann','Gaillimh','leabhar nótaí','mála éadaigh','Beith'],
 ['en','Elinor Blackwell','Willow Lane','Bristol','linen notebook','adjustable bracket','Willow'],
].map(([language,name,street,city,product,other,organization])=>Object.freeze({language,name,street,city,product,other,organization})));
export const mix=n=>{let x=n>>>0;x=Math.imul(x^(x>>>16),0x7feb352d);x=Math.imul(x^(x>>>15),0x846ca68b);return(x^(x>>>16))>>>0;};
export const slug=s=>String(s).normalize('NFKD').replace(/\p{M}/gu,'').replace(/[łŁ]/g,'l').replace(/[đĐ]/g,'d').replace(/ı/g,'i').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const adjectives=['smoked','spicy','creamy','mild','roasted','plain','organic','dried'];
const products=['cheese seasoning','bbq seasoning','onion powder','cocoa powder','garlic flakes','paprika blend','tomato sauce','sesame dressing','oat flour','almond drink','coconut milk','ginger paste'];
const suffixes=['standard','premium','compact','refill','workshop','travel','archive','portable'];
function generatedRecord(i){
 const v=LATIN_VOCABULARY[i%LATIN_VOCABULARY.length],h=mix(i+497),serial=(410033+Math.imul(i+1,7919))>>>0;
 const ref=serial.toString(36),local=slug(v.name).replaceAll('-','.');
 const host=`${slug(v.organization)}-${slug(v.city)}.example`;
 const product=i%3===0?`${adjectives[Math.floor(i/16)%adjectives.length]} ${products[Math.floor(i/48)%products.length]}`:`${v.product} ${suffixes[Math.floor(i/16)%suffixes.length]}`;
 return {id:`row-${String(i+1).padStart(6,'0')}`,name:v.name,description:`${product} ${ref}`,phone:`+${[1,44,62,49][i%4]} ${200+h%700} ${String(serial).slice(-7,-4).padStart(3,'0')}-${String(serial).slice(-4).padStart(4,'0')}`,
 email:`${local}.${ref}@${host}`,url:`${i%5===0?'http':'https'}://${i%3===0?'www.':''}${host}/${i%2?'catalog':'docs'}/${slug(v.product)}/${ref}${i%7===0?'?view=detail#spec':''}`,
 code:`${['AZ','BN','CT','DV'][i%4]}-${ref.toUpperCase()}${['/R2','[A]','_01','+B'][i%4]}`,
 address:`${17+i*3} ${v.street}, ${10000+serial%80000} ${v.city}`,filepath:`${i%2?'./documents/':'/var/data/'}${slug(v.organization)}/${slug(v.product)}-${ref}.${['json','csv','pdf','yaml'][i%4]}`,
 organization:`${v.organization} ${['Atelier','Coöperatie','Studio','Laboratorium'][i%4]} ${v.city}`,
 amount:`${['USD','EUR','IDR','kg','mm','mL'][i%6]} ${100+serial%90000}.${String(serial%100).padStart(2,'0')}`,
 date:`${2027+i%8}-${String(1+(h%12)).padStart(2,'0')}-${String(1+Math.floor(h/12)%28).padStart(2,'0')}T${String(i%24).padStart(2,'0')}:${String(i*7%60).padStart(2,'0')}:00${i%2?'+07:00':'Z'}`,
 note:`${v.other} — ${suffixes[(i+2)%suffixes.length]} (${ref})`,price:100+serial%90000,category:'Generated database record',language:v.language};
}
const anchors=[
 {id:'p-cheese-smoked',description:'smoked cheese seasoning',name:'Aster Pantry',code:'CHE-017/A',email:'sales@aster.example',phone:'+62 812-3456-7890',url:'https://www.aster.example/catalog/cheese',category:'Products',price:14.80},
 {id:'p-bbq-spicy',description:'spicy bbq seasoning',name:'Birch Pantry',code:'BBQ-021/B',email:'orders@birch.example',phone:'+44 20 7946 0958',url:'http://birch.example/catalog/bbq',category:'Products',price:18.20},
 {id:'p-cheese-creamy',description:'creamy cheese seasoning',name:'Cedar Pantry',code:'CHE-018/A',email:'hello@cedar.example',category:'Products',price:14.90},
 {id:'p-bbq-mild',description:'mild bbq seasoning',name:'Dahlia Pantry',code:'BBQ-022/B',category:'Products',price:18.50},
 {id:'p-onion',description:'roasted onion powder',name:'Elm Pantry',code:'ONI-003/C',category:'Products',price:9.20},
 {id:'p-smoky-note',description:'smoked paprika blend',name:'Fern Pantry',code:'PAP-041/D',category:'Products',price:17.70},
 {id:'p-cheese-bbq',description:'cheese seasoning and bbq seasoning',name:'Grove Pantry',code:'MIX-009/E',category:'Products',price:24.30},
 {id:'p-vitamin',description:'Vitamin C (500mg)',name:'Harbor Supplies',code:'VIT-C500',category:'Products',price:24.83},
 {id:'p-cafe',description:'café crème',name:'Élodie Martin',code:'CAF-100',email:'elodie.martin@cafe.example',category:'Products',price:8.50},
 {id:'p-codecase',description:'adjustable steel bracket',name:'Case Workshop',code:'AbC-17',category:'Products',price:6.00},
 {id:'p-codecase2',description:'adjustable aluminium bracket',name:'Case Workshop',code:'ABC-17',category:'Products',price:7.00},
 {id:'p-fragment',description:'seasoning for cheese',name:'Incomplete Phrase',code:'PHR-001',category:'Products'},
 {id:'p-crossfield',description:'seasoning',name:'cheese',code:'PHR-002',category:'Products'},
 {id:'person-dewi',name:'Dewi Kusuma',description:'procurement coordinator',phone:'+62 812-7654-3210',email:'dewi.kusuma+erp@nusantara.example',url:'https://github.example/dewi-kusuma/erp-tools',code:'USR-1001',address:'17 Jalan Melati, 16111 Bogor',organization:'Nusantara Coöperatie',category:'People'},
 {id:'person-anais',name:'Anaïs Leroux',description:'inventory analyst',phone:'+33 1 42 68 53 00',email:'anais.leroux@lumiere.example',url:'https://lumiere.example/docs/Étude',code:'USR-1002',address:'23 Rue des Lilas, 21000 Dijon',organization:'Lumière Atelier',category:'People'},
 {id:'person-joanna',name:'Joanna Wójcik',description:'quality specialist',phone:'+48 61 852 23 11',email:'joanna.wojcik@brzoza.example',url:'https://brzoza.example/catalog/notes',code:'USR-1003',address:'31 Ulica Leśna, 60101 Poznań',organization:'Brzoza Studio',category:'People'},
 {id:'tech-1',name:'Release service',description:'backup and restore',code:'API-AND-17',url:'https://api.example/v1/Orders?tenant=A',email:'ops+backup@example.test',filepath:'./src/search/index.js',note:'customer (archived) notes',category:'Software'},
 {id:'tech-2',name:'Release service',description:'red or blue connector',code:'API-OR-18',url:'https://api.example/v1/orders?tenant=a',filepath:'C:\\Projects\\ERP\\settings.py',note:'AND is uppercase here',category:'Software'},
 {id:'number-1',name:'Calibration weights',description:'reference measurement',code:'CAL-801',amount:'24983.80',date:'2028-11-27T08:15:00+07:00',price:24983.80,category:'Measurements'},
 {id:'number-2',name:'Calibration weights',description:'alternate measurement',code:'CAL-802',amount:'29813.10',date:'2028-11-28T08:15:00+07:00',price:29813.10,category:'Measurements'},
];
export const RECORD_FIELDS=Object.freeze([
 {key:'name',type:'name'},{key:'description',type:'text'},{key:'phone',type:'phone'},
 {key:'email',type:'email'},{key:'url',type:'url'},{key:'address',type:'address'},
 {key:'code',type:'identifier',typo:false,match:'exact',extent:'whole',caseSensitive:true},
 {key:'filepath',type:'identifier'},{key:'organization',type:'text'},{key:'amount',type:'identifier'},
 {key:'date',type:'identifier'},{key:'note',type:'text'},
 {key:'price',searchable:false,match:'disabled'},
].map(Object.freeze));
const categoryField={products:'description',names:'name',phones:'phone',emails:'email',urls:'url',codes:'code',addresses:'address',files:'filepath',organizations:'organization',numbers:'amount',dates:'date',phrases:'note'};
const fieldCategory=Object.fromEntries(Object.entries(categoryField).map(([a,b])=>[b,a]));
const fieldKind=Object.fromEntries(RECORD_FIELDS.map(x=>[x.key,x.type??'text']));
function flatten(row,field){return{id:`${row.id}:${field}`,text:row[field],kind:fieldKind[field],match:field==='code'?'exact':'typo',category:fieldCategory[field],language:row.language??'authored',recordId:row.id};}
export function buildCatalog({layout='mixed',size=500,category='products'}={}){
 if(!['mixed','records','separate'].includes(layout))throw new RangeError('Unknown layout');
 if(!Number.isSafeInteger(size)||size<1||size>200000)throw new RangeError('Catalog size must be 1–200,000.');
 if(!categoryField[category])throw new RangeError('Unknown category');
 const items=[];
 if(layout==='records'){
  items.push(...anchors.map(x=>({...x})));
  for(let i=0;items.length<size;i++)items.push(generatedRecord(i));
  items.length=size;
  return{items,options:{layout:'records',fields:RECORD_FIELDS},description:`${size.toLocaleString()} records; phrases stay inside one field, AND can use different fields; codes exact and prices not searchable.`};
 }
 const fields=layout==='separate'?[categoryField[category]]:Object.values(categoryField);
 for(const row of anchors)for(const f of fields)if(row[f])items.push(flatten(row,f));
 for(let i=0;items.length<size;i++){const row=generatedRecord(i);for(const f of fields)if(row[f]&&items.length<size)items.push(flatten(row,f));}
 items.length=size;
 return{items,options:{layout,typeKey:'kind',matchKey:'match'},description:layout==='mixed'?`${size.toLocaleString()} independent strings mixing twelve categories. Codes remain exact.`:`${size.toLocaleString()} independent ${categoryLabels[category].toLowerCase()} strings.`};
}
export const demoScenarios=Object.freeze([
 {label:'Typos + phrase alternatives',query:'(chees OR bbq) seasoning NOT cremay',layout:'mixed',mode:'combined',description:'Construct full phrases, correct their typos, then exclude creamy matches.'},
 {label:'Same rule, exact only',query:'(cheese OR bbq) seasoning NOT creamy',layout:'mixed',mode:'logical',description:'The logical mode evaluates exact phrases using the same syntax.'},
 {label:'A simple typo',query:'smkoed cheese seasoning',layout:'mixed',mode:'nearfind',description:'One ordinary misspelling; syntax is disabled in Nearfind mode.'},
 {label:'Left to right',query:'cheese OR bbq NOT creamy',layout:'mixed',mode:'combined',description:'Read as (cheese OR bbq) NOT creamy.'},
 {label:'Nested alternatives',query:'((cheese OR bbq) seasoning AND smoked) OR onion powder',layout:'mixed',mode:'combined',description:'Nesting makes the grouping explicit.'},
 {label:'Record fields work together',query:'Dewi Kusma AND nusantara.example',layout:'records',mode:'combined',description:'Name and email/URL may match in separate fields of the same record.'},
 {label:'A code remains exact',query:'AbC-17',layout:'records',mode:'combined',description:'Only this exact, case-sensitive product code is accepted.'},
 {label:'Literal parentheses',query:'Vitamin C (500mg)',layout:'mixed',mode:'combined',description:'Parentheses without an operator remain part of the text.'},
 {label:'Phone formatting',query:'+6281276543210',layout:'separate',category:'phones',mode:'combined',description:'Formatting differences do not require the same spaces or dashes.'},
 {label:'URL presentation',query:'lumiere.example/docs/Étude',layout:'separate',category:'urls',mode:'combined',description:'The Nearfind URL alias route supports omitted scheme and www.'},
 {label:'Latin diacritics',query:'Joanna Wójck',layout:'separate',category:'names',mode:'combined',description:'A deleted character in a Polish name; no English dictionary is used.'},
 {label:'Negative only',query:'NOT creamy',layout:'separate',category:'products',mode:'combined',description:'Complements the complete eligible catalog, with no artificial relevance boost.'},
 {label:'Literal lowercase operator',query:'backup and restore',layout:'mixed',mode:'combined',description:'Lowercase and is text, not a Boolean keyword.'},
 {label:'Phrase cannot cross fields',query:'cheese seasoning',layout:'records',mode:'logical',description:'The row with name=cheese and description=seasoning does not match this phrase.'},
 {label:'Browse all',query:'*',layout:'mixed',mode:'logical',description:'All eligible entries; pagination is a rendering choice, not an engine result cap.'},
]);
export function benchmarkQueries({layout='mixed',category='products',items}={}){
 const data=items??buildCatalog({layout,size:500,category}).items;
 const base=layout==='records'?data.flatMap(x=>[x.description,x.name,x.email,x.url,x.phone].filter(Boolean)):data.map(x=>x.text??String(x));
 const plain=Array.from({length:30},(_,i)=>{const s=String(base[(i*17+3)%base.length]??'cheese seasoning');if(i%3===0&&s.length>5){const j=Math.floor(s.length/2);return s.slice(0,j)+s.slice(j+1);}return s;});
 const compound=Array.from({length:30},(_,i)=>{const a=plain[i],b=plain[(i+7)%plain.length];return i%5===0?`(${a} OR ${b})`:i%5===1?`${a} NOT creamy`:i%5===2?`${a} AND ${b}`:i%5===3?`${a} OR ${b} NOT archived`:`NOT (${a} OR ${b})`;});
 return[...plain,...compound];
}
