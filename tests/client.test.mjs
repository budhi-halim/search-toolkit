import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchClient } from '../src/client.js';
import { createSearchWorkerHandler } from '../src/search-worker.js';
import { queryKeyForOptions } from '../src/index.js';

const gate = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const task = () => new Promise(resolve => setTimeout(resolve, 0));
function fixture({ waiting, fail } = {}) {
  const built = [], calls = [], workers = [];
  class ProtocolWorker {
    constructor() {
      workers.push(this); this.terminated = false;
      this.handle = createSearchWorkerHandler({
        postMessage: message => { if (!this.terminated) queueMicrotask(() => this.onmessage?.({ data: structuredClone(message) })); },
        createIndex: async (catalog, options) => {
          const tag = catalog[0]?.text ?? 'empty'; built.push({ tag, memory: options.memory });
          if (waiting?.tag === tag) await waiting.gate.promise;
          if (fail === tag) throw new Error('Could not prepare catalog');
          const result = mode => query => { calls.push({ mode, query, tag }); return { status: 'valid', mode, matches: [{ id: catalog[0]?.id, score: .8, item: tag }], diagnostics: [], timings: { endToEndMs: 1 } }; };
          return { nearfind: result('nearfind'), logical: result('logical'), combined: result('combined'), dispose() {}, metadata: { tag, memoryMode: options.memory } };
        },
      });
    }
    postMessage(message) { queueMicrotask(() => this.handle({ data: structuredClone(message) })); }
    terminate() { this.terminated = true; }
  }
  return { client: createSearchClient({ workerFactory: () => new ProtocolWorker() }), built, calls, workers };
}

test('readiness awaits completed preparation; all three direct calls complete', async () => {
  const waiting = { tag: 'new', gate: gate() }, { client, built, calls } = fixture({ waiting });
  const states = []; client.subscribe(state => states.push(state));
  let done = false;
  const preparing = client.replace(['new']).then(value => { done = true; return value; });
  await task(); assert.equal(done, false); assert.equal(client.state, 'loading');
  await assert.rejects(client.combined('new'), { name: 'NotReadyError' });
  waiting.gate.resolve(); const ready = await preparing;
  assert.equal(ready.metadata.memoryMode, 'fast'); assert.equal(client.state, 'ready');
  const results = await Promise.all([client.nearfind('new'), client.logical('new'), client.combined('new')]);
  assert.deepEqual(results.map(r => r.mode), ['nearfind', 'logical', 'combined']);
  assert.equal(calls.length, 3); assert.equal(built.length, 1);
  assert.ok(states.some(s => s.phase === 'preparing')); assert.ok(states.at(-1).ready);
  client.dispose();
});

test('global exact field policy preserves case in semantic keys', () => {
  assert.notEqual(queryKeyForOptions('abc', { match: 'exact' }), queryKeyForOptions('ABC', { match: 'exact' }));
  assert.equal(queryKeyForOptions('abc', { match: 'exact', caseSensitive: false }), queryKeyForOptions('ABC', { match: 'exact', caseSensitive: false }));
});

test('same-scope refresh retains ready snapshot until swap, new scope retires immediately', async () => {
  const waiting = { tag: 'new', gate: gate() }, { client, workers } = fixture({ waiting });
  const first = await client.replace(['old'], { scopeKey: 'one' });
  const next = client.replace(['new'], { scopeKey: 'one' });
  await task(); assert.equal(client.state, 'updating');
  assert.equal((await client.logical('old')).matches[0].item, 'old');
  waiting.gate.resolve(); await next;
  assert.equal(workers[0].terminated, true); assert.notEqual(client.revision, first.revision);
  const fetching = gate(); const changed = client.refresh(() => fetching.promise, { scopeKey: 'two' });
  assert.equal(client.ready, false); assert.equal(client.status.phase, 'fetching');
  await assert.rejects(client.nearfind('old'), { name: 'NotReadyError' });
  fetching.resolve(['scope two']); await changed; assert.equal(client.scopeKey, 'two');
  client.dispose();
});

test('failure preserves old same-scope snapshot, and superseded loaders never publish', async () => {
  const { client } = fixture({ fail: 'bad' }); await client.replace(['good']);
  await assert.rejects(client.replace(['bad']), /Could not prepare/);
  assert.equal((await client.combined('good')).matches[0].item, 'good');
  const loading = gate(); const old = client.refresh(() => loading.promise);
  const rejected = assert.rejects(old, { name: 'AbortError' });
  await client.replace(['newest']); await rejected;
  loading.resolve(['outdated']); await task();
  assert.equal((await client.combined('newest')).matches[0].item, 'newest');
  client.dispose();
});

test('semantic scheduling key preserves operator case, exact code case, and revision', async () => {
  const { client } = fixture();
  await client.replace(['one']);
  const plain = client.queryKey('test', { mode: 'combined' });
  assert.equal(client.queryKey(' TEST ', { mode: 'combined' }), plain);
  assert.notEqual(client.queryKey('a or b'), client.queryKey('a OR b'));
  assert.notEqual(client.queryKey('a  b', { mode: 'logical' }), client.queryKey('a b', { mode: 'logical' }));
  assert.notEqual(client.queryKey('test', { mode: 'nearfind' }), plain);
  await client.replace(['two']); assert.notEqual(client.queryKey('test', { mode: 'combined' }), plain);
  client.dispose();
});

test('live updates keep string IDs stable after removal', async () => {
  const { client } = fixture(); await client.replace(['first', 'second']);
  await client.remove(['0']); const result = await client.combined('second');
  assert.equal(result.matches[0].id, '1');
  await assert.rejects(client.logical('second', { filter() { return true; } }), /allowedIds/);
  client.dispose();
});

test('null placeholders retain stable IDs through worker live updates', async () => {
  const { client } = fixture();
  await client.replace([null, 'second']);
  await client.remove(['0']);
  assert.equal((await client.combined('second')).matches[0].id, '1');
  await client.upsert([{ id: '1', text: 'updated' }]);
  assert.equal((await client.combined('updated')).matches[0].item, 'updated');
  client.dispose();
});
