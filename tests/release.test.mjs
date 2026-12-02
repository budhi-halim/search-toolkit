import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSearch, fuzzySearch, logicalSearch, combinedSearch, defaultInputPolicy } from '../src/index.js';
import { createSearchClient } from '../src/client.js';
import { createSearchWorkerHandler } from '../src/search-worker.js';
const wasmBytes = await readFile(new URL('../prebuilt/search.wasm', import.meta.url));
const build = (rows, options = {}) => createSearch(rows, { wasmBytes, ...options });

test('agreed public APIs preserve result sets, scores and fixed eligibility universe', async () => {
  const index = await build(['cheese seasoning', 'bbq seasoning', 'creamy cheese seasoning', 'onion']);
  try {
    for (const [name, legacy, helper] of [['fuzzySearch','nearfind',fuzzySearch],['logicalSearch','logical',logicalSearch],['combinedSearch','combined',combinedSearch]]) {
      for (const query of ['cheees seasoning', '(cheese OR bbq) seasoning NOT creamy', 'NOT cheese', '*', 'cheese OR']) {
        const options = { allowedIds: ['0','1','3'] };
        assert.deepEqual(helper(index, query, options).matches, index[legacy](query, options).matches);
        assert.equal(helper(index, query, options).status, index[legacy](query, options).status);
      }
    }
  } finally { index.dispose(); }
});
test('default policy preserves literal whitespace and reports transformed query', async () => {
  const index = await build(['café', 'A  B']);
  try {
    assert.equal(index.logicalSearch('cafe\u0301').inputChanged, true);
    assert.equal(index.logicalSearch('A B').matches.length, 0);
    assert.equal(index.logicalSearch('A  B').matches.length, 1);
  } finally { index.dispose(); }
});
test('custom policy changes matching text without changing returned original records', async () => {
  const inputPolicy = { query: x => x.replaceAll('_',' '), value: x => x.replaceAll('_',' ') };
  const index = await build([{id: 'x', text: 'hello_world', price: 10}], {inputPolicy});
  try { assert.equal(index.logicalSearch('hello world').matches[0].item.text, 'hello_world'); }
  finally { index.dispose(); }
});
test('disabling policy retains type, Unicode and resource safety checks', async () => {
  const index = await build(['okay'], { inputPolicy: false });
  try {
    assert.throws(() => index.logicalSearch('\ud800'), {code:'INVALID_UNICODE'});
    assert.throws(() => index.logicalSearch('\0'), {code:'INVALID_INPUT'});
    assert.equal(index.fuzzySearch('a'.repeat(8193)).status, 'invalid');
    assert.throws(() => index.fuzzySearch(5), {code:'INVALID_ARGUMENT'});
    assert.throws(() => index.fuzzySearch('a',{threshold:1.5}), {code:'INVALID_OPTION'});
  } finally { index.dispose(); }
  assert.throws(() => index.combinedSearch('x'), {code:'DISPOSED'});
});
test('aborted direct work rejects before entering native execution', async () => {
  const controller = new AbortController();controller.abort();
  await assert.rejects(build(['test'],{signal:controller.signal}), {code:'ABORTED'});
  const index = await build(['test']);
  try { assert.throws(() => index.fuzzySearch('test',{signal:controller.signal}), {code:'ABORTED'}); }
  finally { index.dispose(); }
});
test('custom policy failures and invalid return types carry stable error codes', async () => {
  await assert.rejects(build(['test'],{inputPolicy:{value:()=>null}}),{code:'INVALID_INPUT_POLICY'});
  await assert.rejects(build(['test'],{inputPolicy:{value:()=>{throw Error('custom');}}}),{code:'INPUT_POLICY_ERROR'});
  assert.equal(defaultInputPolicy.value('cafe\u0301'),'café');
});
test('worker cancellation drops stale replies and permits the next search', async () => {
  let pendingReply;
  const client = createSearchClient({wasmBytes,workerFactory:()=>{
    const worker={terminated:false,terminate(){this.terminated=true;}};
    const handler=createSearchWorkerHandler({postMessage:message=>{
      if (message.type==='results') pendingReply=()=>worker.onmessage?.({data:message});
      else queueMicrotask(()=>worker.onmessage?.({data:message}));
    }});
    worker.postMessage=message=>{queueMicrotask(()=>handler({data:structuredClone(message)}));};
    return worker;
  }});
  try {
    await client.replace(['test']);
    const controller=new AbortController();
    const result=client.fuzzySearch('test',{signal:controller.signal});
    controller.abort();
    await assert.rejects(result,{code:'ABORTED'});
    await new Promise(resolve=>setTimeout(resolve,5)); pendingReply?.();
    const next=client.logicalSearch('test');
    await new Promise(resolve=>setTimeout(resolve,5));pendingReply();
    assert.equal((await next).matches.length,1);
  } finally {client.dispose();}
});

test('custom Worker policy preserves case-dependent keys and executes in the Worker', async () => {
  const inputPolicyModule = new URL('./fixtures/input-policy.mjs', import.meta.url).href;
  const client = createSearchClient({wasmBytes,inputPolicyModule,workerFactory:()=>{
    const worker={terminate(){this.onmessage=null;}};
    const handler=createSearchWorkerHandler({postMessage:message=>queueMicrotask(()=>worker.onmessage?.({data:message}))});
    worker.postMessage=message=>queueMicrotask(()=>handler({data:structuredClone(message)}));return worker;
  }});
  try {
    await client.replace(['alpha','beta']);
    assert.notEqual(client.queryKey('A'),client.queryKey('a'));
    assert.equal((await client.logicalSearch('A')).matches[0].index,0);
    assert.equal((await client.logicalSearch('a')).matches[0].index,1);
  } finally {client.dispose();}
});
