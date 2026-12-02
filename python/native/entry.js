import { createSearch } from './src/index.js';
globalThis.performance = { now: __searchClock };
// Python accepts finite JSON data, so this clone preserves its supported inputs.
globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
let index;
globalThis.searchToolkitCall = async function(payload) {
  try {
    const message=JSON.parse(payload);
    let result;
    if(message.method==='prepare') {
      const options=message.options;
      if(options && options.__pythonPolicyKeys) {
        const callback=globalThis.__searchPolicy;
        delete globalThis.__searchPolicy;
        const keys=options.__pythonPolicyKeys;
        delete options.__pythonPolicyKeys;
        options.inputPolicy=Object.fromEntries(keys.map(kind=>[kind,
          (text,context)=>JSON.parse(callback(kind,text,JSON.stringify(context)))]));
      }
      const next=await createSearch(message.catalog,options);
      index?.dispose();index=next;result=index.metadata;
    } else if(message.method==='close') {
      index?.dispose();index=undefined;result=null;
    } else {
      if(!index)throw Object.assign(new Error('Prepare an index first'),{code:'NOT_READY'});
      if(!['fuzzySearch','logicalSearch','combinedSearch','queryKey'].includes(message.method))throw new Error('Unknown method');
      result=index[message.method](message.query,message.options);
    }
    return JSON.stringify({ok:true,result});
  } catch(error) {
    return JSON.stringify({ok:false,error:{code:error.code??'ENGINE_ERROR',message:error.message}});
  }
};
