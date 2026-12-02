/**
 * Deliberately simple, independent specification oracle.
 * Its model is authored before queries are rendered. It never calls the real
 * parser, matcher, normalizer, optimizer, or compiled-plan interpreter.
 * Expansion is bounded to the small test models; this is not a production engine.
 */
export const Text = value => ({kind:'text',text:value});
export const Yes = () => ({kind:'yes'});
export const Deny = term => ({kind:'deny',term});
export const Both = (a,b) => ({kind:'both',a,b});
export const Either = (a,b) => ({kind:'either',a,b});
export const Join = (a,b,gap=' ') => ({kind:'join',a,b,gap});

export function canonical(value) { return String(value).normalize('NFC').toLowerCase(); }

function mapWords(tree, mapper) {
  if(tree.kind==='text') return mapper(tree.text);
  if(tree.kind==='yes') return Yes();
  if(tree.kind==='deny') return Deny(mapWords(tree.term,mapper));
  return {kind:tree.kind,a:mapWords(tree.a,mapper),b:mapWords(tree.b,mapper)};
}

function expandRaw(model) {
  switch(model.kind) {
    case 'text': return Text(model.text);
    case 'yes': return Yes();
    case 'deny': return Deny(expandRaw(model.term));
    case 'both': return Both(expandRaw(model.a),expandRaw(model.b));
    case 'either': return Either(expandRaw(model.a),expandRaw(model.b));
    case 'join': {
      const left=expandRaw(model.a),right=expandRaw(model.b);
      return mapWords(left,word=>mapWords(right,other=>Text(word+model.gap+other)));
    }
    default: throw new Error('Unknown oracle model '+model.kind);
  }
}

export function expandReference(model) {
  return mapWords(expandRaw(model),word=>Text(canonical(word)));
}

export function evaluateReference(tree,fields) {
  switch(tree.kind) {
    case 'text': return fields.some(value=>value.includes(tree.text));
    case 'yes': return true;
    case 'deny': return !evaluateReference(tree.term,fields);
    case 'both': return evaluateReference(tree.a,fields)&&evaluateReference(tree.b,fields);
    case 'either': return evaluateReference(tree.a,fields)||evaluateReference(tree.b,fields);
    default: throw new Error('Reference requires expanded models');
  }
}

export function getValues(item,options={}) {
  if(typeof item==='string') return [item];
  if(options.getValues) {
    const values=options.getValues(item);
    return (Array.isArray(values)?values:[values]).filter(v=>typeof v==='string');
  }
  return (options.fields||['text']).map(key=>item?.[key]).filter(v=>typeof v==='string');
}

export function prepareReference(items,options={}) {
  return {items,values:items.map(item=>getValues(item,options).map(canonical))};
}

export function searchReference(prepared,expanded,filter) {
  const found=[];
  for(let index=0;index<prepared.values.length;index++) {
    if(filter&&!filter(prepared.items[index],index)) continue;
    if(evaluateReference(expanded,prepared.values[index])) found.push(index);
  }
  return Uint32Array.from(found);
}

/** Render structure, not a parsed query; Boolean groups are explicit. */
export function renderModel(model) {
  switch(model.kind) {
    case 'text':return model.text;
    case 'yes':return '*';
    case 'deny':return '(NOT '+renderModel(model.term)+')';
    case 'both':return '('+renderModel(model.a)+' AND '+renderModel(model.b)+')';
    case 'either':return '('+renderModel(model.a)+' OR '+renderModel(model.b)+')';
    case 'join':return renderModel(model.a)+model.gap+renderModel(model.b);
    default:throw new Error('Unknown model');
  }
}

export function wordsOf(expanded,result=[]) {
  if(expanded.kind==='text') result.push(expanded.text);
  else if(expanded.kind==='deny') wordsOf(expanded.term,result);
  else if(expanded.a){wordsOf(expanded.a,result);wordsOf(expanded.b,result);}
  return [...new Set(result)];
}
