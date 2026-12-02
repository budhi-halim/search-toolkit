/**
 * Nearfind 0.7.0: catalog word evidence with literal placement preserved.
 * Scores are similarities, not calibrated probabilities. All scores strictly
 * above the threshold survive. Prepared exact routes and normalization are
 * shared with the WASM adapter; DP, merge/filter/sort run in either core.
 */
export const VERSION = '0.7.0';
export const DEFAULT_THRESHOLD = 0.53;
export function validateMemoryOptions(options={}) {
  if(options.autoProfile!==undefined||options.calibration!==undefined)
    throw new RangeError('Automatic memory selection and calibration were removed; choose memory: "fast" (default) or "compact".');
  const memory=options.memory??'fast';
  if(memory!=='fast'&&memory!=='compact')
    throw new RangeError('memory must be "fast" (default) or "compact"; "auto" is no longer supported.');
  return memory;
}
export const MODEL = Object.freeze({
  genericSubstitution:1.05, insertion:0.95, deletion:0.95,
  repeatedCharacter:0.5, whitespace:0.25, transposition:0.55,
  shift:0.28, diacritic:0.28, spatialBase:0.24, spatialScale:0.62,
  sigmaX:1, sigmaY:0.8, wordStart:0.18, unfinishedSuffix:0.12,
  separator:0.18, typography:0.16, confusable:0.24, multigraph:0.38,
  lengthScale:0.40, minimumLongScale:1.90,
  offsetBase:0.72, offsetCharacter:0.025,
  shiftRunBase:0.18, shiftRunCharacter:0.045,
  reorderBase:0.24, reorderWord:0.12,
  width:0.16, substringStart:0.32,
  componentLengthScale:0.80, componentMinimumScale:3.60,
  structuredLengthScale:0.80, structuredMinimumScale:2.10,
  numericComponentCap:3.60,
  componentWeight:0.95,componentEvidence:0.20,
  phoneFormat:0.22, urlScheme:0.24, urlWww:0.24, urlRootSlash:0.10,
  structuredCase:0.08,
  wordEvidence:3,competition:1,globalWeight:0.85,globalAllowance:3,textConfusable:0.45,
});
function scoringModel(options) {
  const model={...MODEL},allowed=['wordEvidence','numericComponentCap','competition','componentMinimumScale','componentLengthScale','structuredMinimumScale','structuredLengthScale','globalWeight','globalAllowance','textConfusable','componentEvidence'];
  for(const [key,value]of Object.entries(options.scoring??{})){
    if(!allowed.includes(key))throw new RangeError('Unknown scoring option: '+key);
    if(!Number.isFinite(value)||value<0||(!['wordEvidence','competition','componentEvidence'].includes(key)&&value===0))throw new RangeError('Scoring parameters must be finite and nonnegative; component scales must be positive');
    if(key==='wordEvidence'&&![0,1,2,3].includes(value))throw new RangeError('wordEvidence must be 0, 1, 2 or 3');
    if(key==='globalWeight'&&value>1)throw new RangeError('globalWeight must be in (0, 1]');
    model[key]=value;
  }
  return Object.freeze(model);
}
export const KEYBOARD_ROWS = Object.freeze([
  {plain:String.fromCharCode(96)+'1234567890-=',shifted:'~!@#$%^&*()_+',x:0,y:0},
  {plain:'qwertyuiop[]\\',shifted:'QWERTYUIOP{}|',x:1.5,y:1},
  {plain:"asdfghjkl;'",shifted:'ASDFGHJKL:"',x:1.75,y:2},
  {plain:'zxcvbnm,./',shifted:'ZXCVBNM<>?',x:2.25,y:3},
]);
export function defaultKeyboard() {
  const keys=[];
  for(const row of KEYBOARD_ROWS) [...row.plain].forEach((key,i)=>{
    keys.push({key,x:row.x+i,y:row.y,shifted:false});
    if(row.shifted[i].toLowerCase()!==key) keys.push({key:row.shifted[i],x:row.x+i,y:row.y,shifted:true});
  });
  return keys;
}
export function normalize(text) { return String(text).normalize('NFC').toLowerCase(); }
// These are nonzero-cost visual/orthographic alternatives, never destructive
// normalization. The original codepoint remains available for exact identity.
const LATIN_BASE = new Map([['ø','o'],['ł','l'],['đ','d'],['ð','d'],['ı','i'],['ſ','s']]);
export function encodeText(text) {
  return Uint32Array.from([...normalize(text)], character=>{
    const code=character.codePointAt(0);
    const base=code>=0xff01&&code<=0xff5e?String.fromCharCode(code-0xfee0):LATIN_BASE.get(character)??character.normalize('NFD').replace(/\p{M}/gu,'');
    const hint=base.length===1&&base.charCodeAt(0)<128?base.charCodeAt(0):0;
    return (code|(hint<<21))>>>0;
  });
}
export function createKeyboardCostMatrix(keyboard=defaultKeyboard()) {
  const positions=new Map();
  for(const entry of keyboard) {
    if(!entry||typeof entry.key!=='string'||!Number.isFinite(entry.x)||!Number.isFinite(entry.y))
      throw new TypeError('Keyboard keys require a string key and finite x/y coordinates');
    const text=normalize(entry.key);
    if([...text].length===1&&text.codePointAt(0)<128) positions.set(text.codePointAt(0),entry);
  }
  const matrix=new Float64Array(128*128);
  for(let a=0;a<128;a++) for(let b=0;b<128;b++) {
    let cost=a===b?0:MODEL.genericSubstitution;
    const ka=positions.get(a),kb=positions.get(b);
    if(a!==b&&ka&&kb) {
      const dx=(ka.x-kb.x)/MODEL.sigmaX,dy=(ka.y-kb.y)/MODEL.sigmaY;
      const same=ka.x===kb.x&&ka.y===kb.y;
      const shift=Boolean(ka.shifted)!==Boolean(kb.shifted)?MODEL.shift:0;
      cost=Math.min(cost,(same?0:MODEL.spatialBase)+MODEL.spatialScale*.5*(dx*dx+dy*dy)+shift);
    }
    matrix[a*128+b]=cost;
  }
  return matrix;
}
const cp=value=>value&0x1fffff;
const SEPARATORS=new Set([9,10,11,12,13,32,45,95,160,0x1680,0x180e,0x2000,0x2001,0x2002,0x2003,0x2004,0x2005,0x2006,0x2007,0x2008,0x2009,0x200a,0x2010,0x2011,0x2012,0x2013,0x2014,0x2015,0x2028,0x2029,0x202f,0x205f,0x2212,0x3000]);
const BOUNDARY_PUNCT=new Set([46,47,58,64,92]);
export const isSeparator=value=>SEPARATORS.has(cp(value));
const isBoundary=value=>isSeparator(value)||BOUNDARY_PUNCT.has(cp(value));
const typographyGroups=[["'","\u2018","\u2019","\u201b","\u2032"],['"','\u201c','\u201d','\u201f','\u2033'],['/','\\'],['.','\u2024','\uff0e'],[',','\uff0c'],[':','\uff1a'],[';','\uff1b']];
const visualGroups=['il1|','o0','s5','b8','z2'];
const typography=new Map(),visual=new Map();
typographyGroups.forEach((group,index)=>group.forEach(char=>typography.set(char.codePointAt(0),index+1)));
visualGroups.forEach((group,index)=>[...group].forEach(char=>visual.set(char.codePointAt(0),index+1)));
function substitute(a,b,matrix,identifier,textConfusable=MODEL.textConfusable) {
  const ac=cp(a),bc=cp(b);
  if(ac===bc) return 0;
  if(SEPARATORS.has(ac)&&SEPARATORS.has(bc)) return MODEL.separator;
  if(typography.has(ac)&&typography.get(ac)===typography.get(bc)) return MODEL.typography;
  const visualCost=visual.has(ac)&&visual.get(ac)===visual.get(bc)?(identifier?MODEL.confusable:textConfusable):MODEL.genericSubstitution;
  const aa=a>>>21,bb=b>>>21;
  if(aa&&bb) {
    const accent=(ac===aa?0:ac>=0xff01&&ac<=0xff5e?MODEL.width:MODEL.diacritic)+(bc===bb?0:bc>=0xff01&&bc<=0xff5e?MODEL.width:MODEL.diacritic);
    return Math.min(MODEL.genericSubstitution,visualCost,matrix[aa*128+bb]+accent);
  }
  return Math.min(MODEL.genericSubstitution,visualCost);
}
export function multigraph(a,b) {
  if(a===114&&b===110) return 109;
  if(a===118&&b===118) return 119;
  if(a===99&&b===108) return 100;
  if(a===97&&b===101) return 230; // ae / æ
  if(a===111&&b===101) return 339; // oe / œ
  if(a===115&&b===115) return 223; // ss / ß
  if(a===116&&b===104) return 254; // th / þ
  return 0;
}
function editCost(current,previous) {
  if(isSeparator(current)) return MODEL.whitespace;
  return previous!==undefined&&cp(current)===cp(previous)?MODEL.repeatedCharacter:MODEL.insertion;
}
function identifierLike(item) {
  if(['phone','email','url','identifier','code'].includes(item.kind)) return true;
  if(['name','address'].includes(item.kind)) return false;
  if(item.kind==='identifier'||item.profile==='identifier'||item.identifier===true) return true;
  if(item.kind==='text'||item.profile==='text'||item.identifier===false) return false;
  return /[\p{N}_[\]{}\\/@#=]/u.test(item.text);
}
export function inferKind(text) {
  if(/^(?:https?:\/\/|www\.)[^\s]+$/iu.test(text))return 'url';
  if(/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(text))return 'email';
  if(/[+()\s\-\u2010-\u2015]/u.test(text)&&phoneKey(text)!==null)return 'phone';
  if(/^\S+$/u.test(text)&&/\p{L}/u.test(text)&&/\p{N}/u.test(text))return 'identifier';
  return null;
}
function identityKey(text,kind) {
  const value=String(text).normalize('NFC');
  if(kind==='email'){
    const at=value.lastIndexOf('@');return at<0?value:value.slice(0,at+1)+value.slice(at+1).toLowerCase();
  }
  if(kind==='url'){
    const match=value.match(/^((?:https?:\/\/)?)([^/?#]*)([\s\S]*)$/iu);
    return match?match[1].toLowerCase()+match[2].toLowerCase()+match[3]:value;
  }
  return value;
}
/** Canonical input for convenience wrappers and scheduler keys. Raw core search
 * retains its literal-whitespace API: pass this output to search AND dedupe to
 * opt into ordinary whitespace equivalence. Structured identity is preserved. */
export function canonicalizeQuery(text,{kind='auto'}={}) {
  const value=String(text).normalize('NFC');let profile=kind==='auto'?inferKind(value.trim()):kind;
  if(kind==='auto'&&profile===null){
    if(urlParts(value.trim()))profile='url';
    else if(/[@[\]{}=:/\\_+#]/u.test(value))profile='identifier';
  }
  if(['url','email','identifier','code','phone'].includes(profile))return identityKey(value.trim(),profile);
  return normalize(value).trim().replace(/\s+/gu,' ');
}
export const queryKey=canonicalizeQuery;
function phoneKey(text) {
  // Keep every digit, including country prefix and extension. Do not infer a
  // country, drop a leading zero, match a suffix, or collapse extension/main.
  const match=normalize(text).match(/^([+\d\s().\-\u2010-\u2015]+?)(?:\s*(?:ext\.?|x|#)\s*(\d+))?$/u);
  if(!match)return null;
  const main=match[1].replace(/\D/gu,'');
  return main.length>=7?main+'|'+(match[2]??''):null;
}
function urlParts(text) {
  // Intentionally smaller than a URL parser: preserve path, query, fragment,
  // ports and percent encodings. Only presentation aliases are proposed.
  const match=String(text).normalize('NFC').match(/^(https?:\/\/)?(www\.)?([^\s/?#]+)([^\s]*)$/iu);
  if(!match||!match[3].includes('.')||match[3].includes('@'))return null;
  const tail=match[4],root=tail==='/';
  return {key:match[3].toLowerCase()+(root?'':tail),scheme:(match[1]??'').toLowerCase(),www:Boolean(match[2]),root};
}
function prepareTypedRoutes(prepared) {
  const phones=new Map(),urls=new Map(),urlItems=[],caseIndex=new Map(),identityKeys=[];
  for(let index=0;index<prepared.ids.length;index++) {
    const kind=prepared.kinds[index],text=prepared.texts[index];
    if(['identifier','email','url'].includes(kind)){
      identityKeys[index]=identityKey(text,kind);addIndex(caseIndex,prepared.keys[index],index);
    }
    if(kind==='phone'){const key=phoneKey(text);if(key!==null)addIndex(phones,key,index);}
    if(kind==='url'){
      const value=urlParts(text);if(value){urlItems[index]=value;addIndex(urls,value.key,index);}
    }
  }
  return {phones,urls,urlItems,caseIndex,identityKeys};
}
function tokenKey(text) {
  const words=text.trim().split(/\s+/u);
  return words.length>=2?JSON.stringify([...words].sort()):null;
}
function addIndex(map,key,index) {
  const existing=map.get(key);
  if(existing) existing.push(index); else map.set(key,[index]);
}
function buildTrie(prepared) {
  const nodes=[
    {symbol:0,parent:0,depth:0,child:-1,sibling:-1,terminal:-1,edit:0,boundary:0,future:0,children:new Map()},
    {symbol:0,parent:1,depth:0,child:-1,sibling:-1,terminal:-1,edit:0,boundary:0,future:0,children:new Map()}
  ];
  const itemNext=new Int32Array(prepared.ids.length).fill(-1),itemNodes=new Uint32Array(prepared.ids.length);
  for(let index=0;index<prepared.ids.length;index++) {
    let at=prepared.identifiers[index];
    for(let p=prepared.offsets[index];p<prepared.offsets[index+1];p++) {
      const symbol=prepared.flat[p];
      let next=nodes[at].children.get(symbol);
      if(next===undefined) {
        next=nodes.length;
        const node={symbol,parent:at,depth:nodes[at].depth+1,child:-1,sibling:nodes[at].child,terminal:-1,edit:prepared.edits[p],boundary:prepared.boundaries[p],future:0,children:new Map()};
        nodes.push(node);nodes[at].children.set(symbol,next);nodes[at].child=next;
      }
      at=next;
    }
    itemNext[index]=nodes[at].terminal;nodes[at].terminal=index;itemNodes[index]=at;
  }
  for(let i=nodes.length-1;i>=2;i--) if(nodes[i].boundary||nodes[i].future) nodes[nodes[i].parent].future=1;
  const array=(key,Type=Uint32Array)=>Type.from(nodes,node=>node[key]);
  return {symbols:array('symbol'),parents:array('parent'),depths:array('depth'),children:array('child',Int32Array),siblings:array('sibling',Int32Array),terminals:array('terminal',Int32Array),edits:array('edit',Float64Array),boundaries:array('boundary',Uint8Array),futureBoundaries:array('future',Uint8Array),itemNext,itemNodes};
}
const COMPONENT_CHARACTER=/[\p{L}\p{M}\p{N}]/u;
const shape=text=>[...text].map(char=>/\p{N}/u.test(char)?'D':/[\p{L}\p{M}]/u.test(char)?'L':'P').join('');
const componentClass=char=>isSeparator(char.codePointAt(0))?0:COMPONENT_CHARACTER.test(char)?1:2;
function componentSpans(text) {
  const chars=[...text],spans=[];
  let start=-1,previous=0;
  for(let i=0;i<=chars.length;i++) {
    const kind=i<chars.length?componentClass(chars[i]):0;
    if(start>=0&&kind!==previous){spans.push(start,i);start=-1;}
    if(kind&&start<0)start=i;
    previous=kind;
  }
  return Uint32Array.from(spans);
}
function prepareComponents(prepared) {
  const dictionary=new Map(),tokens=[],lists=[],joined=[];
  // Catalog strings have already been encoded. Reuse their codepoint ->
  // alphabet-symbol mapping instead of normalizing/encoding every component
  // (and, formerly, every individual character of every joined component).
  const symbolsByCharacter=new Map(Array.from(prepared.alphabet,(value,index)=>[String.fromCodePoint(cp(value)),index]));
  const add=(text,symbols)=>{
    let id=dictionary.get(text);
    if(id===undefined){id=tokens.length;dictionary.set(text,id);tokens.push(symbols??Uint32Array.from(text,char=>symbolsByCharacter.get(char)));}
    return id;
  };
  for(const text of prepared.keys) {
    const chars=[...text],spans=componentSpans(text),parts=[];
    for(let i=0;i<spans.length;i+=2)parts.push(chars.slice(spans[i],spans[i+1]).join(''));
    const words=text.trim()?text.trim().split(/\s+/u):[];
    lists.push([...new Set([...parts,...words].map(text=>add(text)))]);joined.push(parts.join(''));
  }
  const count=tokens.length;
  const shapes=new Set([...dictionary.keys()].filter(text=>/\p{N}/u.test(text)).map(shape));
  const itemJoined=Uint32Array.from(joined,text=>add(text));
  const offsets=new Uint32Array(tokens.length+1),itemOffsets=new Uint32Array(lists.length+1);
  let length=0,partCount=0;
  for(let i=0;i<tokens.length;i++){offsets[i]=length;length+=tokens[i].length;}
  offsets[tokens.length]=length;
  const flat=new Uint32Array(length),edits=new Float64Array(length),pairs=new Uint32Array(length);
  tokens.forEach((token,i)=>{
    const start=offsets[i];flat.set(token,start);
    for(let j=0;j<token.length;j++){
      const value=prepared.alphabet[token[j]],before=j?prepared.alphabet[token[j-1]]:undefined;
      edits[start+j]=editCost(value,before);pairs[start+j]=j?multigraph(cp(before),cp(value)):0;
    }
  });
  for(let i=0;i<lists.length;i++){itemOffsets[i]=partCount;partCount+=lists[i].length;}
  itemOffsets[lists.length]=partCount;
  const items=new Uint32Array(partCount),maxLengths=new Uint32Array(lists.length);
  lists.forEach((parts,i)=>{items.set(parts,itemOffsets[i]);for(const id of parts)maxLengths[i]=Math.max(maxLengths[i],tokens[id].length);});
  const frequencies=new Uint32Array(count);
  for(const token of items)frequencies[token]++;
  const lexical=new Uint8Array(count);
  for(const [text,id]of dictionary)if(id<count&&/^[\p{L}\p{M}]+$/u.test(text))lexical[id]=1;
  return {count,offsets,flat,edits,pairs,itemOffsets,items,itemJoined,maxLengths,shapes,dictionary,frequencies,lexical};
}
function wordSpans(text) {
  const chars=[...text],spans=[];let start=-1;
  for(let i=0;i<=chars.length;i++) {
    if(i<chars.length&&!/\s/u.test(chars[i])){if(start<0)start=i;}
    else if(start>=0){spans.push([start,i,chars.slice(start,i).join('')]);start=-1;}
  }
  return spans;
}
function prepareWords(prepared) {
  const items=prepared.keys.map(text=>wordSpans(text).map(x=>x[2])),postings=new Map();
  // Fast mode indexes token positions for the same exact reorder windows that
  // compact mode finds in the already prepared word arrays. No approximation.
  const positions=prepared.memory==='fast'?new Map():null;
  items.forEach((words,index)=>{
    if(words.length<2)return;
    for(const word of new Set(words))addIndex(postings,word,index);
    if(positions)for(let at=0;at<words.length;at++){
      let list=positions.get(words[at]);if(!list){list=[];positions.set(words[at],list);}list.push(index,at);
    }
  });
  if(positions)for(const [word,list]of positions)positions.set(word,Uint32Array.from(list));
  return {items,postings,positions};
}
function prepareReorders(prepared,text,smart=true) {
  const query=wordSpans(text),count=query.length;if(count<2)return new Uint32Array(0);
  const literal=[...new Set(query.map(x=>x[2]))].sort((a,b)=>(prepared.words.postings.get(a)?.length??0)-(prepared.words.postings.get(b)?.length??0));
  // At most one query word may be damaged in this route. Therefore at least
  // one of any two distinct query words must occur literally in its window.
  // Enumerate every such window, with no candidate/result-count truncation.
  const records=[],seen=new Set();
  const consider=(index,start)=>{
    const words=prepared.words.items[index];
    if(start<0||start+count>words.length||(!smart&&(start!==0||words.length!==count)))return;
    const stamp=index+start*prepared.ids.length;if(seen.has(stamp))return;seen.add(stamp);
    const used=new Uint8Array(count);let unmatched=-1,displaced=0;
    for(let i=0;i<count;i++) {
      let match=words[start+i]===query[i][2]&&!used[i]?i:-1;
      if(match<0)for(let j=0;j<count;j++)if(!used[j]&&words[start+j]===query[i][2]){match=j;break;}
      if(match<0){if(unmatched>=0)return;unmatched=i;}
      else{used[match]=1;if(match!==i)displaced++;}
    }
    if(unmatched<0)return;
    const candidate=used.indexOf(0);if(candidate<0)return;
    if(candidate!==unmatched)displaced++;
    if(!displaced)return;
    const key=prepared.keys[index],prefix=start>0||key.trimStart().length!==key.length,suffix=start+count<words.length||key.trimEnd().length!==key.length;
    records.push(index,query[unmatched][0],query[unmatched][1],prepared.components.dictionary.get(words[start+candidate]),displaced,Number(prefix)|(Number(suffix)<<1));
  };
  for(const word of literal.slice(0,2)) {
    if(prepared.words.positions){
      const positions=prepared.words.positions.get(word)??[];
      for(let at=0;at<positions.length;at+=2){const index=positions[at],position=positions[at+1],last=prepared.words.items[index].length-count;
        for(let start=Math.max(0,position-count+1);start<=Math.min(position,last);start++)consider(index,start);
      }
    } else for(const index of prepared.words.postings.get(word)??[]){
      const words=prepared.words.items[index],last=words.length-count;
      for(let position=0;position<words.length;position++)if(words[position]===word)
        for(let start=Math.max(0,position-count+1);start<=Math.min(position,last);start++)consider(index,start);
    }
  }
  return Uint32Array.from(records);
}
export function prepareCatalog(catalog,options={}) {
  if(!Array.isArray(catalog)) throw new TypeError('catalog must be an array');
  const memory=validateMemoryOptions(options),requestedMemory=memory;
  const ids=[],texts=[],encoded=[],keys=[],tokenKeys=[],kinds=[];
  const unique=new Set(),alphabetMap=new Map(),alphabet=[];
  const identifiers=new Uint8Array(catalog.length),offsets=new Uint32Array(catalog.length+1);
  let length=0,maxLength=0;
  for(let i=0;i<catalog.length;i++) {
    const supplied=catalog[i],item=typeof supplied==='string'?{id:i,text:supplied}:supplied;
    if(!item||(typeof item.id!=='string'&&typeof item.id!=='number')) throw new TypeError('Each item needs an id');
    if(typeof item.text!=='string') throw new TypeError('Each item needs a text string');
    if(unique.has(item.id)) throw new TypeError('Catalog ids must be unique');
    unique.add(item.id);ids.push(item.id);texts.push(item.text);
    const legacyKind=item.profile==='text'||item.identifier===false?'text':item.profile==='identifier'||item.identifier===true?'identifier':null;
    const kind=item.kind??legacyKind??inferKind(item.text);
    kinds.push(kind==='code'?'identifier':kind);
    const text=normalize(item.text),values=encodeText(text);
    keys.push(text);tokenKeys.push(tokenKey(text));encoded.push(values);
    offsets[i]=length;length+=values.length;maxLength=Math.max(maxLength,values.length);
    identifiers[i]=identifierLike({...item,kind})?1:0;
    for(const value of values) if(!alphabetMap.has(value)) {alphabetMap.set(value,alphabet.length);alphabet.push(value);}
  }
  offsets[catalog.length]=length;
  const flat=new Uint32Array(length),edits=new Float64Array(length),boundaries=new Uint8Array(length);
  for(let i=0;i<encoded.length;i++) for(let j=0;j<encoded[i].length;j++) {
    const p=offsets[i]+j,value=encoded[i][j];
    flat[p]=alphabetMap.get(value);edits[p]=editCost(value,j?encoded[i][j-1]:undefined);boundaries[p]=isBoundary(value)?1:0;
  }
  const prepared={ids,texts,encoded,keys,tokenKeys,kinds,identifiers,offsets,flat,edits,boundaries,alphabet:Uint32Array.from(alphabet),alphabetMap,
    characters:Uint32Array.from(alphabet,cp),separators:Uint8Array.from(alphabet,value=>isSeparator(value)?1:0),matrix:createKeyboardCostMatrix(options.keyboard),maxLength,memory,
    standardTransforms:!options.keyboard,exactIndex:null,tokenIndex:null,trie:null,substitutionCache:null,components:null,model:scoringModel(options)};
  prepared.components=prepareComponents(prepared);
  prepared.words=prepareWords(prepared);
  prepared.typedRoutes=prepareTypedRoutes(prepared);
  if(memory==='fast') {
    // Quadratic caching is bounded by alphabet size, never by match count.
    // Larger alphabets retain the identical on-demand substitution path.
    if(alphabet.length<=512) {
      const a=alphabet.length;
      prepared.substitutionCache=new Float64Array(2*a*a);
      for(let profile=0;profile<2;profile++)for(let i=0;i<a;i++)for(let j=0;j<a;j++)
        prepared.substitutionCache[(profile*a+i)*a+j]=substitute(alphabet[i],alphabet[j],prepared.matrix,profile===1,prepared.model.textConfusable);
    }
    prepared.exactIndex=new Map();prepared.tokenIndex=new Map();
    keys.forEach((key,i)=>addIndex(prepared.exactIndex,key,i));
    tokenKeys.forEach((key,i)=>{if(key!==null)addIndex(prepared.tokenIndex,key,i);});
    prepared.trie=buildTrie(prepared);
  }
  const arrays=[identifiers,offsets,flat,edits,boundaries,prepared.alphabet,prepared.characters,prepared.separators,prepared.matrix,...encoded,...Object.values(prepared.components).filter(value=>ArrayBuffer.isView(value)),...(prepared.words.positions?.values()??[])];
  if(prepared.substitutionCache)arrays.push(prepared.substitutionCache);
  const typedArrayBytes=arrays.reduce((sum,array)=>sum+array.byteLength,0);
  const indexBytes=prepared.trie?Object.values(prepared.trie).reduce((sum,array)=>sum+array.byteLength,0):0;
  prepared.memoryInfo={profile:memory,requestedProfile:requestedMemory,typedArrayBytes:typedArrayBytes+indexBytes,indexBytes,
    catalogCodepoints:length,trieNodes:prepared.trie?.symbols.length??0,alphabetSize:alphabet.length,
    substitutionCacheBytes:prepared.substitutionCache?.byteLength??0,
    componentCount:prepared.components.count,
    componentBytes:Object.values(prepared.components).filter(value=>ArrayBuffer.isView(value)).reduce((sum,value)=>sum+value.byteLength,0),
    wordPositionBytes:[...(prepared.words.positions?.values()??[])].reduce((sum,value)=>sum+value.byteLength,0),
    note:'Exact typed-array payload only; JS strings, Maps, objects, allocator overhead, temporary query work, and WASM copies are not included.'};
  return prepared;
}
export function validateSearchOptions(options={},count) {
  const threshold=options.threshold??DEFAULT_THRESHOLD,mode=options.mode??'smart';
  if(!Number.isFinite(threshold)||threshold<0||threshold>1) throw new RangeError('threshold must be in [0, 1]');
  if(!['smart','whole'].includes(mode)) throw new RangeError('mode must be smart or whole');
  const eligible=options.eligible??null;
  if(eligible!==null&&(!(eligible instanceof Uint8Array)||(count!==undefined&&eligible.length!==count)))throw new RangeError('eligible must be a Uint8Array with one byte per catalog entry');
  return {threshold,smart:mode==='smart',eligible};
}
export function scoreScale(length) { return Math.max(length>=4?MODEL.minimumLongScale:1,MODEL.lengthScale*length); }
function standardTransformMaps() {
  const shifted=new Map(),left=new Map(),right=new Map();
  for(const row of KEYBOARD_ROWS) {
    const plain=[...row.plain],upper=[...row.shifted];
    for(let i=0;i<plain.length;i++) {
      shifted.set(plain[i],upper[i].toLowerCase());shifted.set(upper[i].toLowerCase(),plain[i]);
      for(const layer of [plain,upper]) {
        if(i>0)left.set(layer[i].toLowerCase(),layer[i-1].toLowerCase());
        if(i+1<layer.length)right.set(layer[i].toLowerCase(),layer[i+1].toLowerCase());
      }
    }
  }
  return [[left,'offset'],[right,'offset'],[shifted,'shift']];
}
const TRANSFORM_MAPS=standardTransformMaps();
function transformedQueries(text) {
  const variants=[];
  for(const [map,kind] of TRANSFORM_MAPS) {
    let count=0;const chars=[...text].map(char=>{const next=map.get(char)??char;if(next!==char)count++;return next;});
    if(count>=2) variants.push({key:chars.join(''),cost:kind==='shift'?MODEL.shiftRunBase+MODEL.shiftRunCharacter*count:MODEL.offsetBase+MODEL.offsetCharacter*count});
  }
  return variants;
}
/** Complete the existing whole-value word-swap route inside a smart substring.
 * Every token must agree exactly, with its multiplicity, in one contiguous
 * window. We do not join distant words or turn a phrase into a bag-of-words.
 * The same reorder and prefix/suffix costs apply; the cutoff is unchanged. */
function smartReorderRoutes(prepared,text,sorted,costs) {
  const query=text.trim().split(/\s+/u),count=query.length;
  const distinct=[...new Set(query)];if(distinct.length<2)return;
  let rarest=null,postings=null;
  for(const word of distinct){const list=prepared.words.postings.get(word)??[];if(postings===null||list.length<postings.length){rarest=word;postings=list;}}
  if(!postings.length)return;
  const minimum=MODEL.reorderBase+MODEL.reorderWord*2,seen=new Set();
  const consider=(index,start)=>{
    const words=prepared.words.items[index];
    if(words.length<=count||costs[index]<=minimum)return;
    const stamp=index+start*prepared.ids.length;if(seen.has(stamp))return;seen.add(stamp);
    const window=words.slice(start,start+count);
    if(JSON.stringify([...window].sort())!==sorted)return;
    let displaced=0;for(let at=0;at<count;at++)if(window[at]!==query[at])displaced++;
    if(!displaced)return;
    const key=prepared.keys[index],prefix=start>0||key.trimStart().length!==key.length,suffix=start+count<words.length||key.trimEnd().length!==key.length;
    const cost=MODEL.reorderBase+MODEL.reorderWord*displaced+(prefix?MODEL.substringStart:0)+(suffix?MODEL.unfinishedSuffix:0);
    costs[index]=Math.min(costs[index],cost);
  };
  const atPosition=(index,position)=>{
    const last=prepared.words.items[index].length-count;
    if(last<1||costs[index]<=minimum)return;
    // Only windows containing the rarest exact query token can qualify.
    for(let start=Math.max(0,position-count+1);start<=Math.min(position,last);start++)consider(index,start);
  };
  if(prepared.words.positions){const positions=prepared.words.positions.get(rarest);for(let at=0;at<positions.length;at+=2)atPosition(positions[at],positions[at+1]);}
  else for(const index of postings){const words=prepared.words.items[index];for(let at=0;at<words.length;at++)if(words[at]===rarest)atPosition(index,at);}
}
export function exactRouteCosts(prepared,text,smart=true,original=text) {
  const costs=new Float64Array(prepared.ids.length).fill(Infinity);
  const apply=(key,cost)=>{
    if(prepared.exactIndex) {for(const index of prepared.exactIndex.get(key)??[])costs[index]=Math.min(costs[index],cost);}
    else for(let index=0;index<prepared.keys.length;index++) if(prepared.keys[index]===key)costs[index]=Math.min(costs[index],cost);
  };
  // A literal identity is also a feasible route in whole/short-query search.
  // Besides avoiding an unnecessary alignment, it gives a safe upper bound on
  // the best eligible base cost before the trie is visited.
  apply(text,0);
  if(prepared.standardTransforms) for(const variant of transformedQueries(text)) apply(variant.key,variant.cost);
  const sorted=tokenKey(text);
  if(sorted!==null) {
    const queryWords=text.trim().split(/\s+/u);
    const consider=index=>{
      const words=prepared.keys[index].trim().split(/\s+/u);
      let displaced=0;
      for(let j=0;j<words.length;j++) if(words[j]!==queryWords[j])displaced++;
      if(displaced)costs[index]=Math.min(costs[index],MODEL.reorderBase+MODEL.reorderWord*displaced);
    };
    if(prepared.tokenIndex) for(const index of prepared.tokenIndex.get(sorted)??[])consider(index);
    else for(let index=0;index<prepared.tokenKeys.length;index++) if(prepared.tokenKeys[index]===sorted)consider(index);
  }
  if(smart&&[...text].length>=3)for(let index=0;index<prepared.keys.length;index++) {
    const candidate=prepared.keys[index],at=candidate.indexOf(text);
    if(at>=0){const cost=(at?MODEL.substringStart:0)+(at+text.length<candidate.length?MODEL.unfinishedSuffix:0);costs[index]=Math.min(costs[index],cost);}
  }
  if(smart&&sorted!==null)smartReorderRoutes(prepared,text,sorted,costs);
  const phone=prepared.typedRoutes.phones.size?phoneKey(original):null;
  if(phone!==null)for(const index of prepared.typedRoutes.phones.get(phone)??[]) {
    if(prepared.keys[index]!==text)costs[index]=Math.min(costs[index],MODEL.phoneFormat);
  }
  const url=prepared.typedRoutes.urls.size?urlParts(original):null;
  if(url)for(const index of prepared.typedRoutes.urls.get(url.key)??[]) {
    const candidate=prepared.typedRoutes.urlItems[index];
    const cost=(url.scheme!==candidate.scheme?MODEL.urlScheme:0)+(url.www!==candidate.www?MODEL.urlWww:0)+(url.root!==candidate.root?MODEL.urlRootSlash:0);
    if(cost>0)costs[index]=Math.min(costs[index],cost);
  }
  return costs;
}
export function prepareQuery(prepared,text,smart=true) {
  const normalized=normalize(text),encoded=encodeText(normalized),m=encoded.length,a=prepared.alphabet.length;
  const chars=Uint32Array.from(encoded,cp),edits=Float64Array.from(encoded,(value,i)=>editCost(value,i?encoded[i-1]:undefined));
  const pairs=Uint32Array.from(chars,(value,i)=>i?multigraph(chars[i-1],value):0);
  const substitutions=new Float64Array(2*m*a);
  for(let profile=0;profile<2;profile++) for(let i=0;i<m;i++) {
    const symbol=prepared.alphabetMap.get(encoded[i]);
    if(prepared.substitutionCache&&symbol!==undefined) {
      const start=(profile*a+symbol)*a;
      substitutions.set(prepared.substitutionCache.subarray(start,start+a),(profile*m+i)*a);
    } else for(let k=0;k<a;k++) substitutions[(profile*m+i)*a+k]=substitute(encoded[i],prepared.alphabet[k],prepared.matrix,profile===1,prepared.model.textConfusable);
  }
  const components=componentSpans(normalized),componentScales=new Float64Array(components.length/2),componentWhole=new Uint8Array(components.length/2),queryChars=[...normalized];
  const syntax=char=>char!==undefined&&/[./:@\\\uff0e\uff0f\uff1a\uff20\uff3c]/u.test(char);
  let gateComponent=-1,gateStrength=0;
  for(let i=0;i<componentScales.length;i++) {
    const value=queryChars.slice(components[i*2],components[i*2+1]).join(''),length=components[i*2+1]-components[i*2];
    const numeric=/\p{N}/u.test(value),knownShape=prepared.components.shapes.has(shape(value));
    const bounded=syntax(queryChars[components[i*2]-1])||syntax(queryChars[components[i*2+1]]);
    // A completed query component needs a whole fuzzy explanation. The last
    // component may still be an unfinished word. Literal fragments and the
    // joined missing-separator route remain supported.
    const completed=i+1<componentScales.length&&length>=2&&COMPONENT_CHARACTER.test(queryChars[components[i*2]]);
    componentWhole[i]=bounded||!smart||completed?1:0;
    const structured=(numeric&&knownShape)||(bounded&&!numeric);
    componentScales[i]=structured?Math.max(prepared.model.structuredMinimumScale,prepared.model.structuredLengthScale*length):Math.max(prepared.model.componentMinimumScale,prepared.model.componentLengthScale*length);
    // A long numeric/mixed identifier component must not acquire an unlimited
    // error allowance from its length or from an intact surrounding scaffold.
    // The existing scale of short components is preserved.
    if(numeric)componentScales[i]=Math.min(componentScales[i],prepared.model.numericComponentCap);
    // This ordering affects work only. A rare/long component often proves a
    // candidate impossible before full-query alignment; every survivor still
    // receives the complete, identical scoring calculation.
    if(length>=3&&COMPONENT_CHARACTER.test(queryChars[components[i*2]])) {
      const token=prepared.components.dictionary.get(value),frequency=token===undefined?0:(prepared.components.frequencies[token]??0);
      const strength=length*(1+Math.log1p(prepared.ids.length/(1+frequency)));
      if(strength>gateStrength){gateStrength=strength;gateComponent=i;}
    }
  }
  const identityFloors=new Float64Array(prepared.ids.length),identityQueries=new Map();
  for(const index of prepared.typedRoutes.caseIndex.get(normalized)??[]) {
    const kind=prepared.kinds[index];
    if(!identityQueries.has(kind))identityQueries.set(kind,identityKey(text,kind));
    if(identityQueries.get(kind)!==prepared.typedRoutes.identityKeys[index])identityFloors[index]=MODEL.structuredCase;
  }
  const lexical=smart&&/^[\p{L}\p{M}]{3,}$/u.test(normalized)?prepared.model.wordEvidence:0;
  const componentCacheKeys=Array.from(componentWhole,(whole,i)=>(whole?'1':'0')+queryChars.slice(components[i*2],components[i*2+1]).join(''));
  return {encoded,chars,edits,pairs,substitutions,lexical,routes:exactRouteCosts(prepared,normalized,smart,text),identityFloors,scale:scoreScale(m),components,componentScales,componentWhole,componentCacheKeys,gateComponent,reorders:prepareReorders(prepared,normalized,smart)};
}
function fillColumn(current,parent,grandparent,query,profile,alphabetSize,symbol,character,previousCharacter,candidateEdit,boundary,smart) {
  current[0]=parent[0]+candidateEdit;
  if(smart&&boundary)current[0]=Math.min(current[0],MODEL.wordStart);
  let minimum=current[0],lookup=profile*query.chars.length*alphabetSize+symbol;
  const candidatePair=multigraph(previousCharacter,character);
  for(let i=1;i<=query.chars.length;i++,lookup+=alphabetSize) {
    let value=Math.min(current[i-1]+query.edits[i-1],parent[i]+candidateEdit,parent[i-1]+query.substitutions[lookup]);
    if(i>1&&query.chars[i-1]===previousCharacter&&query.chars[i-2]===character&&grandparent)value=Math.min(value,grandparent[i-2]+MODEL.transposition);
    if(candidatePair&&query.chars[i-1]===candidatePair&&grandparent)value=Math.min(value,grandparent[i-1]+MODEL.multigraph);
    if(i>1&&query.pairs[i-1]&&query.pairs[i-1]===character)value=Math.min(value,parent[i-2]+MODEL.multigraph);
    current[i]=value;minimum=Math.min(minimum,value);
  }
  return minimum;
}
function rootColumn(column,query) {
  column[0]=0;
  for(let i=1;i<=query.chars.length;i++)column[i]=column[i-1]+query.edits[i-1];
}
function scanCosts(prepared,query,smart,prune,maxCost,rows,costs) {
  const m=query.chars.length,a=prepared.alphabet.length;
  for(let index=0;index<prepared.ids.length;index++) {
    if((query.eligible&&!query.eligible[index])||(query.active&&!query.active[index]))continue;
    let older=rows[0],previous=rows[1],current=rows[2];
    const start=prepared.offsets[index],n=prepared.offsets[index+1]-start,profile=prepared.identifiers[index];
    previous[0]=0;
    for(let j=1;j<=n;j++) {
      previous[j]=previous[j-1]+prepared.edits[start+j-1];
      if(smart&&prepared.boundaries[start+j-1])previous[j]=Math.min(previous[j],MODEL.wordStart);
    }
    let previousMin=0,dead=false;
    for(let i=1;i<=m;i++) {
      current[0]=previous[0]+query.edits[i-1];
      let minimum=current[0];
      const lookup=(profile*m+i-1)*a;
      for(let j=1;j<=n;j++) {
      const p=start+j-1,symbol=prepared.flat[p],character=prepared.characters[symbol];
        const before=j>1?prepared.characters[prepared.flat[p-1]]:0;
        let value=Math.min(previous[j]+query.edits[i-1],current[j-1]+prepared.edits[p],previous[j-1]+query.substitutions[lookup+symbol]);
        if(i>1&&j>1&&query.chars[i-1]===before&&query.chars[i-2]===character)value=Math.min(value,older[j-2]+MODEL.transposition);
        if(j>1&&multigraph(before,character)&&multigraph(before,character)===query.chars[i-1])value=Math.min(value,previous[j-2]+MODEL.multigraph);
        if(i>1&&query.pairs[i-1]&&query.pairs[i-1]===character)value=Math.min(value,older[j-1]+MODEL.multigraph);
        current[j]=value;minimum=Math.min(minimum,value);
      }
      if(prune&&minimum>maxCost&&previousMin>maxCost){dead=true;break;}
      previousMin=minimum;
      const spare=older;older=previous;previous=current;current=spare;
    }
    let cost=dead?Infinity:previous[n];
    if(!dead&&smart)for(let j=1;j<n;j++)cost=Math.min(cost,previous[j]+MODEL.unfinishedSuffix);
    costs[index]=cost;
  }
}
function trieCosts(prepared,query,smart,prune,maxCost,columns,costs,minima,partials) {
  const trie=prepared.trie,m=query.chars.length;
  for(let profile=0;profile<2;profile++) {
    rootColumn(columns[0],query);minima[0]=0;partials[0]=Infinity;
    for(let index=trie.terminals[profile];index>=0;index=trie.itemNext[index])costs[index]=columns[0][m];
    let node=trie.children[profile];
    while(node>=0) {
      if(query.activeNodes&&!query.activeNodes[node]) {
        while(node!==profile&&trie.siblings[node]<0)node=trie.parents[node];
        node=node===profile?-1:trie.siblings[node];continue;
      }
      const depth=trie.depths[node],parentNode=trie.parents[node],symbol=trie.symbols[node],character=prepared.characters[symbol];
      const previousCharacter=depth>1?prepared.characters[trie.symbols[parentNode]]:0;
      const parent=columns[depth-1],current=columns[depth],grandparent=depth>1?columns[depth-2]:null;
      partials[depth]=smart?Math.min(partials[depth-1],depth>1?parent[m]+MODEL.unfinishedSuffix:Infinity):Infinity;
      const minimum=fillColumn(current,parent,grandparent,query,profile,prepared.alphabet.length,symbol,character,previousCharacter,trie.edits[node],trie.boundaries[node],smart);
      minima[depth]=minimum;
      const cost=Math.min(current[m],partials[depth]);
      for(let index=trie.terminals[node];index>=0;index=trie.itemNext[index])costs[index]=cost;
      const dead=prune&&minimum>maxCost&&minima[depth-1]>maxCost&&(!smart||(!trie.futureBoundaries[node]&&partials[depth]>maxCost));
      if(!dead&&trie.children[node]>=0) {node=trie.children[node];continue;}
      while(node!==profile&&trie.siblings[node]<0)node=trie.parents[node];
      node=node===profile?-1:trie.siblings[node];
    }
  }
}
function tokenContains(prepared,query,begin,end,token) {
  const parts=prepared.components,start=parts.offsets[token],last=parts.offsets[token+1]-(end-begin);
  if(start>last)return false;
  if(begin===end)return true;
  const symbols=parts.flat,characters=prepared.characters,queryChars=query.chars,first=queryChars[begin],length=end-begin;
  for(let p=start;p<=last;p++) {
    if(first!==characters[symbols[p]])continue;
    let i=1;
    while(i<length&&queryChars[begin+i]===characters[symbols[p+i]])i++;
    if(i===length)return true;
  }
  return false;
}
function tokenDistance(prepared,query,begin,end,token,profile,rows,substring=false,whole=false,literalShortcut=true) {
  if(literalShortcut&&tokenContains(prepared,query,begin,end,token))return 0;
  const parts=prepared.components,start=parts.offsets[token],n=parts.offsets[token+1]-start,m=end-begin,a=prepared.alphabet.length;
  const symbols=parts.flat,characters=prepared.characters,edits=parts.edits,pairs=parts.pairs;
  const queryChars=query.chars,queryEdits=query.edits,queryPairs=query.pairs,substitutions=query.substitutions;
  let older=rows[0],previous=rows[1],current=rows[2];
  previous[0]=0;
  for(let j=1;j<=n;j++)previous[j]=substring?MODEL.wordStart:previous[j-1]+edits[start+j-1];
  for(let i=1;i<=m;i++) {
    const qi=begin+i-1,lookup=(profile*queryChars.length+qi)*a;
    const queryEdit=queryEdits[qi],queryCharacter=queryChars[qi],queryBefore=i>1?queryChars[qi-1]:0,queryPair=i>1?queryPairs[qi]:0;
    current[0]=previous[0]+queryEdit;
    let before=0;
    for(let j=1;j<=n;j++) {
      const p=start+j-1,symbol=symbols[p],character=characters[symbol],pair=pairs[p];
      let value=Math.min(previous[j]+queryEdit,current[j-1]+edits[p],previous[j-1]+substitutions[lookup+symbol]);
      if(i>1&&j>1&&queryCharacter===before&&queryBefore===character)value=Math.min(value,older[j-2]+MODEL.transposition);
      if(j>1&&pair&&pair===queryCharacter)value=Math.min(value,previous[j-2]+MODEL.multigraph);
      if(queryPair&&queryPair===character)value=Math.min(value,older[j-1]+MODEL.multigraph);
      current[j]=value;before=character;
    }
    const spare=older;older=previous;previous=current;current=spare;
  }
  let best=previous[n];
  if(!whole)for(let j=1;j<n;j++)best=Math.min(best,previous[j]+MODEL.unfinishedSuffix);
  return best;
}
function componentDistance(prepared,query,index,q,cache,rows) {
    const parts=prepared.components,profile=prepared.identifiers[index];
    const begin=query.components[q*2],end=query.components[q*2+1],length=end-begin;
    let best=Infinity;
    for(let p=parts.itemOffsets[index];p<parts.itemOffsets[index+1];p++) {
      const token=parts.items[p],slot=(q*2+profile)*parts.count+token;
      let distance=cache[slot];
      if(distance<0) {
        const tokenLength=parts.offsets[token+1]-parts.offsets[token];
        const difference=query.componentWhole[q]?Math.abs(length-tokenLength):Math.max(0,length-tokenLength);
        // Every length-changing operation costs >= .25 per removed/added
        // codepoint. Literal containment is a separate zero-cost route, so
        // check that route before using the whole-token length bound.
        if(difference*MODEL.whitespace>=best) {
          if(!tokenContains(prepared,query,begin,end,token))continue;
          distance=0;
        }else distance=tokenDistance(prepared,query,begin,end,token,profile,rows,false,Boolean(query.componentWhole[q]));
        cache[slot]=distance;
      }
      best=Math.min(best,distance);if(best===0)break;
    }
    const joined=parts.itemJoined[index];
    if(best!==0) {
      if(tokenContains(prepared,query,begin,end,joined))best=0;
      else if(length>parts.maxLengths[index])best=Math.min(best,tokenDistance(prepared,query,begin,end,joined,profile,rows,true));
    }
    return best/query.componentScales[q];
}
function componentCost(prepared,query,index,cache,rows) {
  let worst=0,total=0;
  for(let q=0;q<query.componentScales.length;q++) {
    const distance=componentDistance(prepared,query,index,q,cache,rows);
    worst=Math.max(worst,distance);total+=distance;
  }
  // An exact scaffold must not hide several independently damaged segments.
  // The worst component still gets full weight; additional mismatched
  // components contribute evidence without diluting it with exact components.
  return Number.isFinite(worst)?(worst+prepared.model.componentEvidence*Math.max(0,total-worst))*query.scale:Infinity;
}
function lexicalEvidence(prepared,query,index,cache,rows) {
  const parts=prepared.components,profile=prepared.identifiers[index],{globalWeight,globalAllowance}=prepared.model;
  const valueLength=prepared.offsets[index+1]-prepared.offsets[index];
  let intrinsic=Infinity,base=Infinity,literal=false,exact=false;
  for(let p=parts.itemOffsets[index];p<parts.itemOffsets[index+1];p++) {
    const token=parts.items[p];if(!parts.lexical[token])continue;
    if(query.lexical>=2&&tokenContains(prepared,query,0,query.chars.length,token))literal=true;
    const slot=profile*parts.count+token;
    let distance=cache[slot];
    if(distance<0){distance=tokenDistance(prepared,query,0,query.chars.length,token,profile,rows,false,true,false);cache[slot]=distance;}
    if(distance===0)exact=true;
    const length=parts.offsets[token+1]-parts.offsets[token],scale=Math.max(query.scale,scoreScale(length));
    const discounted=distance<=globalAllowance?distance*globalWeight:distance-(1-globalWeight)*globalAllowance;
    const evidence=discounted*query.scale/scale;
    intrinsic=Math.min(intrinsic,evidence);
    base=Math.min(base,evidence+(valueLength===length?0:MODEL.unfinishedSuffix*globalWeight));
  }
  return {intrinsic:literal?0:intrinsic,base,exact};
}

export function createNearfind(catalog,options={}) {
  const prepared=prepareCatalog(catalog,options);
  // Encoded source copies were useful while preparing the selected profile;
  // flat alphabet IDs now contain all information needed by either traversal.
  const encodedBytes=prepared.encoded.reduce((sum,array)=>sum+array.byteLength,0);
  prepared.encoded=null;
  prepared.memoryInfo.retainedJsTypedArrayBytes=prepared.memoryInfo.typedArrayBytes-encodedBytes;
  prepared.memoryInfo.note+=' typedArrayBytes is constructed payload; retainedJsTypedArrayBytes excludes released construction copies.';
  let disposed=false,capacity=0,columns=[],queryWorkBytes=0,localCache=new Float64Array(0),localCacheKeys=[];
  const localRows=Array.from({length:3},()=>new Float64Array(prepared.maxLength+1));
  const costs=new Float64Array(catalog.length),intrinsics=new Float64Array(catalog.length);
  let lexicalCache=new Float64Array(0),lexicalCacheKey=null;
  const active=new Uint8Array(catalog.length),activeNodes=prepared.trie?new Uint8Array(prepared.trie.symbols.length):null;
  const minima=new Float64Array(prepared.maxLength+1),partials=new Float64Array(prepared.maxLength+1);
  const ensure=length=>{
    const required=prepared.memory==='fast'?length+1:prepared.maxLength+1;
    if(required<=capacity)return;
    capacity=Math.max(required,capacity*2,16);
    const count=prepared.memory==='fast'?prepared.maxLength+1:3;
    columns=Array.from({length:Math.max(3,count)},()=>new Float64Array(capacity));
    queryWorkBytes=columns.length*capacity*8+costs.byteLength+minima.byteLength+partials.byteLength;
  };
  return {
    metadata:{name:'Nearfind JS',version:VERSION,strategy:prepared.memory==='fast'?'shared-prefix trie':'prepared scan',count:catalog.length,model:prepared.model,memory:prepared.memoryInfo},
    search(text,searchOptions={}) {
      if(disposed)throw new Error('Engine has been disposed');
      const {threshold,smart,eligible}=validateSearchOptions(searchOptions,prepared.ids.length);
      if(threshold===1)return [];
      const query=prepareQuery(prepared,text,smart);
      query.eligible=eligible;
      if(!query.chars.length)return prepared.ids.flatMap((id,index)=>!eligible||eligible[index]?[{id,score:1,cost:0}]:[]);
      ensure(query.chars.length);
      costs.fill(Infinity);
      const cacheLength=query.components.length*prepared.components.count;
      if(localCache.length<cacheLength){const expanded=new Float64Array(cacheLength);expanded.set(localCache);localCache=expanded;}
      // Token distance depends on this component's characters, completion flag,
      // identifier context and the fixed catalog. Reuse unchanged components
      // between keystrokes without retaining an unbounded query history.
      const groupLength=2*prepared.components.count;
      for(let q=0;q<query.componentCacheKeys.length;q++)if(localCacheKeys[q]!==query.componentCacheKeys[q])localCache.fill(-1,q*groupLength,(q+1)*groupLength);
      localCacheKeys=query.componentCacheKeys;
      let maxCost=options.prune===false||threshold===0?Infinity:-Math.log(threshold)*query.scale+1e-10;
      if(Number.isFinite(maxCost)&&!query.lexical) {
        let knownBest=Infinity;
        for(let index=0;index<prepared.ids.length;index++)if(!eligible||eligible[index]) {
          knownBest=Math.min(knownBest,Math.max(query.identityFloors[index],query.routes[index]));
          if(knownBest===0)break;
        }
        // Final cost = base + c*scale*(base-best). A feasible route guarantees
        // best <= knownBest, hence every passing base <= this bound. This is
        // independent of catalog size/profile and never discards an alias.
        const factor=prepared.model.competition*query.scale;
        if(knownBest<maxCost)maxCost=knownBest+(maxCost-knownBest)/(1+factor)+1e-10;
      }
      // The existing local guard is >= componentWeight * any one component's
      // normalized cost * query scale. Independent exact/alias routes bypass
      // the guard and are kept. Marking the surviving trie ancestors lets smart
      // search skip branches even when a later punctuation restart is possible.
      const gateLength=query.gateComponent<0?0:query.components[2*query.gateComponent+1]-query.components[2*query.gateComponent];
      const gated=options.prune!==false&&Number.isFinite(maxCost)&&prepared.ids.length>=256&&query.componentScales.length>=2&&query.gateComponent>=0&&query.chars.length>=2*gateLength;
      query.active=null;query.activeNodes=null;
      if(gated) {
        active.fill(0);if(activeNodes)activeNodes.fill(0);
        for(let index=0;index<prepared.ids.length;index++) {
          if(eligible&&!eligible[index])continue;
          if(query.identityFloors[index]>maxCost)continue;
          if(query.routes[index]>maxCost&&MODEL.componentWeight*componentDistance(prepared,query,index,query.gateComponent,localCache,localRows)*query.scale>maxCost)continue;
          active[index]=1;
          if(activeNodes)for(let node=prepared.trie.itemNodes[index];!activeNodes[node];node=prepared.trie.parents[node])activeNodes[node]=1;
        }
        query.active=active;query.activeNodes=activeNodes;
      }
      const {globalWeight,globalAllowance}=prepared.model;
      const globalBudget=maxCost<=globalWeight*globalAllowance?maxCost/globalWeight:maxCost+(1-globalWeight)*globalAllowance;
      if(prepared.trie)trieCosts(prepared,query,smart,options.prune!==false,globalBudget,columns,costs,minima,partials);
      else scanCosts(prepared,query,smart,options.prune!==false,globalBudget,columns,costs);
      for(let p=0;p<query.reorders.length;p+=6) {
        const index=query.reorders[p];if((eligible&&!eligible[index])||(gated&&!active[index]))continue;
        const wordCost=tokenDistance(prepared,query,query.reorders[p+1],query.reorders[p+2],query.reorders[p+3],prepared.identifiers[index],localRows,false,true,false);
        costs[index]=Math.min(costs[index],wordCost+MODEL.reorderBase+MODEL.reorderWord*query.reorders[p+4]+(query.reorders[p+5]&1?MODEL.substringStart:0)+(query.reorders[p+5]&2?MODEL.unfinishedSuffix:0));
      }
      const matches=[];
      if(query.lexical){
        if(lexicalCache.length!==2*prepared.components.count)lexicalCache=new Float64Array(2*prepared.components.count).fill(-1);
        const key=normalize(text);if(key!==lexicalCacheKey){lexicalCache.fill(-1);lexicalCacheKey=key;}
      }
      let best=Infinity,hasExactWord=false;
      for(let index=0;index<prepared.ids.length;index++) {
        if(eligible&&!eligible[index])continue;
        const alignment=costs[index],raw=alignment<=globalAllowance?alignment*globalWeight:alignment-(1-globalWeight)*globalAllowance,route=query.routes[index];
        const local=raw<=maxCost&&route>raw?componentCost(prepared,query,index,localCache,localRows):raw;
        let cost=Math.max(query.identityFloors[index],route<=raw?route:Math.min(route,raw+MODEL.componentWeight*Math.max(0,local-raw)));
        let intrinsic=cost;
        if(query.lexical){
          const word=lexicalEvidence(prepared,query,index,lexicalCache,localRows);
          hasExactWord ||= word.exact && query.identityFloors[index]===0;
          // For a single alphabetic query, a route at or below the maximum
          // literal substring cost is an actual literal occurrence. Keyboard
          // offset routes cost more; phone/URL/reorder routes cannot apply.
          // Keep its existing placement cost instead of flattening every
          // exact word inside a longer value to the same lexical base cost.
          const literalPlacement=query.lexical>=3&&route<=MODEL.substringStart+MODEL.unfinishedSuffix;
          if(!literalPlacement)cost=Math.max(query.identityFloors[index],Math.min(cost,word.base));
          intrinsic=Math.min(cost,word.intrinsic);
        }
        costs[index]=cost;intrinsics[index]=intrinsic;best=Math.min(best,intrinsic);
      }
      const competition=prepared.model.competition*(query.lexical>=2&&hasExactWord?3:1);
      for(let index=0;index<prepared.ids.length;index++) {
        if(eligible&&!eligible[index])continue;
        const base=costs[index];
        if(!Number.isFinite(base)||base>maxCost)continue;
        const margin=Math.max(0,intrinsics[index]-best),cost=margin===0?base:base+competition*query.scale*margin,score=Math.exp(-cost/query.scale);
        if(score>threshold)matches.push({id:prepared.ids[index],score,cost,index});
      }
      matches.sort((a,b)=>b.score-a.score||a.index-b.index);
      return matches.map(({id,score,cost})=>({id,score,cost}));
    },
    get memoryBytes(){return prepared.memoryInfo.retainedJsTypedArrayBytes+queryWorkBytes+localCache.byteLength+lexicalCache.byteLength+intrinsics.byteLength+localRows.reduce((sum,row)=>sum+row.byteLength,0)+active.byteLength+(activeNodes?.byteLength??0);},
    dispose(){disposed=true;columns=[];},
  };
}

