import { coded, checkAbort, validateInputPolicy } from './input-policy.js';
import { queryKeyForOptions, DEFAULT_THRESHOLD } from './index.js';
import { validateMemoryOptions } from './vendor/nearfind.js';

/**
 * Browser worker client for the general search index. The client prepares a
 * replacement in a fresh worker, then swaps snapshots atomically. Old data may
 * remain searchable during a same-scope refresh; a changed scope clears it
 * immediately, before a loader is awaited. scopeKey is an invalidation token,
 * not an authorization mechanism: only send browser-authorized data here.
 */
const abortError = message => new DOMException(message, 'AbortError');
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
function receivedError(message, fallback) {
  const error = new Error(message.message || fallback);
  error.name = message.name || 'Error';
  error.code = message.code || coded(error).code;
  return error;
}

function constructClient(options = {}) {
  validateInputPolicy(options.inputPolicy);
  if (options.inputPolicy && Object.values(options.inputPolicy).some(value => typeof value === 'function')) throw new TypeError('Worker input policies must use inputPolicyModule, or pre-transform data and use inputPolicy:false');
  const engine = options.engine ?? 'wasm';
  if (engine !== 'wasm') throw new RangeError('This library build uses Rust/WASM');
  const memory = validateMemoryOptions(options);
  const workerFactory = options.workerFactory ?? ((url, init) => new Worker(url, init));
  if (typeof workerFactory !== 'function') throw new TypeError('workerFactory must be a function');
  const now = options.now ?? (() => performance.now());
  const idKey = options.idKey ?? 'id', textKey = options.textKey ?? 'text';
  const transferableOptions = { engine, memory, threshold: options.threshold ?? DEFAULT_THRESHOLD, idKey, textKey };
  for (const name of ['fields', 'kind', 'layout', 'match', 'caseSensitive', 'matchKey', 'typeKey',
    'scoring', 'keyboard', 'prune', 'includeItem', 'wasmBytes', 'typo', 'extent', 'searchable', 'policyKey', 'maxQueryWorkspaceBytes', 'maxPreparedQueryCacheBytes', 'inputPolicy', 'inputPolicyModule']) {
    if (options[name] !== undefined) transferableOptions[name] = options[name];
  }
  if (options.inputPolicyModule !== undefined) transferableOptions.inputPolicyModule = String(options.inputPolicyModule);
  if (options.wasmUrl !== undefined) transferableOptions.wasmUrl = String(options.wasmUrl);
  if (options.filter !== undefined || options.allowedIds !== undefined || options.eligible !== undefined)
    throw new TypeError('Pass allowedIds per search; constructor filters and internal eligible masks are not supported by the worker client');
  let workerOptions;
  try { workerOptions = structuredClone(transferableOptions); }
  catch (error) { throw new TypeError('Worker engine options must be serializable data; functions cannot be sent to a Worker', { cause: error }); }
  let active = null, pending = null, disposed = false, revision = 0, requestId = 0, generatedId = 0;
  const listeners = new Set();
  let lastError = null;
  const state = () => disposed ? 'disposed' : pending ? (active ? 'updating' : 'loading') : active ? 'ready' : 'empty';
  function status() { return { state: state(), phase: pending?.phase ?? (active ? 'ready' : 'idle'), ready: Boolean(active), updating: Boolean(pending), revision: active?.revision ?? null, scopeKey: requestedScope, error: lastError }; }
  function emit() { const value = status(); for (const listener of listeners) { try { listener(value); } catch (error) { setTimeout(() => { throw error; }, 0); } } }
  let requestedScope = options.scopeKey ?? 'default';
  if (typeof requestedScope !== 'string') throw new TypeError('scopeKey must be a string');

  function stopWorker(worker) {
    if (!worker) return;
    worker.onmessage = null; worker.onerror = null;
    worker.terminate();
  }
  function retire(snapshot, reason) {
    if (!snapshot) return;
    for (const request of snapshot.requests.values()) request.reject(abortError(reason));
    snapshot.requests.clear();
    stopWorker(snapshot.worker);
  }
  function abandonPending(reason) {
    const previous = pending;
    if (!previous) return;
    pending = null;
    previous.controller.abort();
    stopWorker(previous.worker);
    previous.reject(abortError(reason));
  }
  function begin(updateOptions = {}) {
    if (disposed) throw new Error('Search client has been disposed');
    const scopeKey = updateOptions.scopeKey ?? requestedScope;
    const transition = updateOptions.transition ?? 'retain';
    if (typeof scopeKey !== 'string') throw new TypeError('scopeKey must be a string');
    if (!['retain', 'clear'].includes(transition)) throw new RangeError('transition must be retain or clear');
    abandonPending('Superseded by a newer catalog request');
    requestedScope = scopeKey;
    if (active && (transition === 'clear' || active.scopeKey !== scopeKey)) {
      retire(active, 'Catalog scope changed or was cleared'); active = null;
    }
    const operation = { ...deferred(), revision: ++revision, scopeKey, transition,
      controller: new AbortController(), worker: null, startedAt: now(), fetchMs: 0, inputCopyMs: 0,
      preparationStartedAt: null, catalog: null, phase: updateOptions.phase ?? 'preparing' };
    lastError = null;
    pending = operation;
    emit();
    return operation;
  }
  function fail(operation, error) {
    if (pending !== operation) return;
    pending = null;
    operation.controller.abort();
    stopWorker(operation.worker);
    operation.reject(error);
    lastError = error; emit();
  }
  function copyCatalog(catalog) {
    if (!Array.isArray(catalog)) throw new TypeError('catalog must be an array');
    const copied = structuredClone(catalog);
    if ((workerOptions.layout ?? (workerOptions.fields?.length ? 'records' : 'mixed')) === 'records' && copied.some(item => typeof item === 'string'))
      throw new TypeError('Record layouts require object rows; use mixed or separate for strings');
    // Assign the same initial string IDs as the direct index, but retain these
    // IDs after removals. Rebuilding a shortened bare string array would shift
    // every subsequent ID and break caller-held filters/references.
    return copied.map((item, index) => item === null ? { [idKey]: String(index) } : typeof item === 'string'
      ? { [idKey]: String(index), [textKey]: item }
      : item && typeof item === 'object' && item[idKey] == null
        ? { ...item, [idKey]: String(index) } : item);
  }
  function prepare(operation, catalog) {
    if (pending !== operation) return;
    try {
      const copying = now();
      operation.catalog = copyCatalog(catalog);
      operation.inputCopyMs = now() - copying;
      operation.preparationStartedAt = now();
      operation.phase = 'preparing'; emit();
      const worker = workerFactory(new URL('./search-worker.js', import.meta.url), { type: 'module' });
      operation.worker = worker;
      let snapshot = null;
      worker.onmessage = event => {
        const message = event.data;
        if (!message || message.revision !== operation.revision || message.scopeKey !== operation.scopeKey) return;
        if (message.type === 'ready') {
          if (pending !== operation) return;
          const receivedAt = now();
          const timing = {
            totalMs: receivedAt - operation.startedAt,
            fetchMs: operation.fetchMs, inputCopyMs: operation.inputCopyMs,
            workerRoundTripMs: receivedAt - operation.preparationStartedAt,
            indexPrepareMs: message.prepareMs,
            note: 'Total includes fetch, input snapshot copy, worker startup, message copies/scheduling, and index preparation. Worker round trip includes index preparation; these overlapping values must not be added.',
          };
          snapshot = { worker, revision: operation.revision, scopeKey: operation.scopeKey,
            catalog: operation.catalog, metadata: message.metadata, timing, requests: new Map() };
          const previous = active;
          active = snapshot; pending = null; lastError = null;
          retire(previous, 'Replaced by a newer prepared catalog snapshot');
          operation.resolve({ revision: snapshot.revision, scopeKey: snapshot.scopeKey,
            count: snapshot.catalog.length, metadata: snapshot.metadata, timing });
          emit();
        } else if (message.type === 'prepare-error') {
          fail(operation, receivedError(message, 'Catalog preparation failed'));
        } else if (message.type === 'results' || message.type === 'search-error') {
          if (active !== snapshot || !snapshot) return;
          const request = snapshot.requests.get(message.requestId);
          if (!request) return;
          snapshot.requests.delete(message.requestId);
          if (message.type === 'search-error') request.reject(receivedError(message, 'Search failed'));
          else request.resolve({ ...message.result, revision: snapshot.revision, requestId: message.requestId, scopeKey: snapshot.scopeKey,
            timings: { ...message.result.timings, workerRoundTripMs: now() - request.startedAt } });
        }
      };
      worker.onerror = event => {
        const error = new Error(event.message || 'Search worker failed');
        if (pending === operation) fail(operation, error);
        if (active === snapshot && snapshot) { retire(snapshot, 'Search worker failed'); active = null; lastError = error; emit(); }
      };
      worker.postMessage({ type: 'prepare', revision: operation.revision, scopeKey: operation.scopeKey,
        catalog: operation.catalog, options: workerOptions });
    } catch (error) { fail(operation, error); }
  }
  function replace(catalog, updateOptions = {}) {
    let operation;
    try { operation = begin(updateOptions); prepare(operation, catalog); }
    catch (error) { return Promise.reject(error); }
    return operation.promise;
  }
  function refresh(loader, updateOptions = {}) {
    if (typeof loader !== 'function') return Promise.reject(new TypeError('refresh requires a loader({signal}) function'));
    let operation;
    try { operation = begin({ ...updateOptions, phase: 'fetching' }); }
    catch (error) { return Promise.reject(error); }
    // Supersession rejects operation.promise immediately even when a loader
    // ignores AbortSignal. Its late resolution is handled and discarded here.
    Promise.resolve().then(() => pending === operation ? loader({ signal: operation.controller.signal }) : undefined).then(catalog => {
      if (pending !== operation) return;
      operation.fetchMs = now() - operation.startedAt;
      prepare(operation, catalog);
    }, error => fail(operation, error));
    return operation.promise;
  }
  function searchMode(mode, query, searchOptions = {}) {
    if (disposed) return Promise.reject(new Error('Search client has been disposed'));
    try { checkAbort(searchOptions.signal); } catch (error) { return Promise.reject(error); }
    const snapshot = active;
    if (!snapshot) return Promise.reject(Object.assign(new Error('No prepared catalog is ready'), { name: 'NotReadyError' }));
    if (typeof searchOptions.filter === 'function')
      return Promise.reject(new TypeError('Worker filters must be serializable: use allowedIds; arbitrary filter functions are supported by the direct index API'));
    const request = { ...deferred(), startedAt: now() }, id = ++requestId;
    const signal = searchOptions.signal;
    const onAbort = () => { snapshot.requests.delete(id); request.reject(coded(abortError('Search request aborted'))); };
    for (const method of ['resolve', 'reject']) { const original = request[method]; request[method] = value => { signal?.removeEventListener('abort', onAbort); original(value); }; }
    signal?.addEventListener('abort', onAbort, { once: true });
    snapshot.requests.set(id, request);
    try {
      snapshot.worker.postMessage({ type: 'search', requestId: id, revision: snapshot.revision,
        scopeKey: snapshot.scopeKey, mode, query, options: Object.fromEntries(Object.entries(searchOptions).filter(([key]) => key !== 'signal')) });
    } catch (error) { snapshot.requests.delete(id); request.reject(error); }
    return request.promise;
  }
  function mutationBase() {
    if (disposed) throw new Error('Search client has been disposed');
    if (pending?.catalog) return { catalog: pending.catalog, scopeKey: pending.scopeKey };
    if (pending) throw new Error('Wait for the pending fetch before applying catalog mutations');
    if (!active) throw new Error('Prepare a catalog before applying mutations');
    return active;
  }
  function upsert(rows) {
    try {
      if (!Array.isArray(rows)) throw new TypeError('upsert requires an array of rows');
      const base = mutationBase();
      const next = new Map(base.catalog.map(item => [String(item[idKey]), item]));
      for (const raw of structuredClone(rows)) {
        let item = raw;
        if (typeof item === 'string') {
          let id;
          do { id = `search-added-${++generatedId}`; } while (next.has(id));
          item = { [idKey]: id, [textKey]: item };
        }
        if (!item || typeof item !== 'object' || !['string', 'number'].includes(typeof item[idKey]))
          throw new TypeError('Upsert objects require a stable string or number ID');
        next.set(String(item[idKey]), item);
      }
      return replace([...next.values()], { scopeKey: base.scopeKey, transition: 'retain' });
    } catch (error) { return Promise.reject(error); }
  }
  function remove(ids) {
    try {
      if (!Array.isArray(ids) && !(ids instanceof Set)) throw new TypeError('remove requires an array or Set of IDs');
      const base = mutationBase(), removed = new Set([...ids].map(String));
      return replace(base.catalog.filter(item => !removed.has(String(item[idKey]))), { scopeKey: base.scopeKey, transition: 'retain' });
    } catch (error) { return Promise.reject(error); }
  }
  return {
    replace: (...args) => replace(...args).catch(error => { throw coded(error); }),
    refresh: (...args) => refresh(...args).catch(error => { throw coded(error); }),
    upsert: (...args) => upsert(...args).catch(error => { throw coded(error); }),
    remove: (...args) => remove(...args).catch(error => { throw coded(error); }),
    fuzzySearch: (query, opts) => searchMode('nearfind', query, opts).catch(error => { throw coded(error); }),
    logicalSearch: (query, opts) => searchMode('logical', query, opts).catch(error => { throw coded(error); }),
    combinedSearch: (query, opts) => searchMode('combined', query, opts).catch(error => { throw coded(error); }),
    nearfind: (query, options) => searchMode('nearfind', query, options),
    logical: (query, options) => searchMode('logical', query, options),
    combined: (query, options) => searchMode('combined', query, options),
    queryKey(query, searchOptions = {}) { return queryKeyForOptions(query, workerOptions, { ...searchOptions, revision: active?.revision ?? null, scopeKey: requestedScope }); },
    subscribe(listener) { if (typeof listener !== 'function') throw new TypeError('listener must be a function'); listeners.add(listener); listener(status()); return () => listeners.delete(listener); },
    dispose() {
      if (disposed) return;
      disposed = true;
      abandonPending('Search client disposed');
      retire(active, 'Search client disposed'); active = null; emit(); listeners.clear();
    },
    get revision() { return active?.revision ?? null; },
    get scopeKey() { return requestedScope; },
    get metadata() { return active?.metadata ?? null; },
    get timing() { return active?.timing ?? null; },
    get state() { return state(); },
    get ready() { return Boolean(active); },
    get status() { return status(); },
  };
}

export function createSearchClient(options = {}) {
  try { return constructClient(options); } catch (error) { throw coded(error); }
}
