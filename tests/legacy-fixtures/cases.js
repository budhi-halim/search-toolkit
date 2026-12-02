import {Text as T,Yes,Deny as N,Both as A,Either as O,Join as J,expandReference,renderModel,wordsOf} from './reference.js';
import {random,generateCatalog} from './catalog.js';

const base=['cheese seasoning','bbq seasoning','cheese creamy seasoning','creamy cheese seasoning','smoked cheese seasoning','spicy bbq seasoning','onion powder','plain salt','cheese seasoning with bbq sauce','cheese smoked / bbq spicy','cheese smoked / cheese spicy','bbq smoked / bbq spicy','cheese seasoning smoked spicy','bbq seasoning creamy smoked','cheese (aged) seasoning','cheese  seasoning','"cheese seasoning"','','cheese seasoning + bbq seasoning'];
const cheese=[0,2,3,4,8,9,10,12,14,15,16,18];
const all=base.map((_,i)=>i);
const make=(name,query,data,expected,extra={})=>({name,query,data,expected,family:'Handwritten contract',...extra});

export const GOLDEN_CASES=[
 make('Unquoted literal phrase','cheese seasoning',base,[0,3,4,8,12,16,18]),
 make('Independent AND terms','cheese AND seasoning',base,[0,2,3,4,8,12,14,15,16,18]),
 make('Suffix across OR','(cheese OR bbq) seasoning',base,[0,1,3,4,5,8,12,13,16,18]),
 make('Suffix across AND','(cheese AND bbq) seasoning',base,[18]),
 make('Suffix across exclusion','(cheese NOT bbq) seasoning',base,[0,3,4,8,12,16]),
 make('Shared trailing exclusion','cheese OR bbq NOT creamy',base,[0,1,4,5,8,9,10,11,12,14,15,16,18]),
 make('Explicit AND NOT alias','cheese OR bbq AND NOT creamy',base,[0,1,4,5,8,9,10,11,12,14,15,16,18]),
 make('Later OR adds back an alternative','cheese NOT creamy OR bbq',base,[0,1,4,5,8,9,10,11,12,13,14,15,16,18]),
 make('OR NOT is a negative alternative','cheese OR NOT creamy',base,all.filter(i=>i!==13)),
 make('Equal precedence is left associative','cheese AND smoked OR bbq AND spicy',base,[5,9,10,11,12]),
 make('Confirmed five alternatives','(cheese OR bbq) seasoning AND (smoked OR spicy) OR onion powder',base,[4,5,6,12,13]),
 make('Unary negated alternative group','NOT (cheese OR bbq)',base,[6,7,17]),
 make('Negating AND differs from negating OR','NOT (cheese AND bbq)',base,all.filter(i=>![8,9,18].includes(i))),
 make('Double negation','NOT NOT cheese',base,cheese),
 make('Unary group','(NOT creamy)',base,all.filter(i=>![2,3,13].includes(i))),
 make('All on the left','* AND cheese',base,cheese),
 make('All on the right','cheese AND *',base,cheese),
 make('All disjunction','cheese OR *',base,all),
 make('Negated all','NOT *',base,[]),
 make('Blank query','',base,all),
 make('Outer padding only','  cheese seasoning  ',base,[0,3,4,8,12,16,18]),
 make('Case folding','CHEESE SEASONING',base,[0,3,4,8,12,16,18]),
 make('Internal doubled space stays literal','cheese  seasoning',base,[15]),
 make('Quotes are ordinary characters','"cheese seasoning"',base,[16]),
 make('Single plain parenthesis pair stays literal','(cheese)',['cheese','(cheese)','((cheese))','cheese seasoning'],[1,2]),
 make('Empty parentheses are literal','()',['plain','()','name ()','( )'],[1,2]),
 make('Literal prefix with OR','Vitamin C (500mg OR 1000mg)',['Vitamin C 500mg','Vitamin C 1000mg','Vitamin C (500mg)','Vitamin C (1000mg)'],[0,1]),
 make('Literal inner parentheses survive','Vitamin C ((500mg) OR (1000mg))',['Vitamin C 500mg','Vitamin C 1000mg','Vitamin C (500mg)','Vitamin C (1000mg)'],[2,3]),
 make('Literal parentheses inside Boolean group','(Vitamin C (500mg) OR Vitamin D (1000IU))',['Vitamin C (500mg)','Vitamin D (1000IU)','Vitamin C 500mg'],[0,1]),
 make('Redundant wrappers around advanced group','(((cheese OR bbq))) seasoning',base,[0,1,3,4,5,8,12,13,16,18]),
 make('Nested phrase choices','(cheese OR (smoked OR spicy) bbq) seasoning',['cheese seasoning','smoked bbq seasoning','spicy bbq seasoning','bbq seasoning','cheese smoked seasoning'],[0,1,2]),
 make('Prefix before negative group','smoked (cheese NOT bbq)',['smoked cheese','smoked cheese and bbq','smoked cheese and smoked bbq','plain'],[0,1]),
 make('Subword concatenation','(blue OR black)berry',['blueberry','blackberry','blue berry','black berry'],[0,1]),
 make('Written join space is retained','(blue OR black) berry',['blueberry','blackberry','blue berry','black berry'],[2,3]),
 make('Two positive choice groups','(cheese OR bbq) (seasoning OR powder)',['cheese seasoning','cheese powder','bbq seasoning','bbq powder','cheese spicy seasoning'],[0,1,2,3]),
 make('Left group controls adjacent compound groups','(cheese OR bbq) (smoked AND spicy)',['cheese smoked + bbq spicy','cheese smoked + cheese spicy','bbq smoked + bbq spicy','cheese smoked'],[1,2],{provisional:true}),
 make('Negative-by-negative compound consequence','(NOT cheese) (NOT bbq)',['cheese bbq','cheese','bbq','plain'],[0],{provisional:true}),
 make('Attached negative condition preserves full scope','(cheese NOT bbq) (smoked NOT spicy)',['cheese smoked','cheese smoked bbq smoked','cheese smoked bbq smoked bbq spicy','cheese smoked cheese spicy'],[0,2],{provisional:true}),
 make('Emails are not split at AND','and@example.com',['and@example.com','else@example.com','and@example.com.extra'],[0,2]),
 make('Uppercase email is not syntax','AND@example.com',['and@example.com','else@example.com'],[0]),
 make('Hyphenated operator inside a code','ABC-AND-123',['ABC-AND-123','ABC-XXX-123','ABC-and-123'],[0,2]),
 make('Accented word is not NOT','noté',['noté','plain','notée','note'],[0,2]),
 make('Ordinary lowercase connector word','salt and pepper',['salt and pepper','salt pepper','salt and mild pepper'],[0]),
 make('Inline star is literal','che*',['cheese','che*','che*se'],[1,2]),
 make('Inline question mark is literal','C?01',['CA01','C?01','C001'],[1]),
 make('Literal query mode shields operators','salt AND pepper',['salt AND pepper','salt pepper','pepper salt'],[0],{options:{literal:true}}),
 make('Literal mode shields grouping','(cheese OR bbq) seasoning',['cheese seasoning','(cheese OR bbq) seasoning'],[1],{options:{literal:true}}),
 make('Literal mode shields match-all','*',['cheese','C*01','*'],[1,2],{options:{literal:true}}),
 make('Unicode canonical equivalence','café',['café','cafe\u0301','cafe'],[0,1]),
 make('NFC composes across phrase joins','(e OR o)\u0301',['é','ó','e','o'],[0,1]),
 make('Whole phrase case mapping crosses joins','(Ο OR Α)Σ',['ΟΣ','ΑΣ','οσ','ασ'],[0,1]),
 make('Diacritics are not removed','garcía',['García','Garcia','GARCÍA'],[0,2]),
 make('Phone punctuation stays literal','+62 812-3456',['+62 812-3456','+628123456','+62 812-34567'],[0,2]),
 make('URL punctuation stays literal','https://example.org/a?x=1&y=2',['https://example.org/a?x=1&y=2','https://example.org/a?x=1&y=3'],[0]),
 make('Numeric comma stays literal','24,983.10',['24,983.10','24.983,10','24983.10'],[0]),
 make('Negated literal parentheses','NOT (500mg)',['Vitamin C (500mg)','Vitamin C 500mg','Vitamin C (1000mg)'],[1,2]),
 make('Plain unfinished parentheses remain literal','Vitamin C (500',['Vitamin C (500mg)','Vitamin C 500mg'],[0]),
 make('Multiple fields do not manufacture a phrase','cheese S01',[{name:'aged cheese',code:'S01'},{name:'cheese S01',code:'X'}],[1],{prepare:{fields:['name','code']},noLegacy:true}),
 make('AND can match separate fields','cheese AND S01',[{name:'aged cheese',code:'S01'},{name:'cheese S01',code:'X'}],[0,1],{prepare:{fields:['name','code']},noLegacy:true}),
 make('Negative queries respect external eligibility','NOT cheese',[{text:'bbq',allowed:false},{text:'plain',allowed:true},{text:'cheese',allowed:true}],[1],{filter:item=>item.allowed,noLegacy:true}),
 make('No result cap','*',Array.from({length:257},(_,i)=>'row '+i),Array.from({length:257},(_,i)=>i)),
 make('Empty catalog does not change valid status','cheese',[],[]),
 make('Missing string fields do not match phrases','cheese',[{},null,{text:12},{text:'cheese'}],[3],{noLegacy:true}),
 make('Match all includes records without string fields','*',[{},null,{text:12},{text:'cheese'}],[0,1,2,3],{noLegacy:true})
];

const binaryChoices=Array.from({length:12},(_,i)=>`(part${i}a OR part${i}b)`).join(' ');
const choicePath=side=>Array.from({length:12},(_,i)=>'part'+i+(typeof side==='function'?side(i):side)).join(' ');
GOLDEN_CASES.push(
 make('Compact NFA: 4096 phrase choices',binaryChoices,[choicePath('a'),choicePath('b'),choicePath(i=>i%2?'b':'a'),choicePath('a').replace('part6a','missing'),'prefix '+choicePath('a')+' suffix'],[0,1,2,4]),
 make('Compact NFA: overlapping branches',Array.from({length:16},()=>'(a OR aa)').join('')+'b',['a'.repeat(16)+'b','a'.repeat(32)+'b','a'.repeat(15)+'b','a'.repeat(32)+'c'],[0,1]),
 make('Compact NFA: emoji code units',Array.from({length:4},()=>'(🌶️ OR 🧀)').join(''),['🧀🧀🧀🧀','🌶️🧀🌶️🧀','🧀🧀🌶️','prefix 🧀🧀🧀🧀 suffix'],[0,1,3]),
 make('Compact NFA: punctuation is not regex',Array.from({length:4},()=>'(a+b OR a.b)').join('/'),['a+b/a.b/a+b/a.b','a.b/a.b/a.b/a.b','aaab/a.b/a+b/a.b','a+b/a.b/a+b'],[0,1]),
 make('Deep literal wrappers remain data','('.repeat(70)+'500mg'+')'.repeat(70),['('.repeat(70)+'500mg'+')'.repeat(70),'500mg'],[0]),
 {name:'Explicit structural depth limit',family:'Handwritten structural budgets',query:'('.repeat(70)+'cheese OR bbq'+')'.repeat(70),status:'invalid',diagnosticCode:'too_complex',data:['cheese'],noLegacy:true},
 {name:'Explicit input length limit',family:'Handwritten structural budgets',query:'x'.repeat(8193),status:'invalid',diagnosticCode:'too_complex',data:['x'],noLegacy:true}
);

export const STATUS_CASES=[
 ['cheese AND','incomplete'],['cheese OR','incomplete'],['cheese NOT','incomplete'],['NOT','incomplete'],
 ['AND','invalid'],['OR','invalid'],['(cheese OR)','incomplete'],['(cheese AND NOT)','incomplete'],
 ['(cheese OR bbq','incomplete'],['cheese OR AND bbq','invalid'],['cheese AND OR bbq','invalid'],
 ['cheese OR bbq)','invalid'],['(cheese OR AND bbq)','invalid']
];

const atoms=['cheese','bbq','smoked','spicy','onion powder','Vitamin C (500mg)','Élodie','García','noté','and@example.com','ABC-AND-123','+62 812','https://example.org','C*01','C?01','24,983.10','salt and pepper','(archived)','Søren','Łukasz','αβ','日本語'];
const safeAtoms=atoms.filter(x=>!x.includes(','));
const pick=(rng,values)=>values[Math.floor(rng()*values.length)];

function witnessData(model,rng) {
  const words=wordsOf(expandReference(model)).slice(0,8);
  const data=['unrelated sentinel value',''];
  for(const word of words){data.push(word);data.push('prefix '+word+' suffix');data.push(word.toUpperCase());data.push(word.normalize('NFD'));}
  const used=words.slice(0,5),limit=1<<used.length;
  for(let mask=1;mask<limit;mask++) data.push(used.filter((_,i)=>mask&(1<<i)).join(' | '));
  for(let j=0;j<4;j++)data.push(pick(rng,atoms)+' / '+pick(rng,atoms));
  return [...new Set(data)];
}

function randomTree(rng,depth) {
  if(depth<=0||rng()<0.35) return T(pick(rng,atoms));
  const operation=Math.floor(rng()*3);
  if(operation===0)return N(randomTree(rng,depth-1));
  return (operation===1?A:O)(randomTree(rng,depth-1),randomTree(rng,depth-1));
}

export const GENERATED_PER_FAMILY=512;
export const GENERATED_FAMILIES=['Generated literal values','Generated left-to-right chains','Generated Boolean nesting','Generated prefix/suffix','Generated nested phrase alternatives','Generated adjacent compound groups','Generated multi-field records','Generated filtered scope','Generated literal override'];

export function* generatedCases() {
  const rng=random(0x72491e3b);
  for(const family of GENERATED_FAMILIES)for(let iteration=0;iteration<GENERATED_PER_FAMILY;iteration++) {
    let model,query,options={},prepare,filter,noLegacy=false,provisional=false;
    const a=T(pick(rng,atoms)),b=T(pick(rng,atoms)),c=T(pick(rng,atoms));
    if(family==='Generated literal values') {
      model=a;query=a.text;
    } else if(family==='Generated left-to-right chains') {
      model=T(pick(rng,safeAtoms));query=model.text;
      for(let j=0;j<3+(iteration%4);j++){
        const next=T(pick(rng,safeAtoms));const op=pick(rng,['AND','OR','NOT','AND NOT','OR NOT']);
        model=op==='AND'?A(model,next):op==='OR'?O(model,next):op==='OR NOT'?O(model,N(next)):A(model,N(next));
        query+=' '+op+' '+next.text;
      }
    } else if(family==='Generated Boolean nesting') {
      model=randomTree(rng,3);query=renderModel(model);
      if(model.kind!=='text')query='('.repeat(iteration%5)+query+')'.repeat(iteration%5);
    } else if(family==='Generated prefix/suffix') {
      const choice=iteration%3===0?O(a,b):iteration%3===1?A(a,b):A(a,N(b));
      model=iteration%2===0?J(choice,T('suffix'+(iteration%7))):J(T('prefix'+(iteration%7)),choice);
      query=renderModel(model);
    } else if(family==='Generated nested phrase alternatives') {
      model=J(O(a,J(O(b,c),T('part'+(iteration%5)))),T('end'+(iteration%3)));
      query=renderModel(model);
    } else if(family==='Generated adjacent compound groups') {
      const d=T(pick(rng,atoms));
      const left=iteration%3===0?O(a,b):iteration%3===1?A(a,b):A(a,N(b));
      const right=iteration%4===0?O(c,d):iteration%4===1?A(c,d):iteration%4===2?A(c,N(d)):N(c);
      model=J(left,right,iteration%5===0?'':' ');query=renderModel(model);provisional=true;
    } else if(family==='Generated literal override') {
      query=pick(rng,['salt AND pepper','(cheese OR bbq) seasoning','NOT *','Vitamin (','x ) AND y','"salt OR pepper"','()','A AND NOT B OR C'])+' '+iteration;
      model=T(query);options={literal:true};noLegacy=true;
    } else {
      model=iteration%3===0?A(a,b):iteration%3===1?O(a,N(b)):A(O(a,b),N(c));query=renderModel(model);
    }
    let data=witnessData(model,rng);
    if(family==='Generated multi-field records') {
      data=data.map((text,i)=>({name:i%2===0?text:'elsewhere',code:i%2===0?'S01':text,text:'display only',allowed:true}));
      data.push({name:a.text,code:b.text,text:'display only',allowed:true});
      prepare={fields:['name','code']};noLegacy=true;
    } else if(family==='Generated filtered scope') {
      data=data.map((text,i)=>({text,allowed:(i+iteration)%3!==0}));filter=item=>item.allowed;noLegacy=true;
    }
    yield {name:family+' '+iteration,family,query,model,data,options,prepare,filter,noLegacy,provisional};
  }
  for(let i=0;i<GENERATED_PER_FAMILY;i++) {
    const [query,status]=STATUS_CASES[i%STATUS_CASES.length];
    yield {name:'Syntax state '+i,family:'Generated syntax states',query:query.replaceAll('cheese','sample'+i),status,data:i%2?[]:['plain'],noLegacy:true};
  }
}

const realData=generateCatalog(6477,'plisi');
export function* realCatalogCases() {
  const labels=['cheese','bbq','seasoning','powder','onion','garlic','balado','smoked'];
  for(let i=0;i<64;i++) {
    const a=T(labels[i%8]),b=T(labels[Math.floor(i/8)]);
    const model=i%4===0?A(a,b):i%4===1?O(a,b):i%4===2?A(a,N(b)):J(O(a,b),T('seasoning'));
    yield {name:'Real catalog '+i,family:'Real pl-isi snapshot',query:renderModel(model),model,data:realData};
  }
}

export const TOTAL_CASES=GOLDEN_CASES.length+(GENERATED_FAMILIES.length+1)*GENERATED_PER_FAMILY+64;
export function* allCases(){yield* GOLDEN_CASES;yield* generatedCases();yield* realCatalogCases();}
