import {PLISI_NAMES} from './plisi-names.js';

export const PROFILE_NAMES={mixed:'Mixed values',products:'Product names',names:'Names and places',contacts:'Emails, phones and URLs',identifiers:'Codes and amounts',records:'Records with separate fields',plisi:'Real pl-isi product names'};
export const catalogOptions=profile=>({fields:profile==='records'?['name','email','phone','code','url']:['text']});

export function random(seed) {
  let state=seed>>>0;
  return ()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state/4294967296;};
}

const names=['Álvaro García','Élodie Bernard','Aled Evans','Søren Nørgaard','Łukasz Kowalski','Nguyễn Minh','İpek Yılmaz','João da Silva','François Dubois','Zoë de Vries','Dvořák Novák','María José','André Müller','Léa Martin','Budi Santoso','Dewi Lestari'];
const cities=['Jakarta','São Paulo','København','Kraków','İstanbul','Montréal','Banten','Düsseldorf'];
const flavors=['cheese','bbq','onion','garlic','balado','mushroom','sea salt','pepper','lemon','cocoa','coffee','herbs'];
const descriptors=['','smoked ','spicy ','creamy ','roasted ','premium ','mild ','vegan '];
const forms=['seasoning','powder','sauce','dip','blend','flakes'];

const anchors=[
 ['products','cheese seasoning'],['products','bbq seasoning'],['products','smoked cheese seasoning'],['products','spicy bbq seasoning'],
 ['products','creamy cheese seasoning'],['products','onion powder'],['products','cheese seasoning with bbq sauce'],['products','plain salt'],
 ['products','cheese smoked and bbq spicy'],['products','Vitamin C (500mg)'],['products','Vitamin C (1000mg)'],['products','Vitamin D (1000IU)'],
 ['names','Álvaro García'],['names','Élodie Bernard'],['names','Søren Nørgaard'],['names','noté'],
 ['contacts','and@example.com'],['contacts','not@example.org'],['contacts','+62 812-3456-7890'],['contacts','https://example.org/catalog/(500mg)'],
 ['identifiers','ABC-AND-123'],['identifiers','C*01'],['identifiers','C?01'],['identifiers','IDR 24983.10'],
 ['notes','salt and pepper'],['notes','salt AND pepper'],['notes','Dairy (fresh OR frozen)'],['notes','()'],
 ['notes','cheese  seasoning'],['notes','"cheese seasoning"'],['notes','blueberry'],['notes','blackberry']
];

export function generateCatalog(size=20000,profile='mixed') {
  const count=Math.max(0,Math.min(250000,Math.trunc(Number(size)||0)));
  if(profile==='plisi')return PLISI_NAMES.slice(0,count).map((text,index)=>({id:'plisi-'+index,category:'products',text}));
  const values=[];
  const rng=random(0x52a61fc2);
  const pick=items=>items[Math.floor(rng()*items.length)];
  for(let i=0;i<count;i++) {
    const serial=String(i+1).padStart(6,'0');
    const name=pick(names),city=pick(cities),flavor=pick(flavors),descriptor=pick(descriptors),form=pick(forms);
    const email=['and','not','or','orders','contact','info','team'][i%7]+'.'+serial+'@'+['example.org','sample.test','catalog.example'][i%3];
    const phone='+62 '+['812','813','821','877'][i%4]+'-'+serial.slice(0,3)+'-'+serial.slice(3)+'0';
    const code=['ABC-AND-','SKU-NOT-','OR-','C*','LOT/'][i%5]+serial;
    const url='https://example.org/'+['catalog','people','orders'][i%3]+'/'+serial+(i%9===0?'/(500mg)':'');
    const product=descriptor+flavor+' '+form+(i%17===0?' (500mg)':'')+' · '+serial;
    if(profile==='records') {
      values.push({id:'record-'+serial,category:'records',name:i%3===0?product:name,email,phone,code,url,text:(i%3===0?product:name)+' · '+email+' · '+code});
      continue;
    }
    let kind=profile;
    if(kind==='mixed') kind=['products','names','contacts','identifiers','notes'][i%5];
    let text;
    if(kind==='products') text=product;
    else if(kind==='names') text=name+' · '+city+' · '+serial;
    else if(kind==='contacts')text=[email,phone,url][i%3];
    else if(kind==='identifiers')text=i%4===0?'IDR '+(24983+(i%379)).toFixed(2):code;
    else text=pick(['salt and pepper','notes (archived)','plain literal text','noté à Montréal','Jakarta Barat — unit '+serial,'x/y = a+b & c','literal \\ path; punctuation []{}','https://example.org/item?q=cheese&sort=name'])+' · '+serial;
    values.push({id:'value-'+serial,category:kind,text});
  }
  if(profile==='records') {
    const samples=[
      {name:'aged cheese',code:'S01',email:'and@example.com',phone:'+62 812-3456-7890',url:'https://example.org/item/(500mg)'},
      {name:'bbq seasoning',code:'ABC-AND-123',email:'orders@example.org',phone:'+62 813-0000-0001',url:'https://example.org/bbq'},
      {name:'Vitamin C (500mg)',code:'VC-500',email:'vitamin@example.org',phone:'+62 821-0000-0002',url:'https://example.org/vitamin?dose=500mg'},
      {name:'Álvaro García',code:'C*01',email:'alvaro@example.org',phone:'+62 877-0000-0003',url:'https://example.org/people/alvaro'}
    ];
    for(let i=0;i<Math.min(samples.length,values.length);i++)values[i]={id:'record-anchor-'+i,category:'records',...samples[i],text:samples[i].name+' · '+samples[i].code};
  } else {
    const relevant=anchors.filter(([category])=>profile==='mixed'||category===profile||(profile==='identifiers'&&category==='notes'));
    for(let i=0;i<Math.min(values.length,relevant.length);i++)values[i]={id:'anchor-'+i,category:relevant[i][0],text:relevant[i][1]};
  }
  return values;
}

export const EXAMPLES=[
 {label:'Literal phrase',query:'cheese seasoning'},
 {label:'Alternatives + suffix',query:'(cheese OR bbq) seasoning'},
 {label:'Exclude from both',query:'cheese OR bbq NOT creamy'},
 {label:'The five alternatives',query:'(cheese OR bbq) seasoning AND (smoked OR spicy) OR onion powder'},
 {label:'AND inside a phrase',query:'(cheese AND bbq) seasoning'},
 {label:'Exclude a whole phrase',query:'(cheese NOT bbq) seasoning'},
 {label:'Literal parentheses',query:'Vitamin C ((500mg) OR (1000mg))'},
 {label:'Nested alternatives',query:'(cheese OR (smoked OR spicy) bbq) seasoning'},
 {label:'Unbroken identifiers',query:'ABC-AND-123 OR and@example.com'},
 {label:'Case and accents',query:'álvaro OR ÉLODIE OR søren'},
 {label:'Match all, then narrow',query:'* AND seasoning'},
 {label:'Review a complex edge case',query:'(NOT cheese) (NOT bbq)'}
];
