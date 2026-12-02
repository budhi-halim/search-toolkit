// Emit the WASM result envelope for independent execution by the native Python build.
import fs from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createSearch } from '../src/index.js';
import { prepareDocuments, eligibilityRows } from '../src/documents.js';
import { allCases } from '../tests/legacy-fixtures/cases.js';
import { prepareReference, expandReference, searchReference } from '../tests/legacy-fixtures/reference.js';
import { buildCatalog, benchmarkQueries } from '../site/catalog.js';

const wasmBytes = await fs.readFile(new URL('../prebuilt/search.wasm', import.meta.url));
let index, data, count=0;
const emit = value => process.stdout.write(JSON.stringify(value)+'\n');
async function prepare(catalog,options={}) {
  index?.dispose();
  index=await createSearch(catalog,{...options,wasmBytes});
  data=catalog;
  emit({prepare:catalog,options});
}
function query(method,text,options={},name='') {
  const expected=index[method](text,options);
  delete expected.timings;
  emit({method,query:text,options,expected,name});
  count++;
  return expected;
}
for (const c of allCases()) {
  if(data!==c.data)await prepare(c.data,c.prepare);
  const options={...c.options,includeItem:false};
  if(c.filter) {
    const docs=prepareDocuments(c.data,c.prepare);
    const mask=eligibilityRows(docs,{...options,filter:c.filter});
    options.allowedIds=docs.rows.filter((row,i)=>mask[i]).map(row=>row.id);
  }
  const result=query('logicalSearch',c.query,options,c.name);
  const expected=c.status?[]:Array.from(c.expected??searchReference(prepareReference(c.data,c.prepare),expandReference(c.model),c.filter));
  if(result.status!==(c.status??'valid')||JSON.stringify(result.matches.map(m=>m.index))!==JSON.stringify(expected))throw Error('WASM language oracle mismatch: '+c.name);
}
for(const split of ['development','holdout']) {
  const packs=JSON.parse(gunzipSync(await fs.readFile(new URL('../studies/round3/fixtures-'+split+'.json.gz',import.meta.url))));
  for(const pack of packs) {
    await prepare(pack.items,pack.options);
    for(const c of pack.cases) {
      const options={...c.queryOptions,includeItem:false};
      const methods={nearfind:'fuzzySearch',logical:'logicalSearch',combined:'combinedSearch'};
      for(const mode of c.modes??['combined']) {
        query(methods[mode],c.query,options,c.id);
        if(c.negativeQuery)query(methods[mode],'NOT '+c.negativeQuery,options,c.id+' exclusion');
      }
    }
  }
}
for(const memory of ['fast','compact'])for(const layout of ['mixed','records']) {
  const catalog=buildCatalog({layout,size:20000});
  await prepare(catalog.items,{...catalog.options,memory});
  for(const text of benchmarkQueries({layout,items:catalog.items}).slice(0,12)) {
    for(const method of ['fuzzySearch','logicalSearch','combinedSearch'])query(method,text,{includeItem:false},'20000 '+memory+' '+layout);
  }
}
index?.dispose();
emit({done:count});
