/**
 * One resident Rust/WASM module for all three modes. JavaScript prepares Unicode
 * normalization, typed Nearfind cost/route tables and a compact query packet.
 * Rust owns leaf evaluation, field aggregation, Boolean membership, ranking and
 * the final sort. No JS callback occurs inside candidate evaluation.
 */
import { prepareCatalog, prepareQuery, canonicalizeQuery, DEFAULT_THRESHOLD, VERSION as NEARFIND_VERSION } from './vendor/nearfind.js';

const clock = () => performance.now();
const CATALOG_MAGIC = 0x55464332, QUERY_MAGIC = 0x55465131;
const normal = text => String(text).normalize('NFC').toLowerCase();
const rawNormal = text => String(text).normalize('NFC');
const EMPTY_COSTS = new Float64Array();
const QUERY_ARRAYS = ['chars', 'edits', 'pairs', 'substitutions', 'routes', 'components', 'componentScales', 'componentWhole', 'reorders', 'identityFloors'];

// Cache only catalog-dependent preparation. A hit still evaluates every leaf,
// current eligibility mask, cutoff, Boolean node and result ordering in Rust.
function reusableQuery(prepared, text, smart) {
  const original = prepareQuery(prepared, text, smart);
  const query = { scale: original.scale, gateComponent: original.gateComponent, lexical: original.lexical };
  for (const key of QUERY_ARRAYS) query[key] = original[key];
  // These uniform vectors are represented by a null pointer in the native ABI.
  // Dropping them also prevents a short clause from retaining two catalog-sized
  // arrays when neither carries any information.
  if (!query.routes.some(value => value !== Infinity)) query.routes = EMPTY_COSTS;
  if (!query.identityFloors.some(value => value !== 0)) query.identityFloors = EMPTY_COSTS;
  return query;
}

class Writer {
  constructor() { this.bytes = new Uint8Array(4096); this.view = new DataView(this.bytes.buffer); this.at = 0; }
  reserve(n) { if (this.at + n <= this.bytes.length) return; const next = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n)); next.set(this.bytes); this.bytes = next; this.view = new DataView(next.buffer); }
  u32(value) { this.reserve(4); this.view.setUint32(this.at, value, true); this.at += 4; }
  f64(value) { this.reserve(8); this.view.setFloat64(this.at, value, true); this.at += 8; }
  data(array) { this.reserve(array.byteLength); this.bytes.set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength), this.at); this.at += array.byteLength; }
  units(value) { this.u32(value.length); this.reserve(value.length * 2); for (let i = 0; i < value.length; i++) { this.view.setUint16(this.at, value.charCodeAt(i), true); this.at += 2; } }
  finish() { return this.bytes.subarray(0, this.at); }
}

function packCatalog(documents, fuzzyValues) {
  const out = new Writer();
  for (const value of [CATALOG_MAGIC, documents.rows.length, documents.values.length, fuzzyValues.length]) out.u32(value);
  for (const value of fuzzyValues) out.u32(value.row);
  for (const value of documents.values) {
    out.u32(value.row); out.u32(Number(value.typo) | (value.extent === 'whole' ? 2 : 0) | (value.caseSensitive ? 4 : 0));
    // A field's case policy is fixed for this snapshot. Keep only the text
    // representation that exact matching will actually read.
    out.units(value.caseSensitive ? rawNormal(value.text) : normal(value.text));
  }
  return out.finish();
}

function positiveVariants(node, limit) {
  if (node.type === 'literal') return [node.value];
  if (!['or', 'concat'].includes(node.type)) throw new TypeError('Exact patterns may contain only literal, or, and concat nodes.');
  const a = positiveVariants(node.left, limit), b = positiveVariants(node.right, limit);
  if (!a || !b) return null;
  if (node.type === 'or') return a.length + b.length <= limit ? [...a, ...b] : null;
  return a.length * b.length <= limit ? a.flatMap(x => b.map(y => x + (node.separator ?? '') + y)) : null;
}
function normalizationAcrossBoundaries(node, concat = false) {
  if (node.type === 'literal') return concat && (/^[\p{M}\u1160-\u11ff\ud7b0-\ud7ff]/u.test(node.value) || node.value.includes('Σ'));
  return node.type === 'concat'
    ? normalizationAcrossBoundaries(node.left, true) || normalizationAcrossBoundaries(node.right, true) || /^[\p{M}\u1160-\u11ff\ud7b0-\ud7ff]/u.test(node.separator ?? '')
    : normalizationAcrossBoundaries(node.left, concat) || normalizationAcrossBoundaries(node.right, concat);
}
function compileNfa(rawPattern, normalize) {
  let pattern = rawPattern;
  if (normalizationAcrossBoundaries(pattern)) {
    const variants = positiveVariants(pattern, 4096);
    if (!variants) throw new RangeError('too_complex: Whole-phrase Unicode normalization requires at most 4096 alternatives.');
    const values = [...new Set(variants.map(normalize))];
    const balanced = (lo, hi) => hi - lo === 1 ? { type: 'literal', value: values[lo] } : { type: 'or', left: balanced(lo, lo + Math.floor((hi - lo) / 2)), right: balanced(lo + Math.floor((hi - lo) / 2), hi) };
    pattern = balanced(0, values.length);
  }
  const states = [];
  function state(char = null, outs = []) {
    if (states.length >= 32768) throw new RangeError('too_complex: An exact phrase may use at most 32768 NFA states.');
    states.push({ char, outs }); return states.length - 1;
  }
  function build(node) {
    if (node.type === 'literal') {
      const value = normalize(node.value), end = state(); let start = end;
      for (let at = value.length - 1; at >= 0; at--) start = state(value.charCodeAt(at), [start]);
      return { start, end, minLength: value.length };
    }
    if (!['or', 'concat'].includes(node.type)) throw new TypeError('An exact phrase pattern contains a non-positive node.');
    const a = build(node.left), b = build(node.right);
    if (node.type === 'or') { const end = state(); states[a.end].outs.push(end); states[b.end].outs.push(end); return { start: state(null, [a.start, b.start]), end, minLength: Math.min(a.minLength, b.minLength) }; }
    const middle = build({ type: 'literal', value: node.separator ?? '' });
    states[a.end].outs.push(middle.start); states[middle.end].outs.push(b.start);
    return { start: a.start, end: b.end, minLength: a.minLength + middle.minLength + b.minLength };
  }
  const range = build(pattern), cache = new Map();
  function closure(start) {
    if (cache.has(start)) return cache.get(start);
    const seen = new Set(), active = [], stack = [start];
    while (stack.length) { const at = stack.pop(); if (seen.has(at)) continue; seen.add(at); const node = states[at]; if (at === range.end || node.char !== null) active.push(at); else for (const next of node.outs) stack.push(next); }
    cache.set(start, active); return active;
  }
  function anchors(node) {
    if (node.type === 'literal') return new Set(node.value ? [normalize(node.value)] : []);
    const a = anchors(node.left), b = anchors(node.right);
    if (node.type === 'or') return new Set([...a].filter(value => b.has(value)));
    if (node.separator) a.add(normalize(node.separator)); for (const item of b) a.add(item); return a;
  }
  return { chars: states.map(s => s.char ?? -1), starts: closure(range.start), next: states.map(s => s.char === null ? [] : closure(s.outs[0])), accept: range.end, minLength: range.minLength,
    anchors: [...anchors(pattern)].filter(Boolean).sort((a, b) => b.length - a.length).slice(0, 2) };
}
function writeNfa(out, nfa) {
  for (const value of [nfa.chars.length, nfa.accept, nfa.minLength, nfa.starts.length, nfa.anchors.length]) out.u32(value);
  for (const value of nfa.chars) out.u32(value); for (const value of nfa.starts) out.u32(value);
  let offset = 0; out.u32(0); for (const next of nfa.next) { offset += next.length; out.u32(offset); }
  for (const next of nfa.next) for (const value of next) out.u32(value);
  for (const value of nfa.anchors) out.units(value);
}

function validateDocuments(documents) {
  if (!documents || !Array.isArray(documents.rows) || !Array.isArray(documents.values)) throw new TypeError('A prepared documents object is required.');
  for (const value of documents.values) {
    if (!Number.isSafeInteger(value.row) || value.row < 0 || value.row >= documents.rows.length || typeof value.text !== 'string') throw new TypeError('Each searchable value needs a valid row index and text.');
    if (!['contains', 'whole'].includes(value.extent)) throw new TypeError('Searchable values require an explicit matching extent.');
    if (value.typo && (value.extent === 'whole' || value.caseSensitive)) throw new RangeError('Fuzzy values use contains with case-insensitive alignment. Use typo:false for strict identity fields.');
  }
}
function validatePlan(plan) {
  if (!plan || !['nearfind', 'logical', 'combined'].includes(plan.mode) || !Array.isArray(plan.nodes) || !Array.isArray(plan.leaves) || !Number.isInteger(plan.root) || plan.root < 0 || plan.root >= plan.nodes.length) throw new TypeError('A valid compiled search plan is required.');
  for (let at = 0; at < plan.nodes.length; at++) {
    const node = plan.nodes[at];
    if (['all', 'none'].includes(node.op)) continue;
    if (node.op === 'leaf' && Number.isInteger(node.leaf) && node.leaf >= 0 && node.leaf < plan.leaves.length) continue;
    if (['and', 'or'].includes(node.op) && [node.left, node.right].every(i => Number.isInteger(i) && i >= 0 && i < at)) continue;
    throw new TypeError('Compiled query nodes must be a valid postorder DAG.');
  }
  for (const leaf of plan.leaves) if (typeof leaf.text !== 'string' && !(leaf.pattern && plan.mode === 'logical')) throw new TypeError('Only logical search accepts an exact pattern leaf.');
}

/** Internal execution interface; the public index supplies IDs, scope, diagnostics. */
export async function createCore(documents, options = {}) {
  const preparationStarted = clock(); validateDocuments(documents);
  const maxPreparedQueryCacheBytes = options.maxPreparedQueryCacheBytes ?? 4 * 1024 * 1024;
  if (!Number.isSafeInteger(maxPreparedQueryCacheBytes) || maxPreparedQueryCacheBytes < 0) throw new RangeError('maxPreparedQueryCacheBytes must be a nonnegative safe integer; use 0 to disable prepared-clause caching.');
  const fuzzyValues = documents.values.filter(value => value.typo);
  const fuzzyItems = fuzzyValues.map((value, i) => ({ id: i, text: value.text, ...(value.type && value.type !== 'auto' ? { kind: value.type } : {}) }));
  const prepared = prepareCatalog(fuzzyItems, options);
  const fuzzyPreparationMs = clock() - preparationStarted;
  let bytes = options.wasmBytes, sourceMs = 0;
  if (bytes === undefined) {
    const began = clock(), url = options.wasmUrl ?? new URL('../prebuilt/search.wasm', import.meta.url), href = url instanceof URL ? url : new URL(url, import.meta.url);
    if (href.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) { const module = 'node:fs/promises'; bytes = await (await import(module)).readFile(href); }
    else { const response = await fetch(href); if (!response.ok) throw new Error(`Could not load the Rust/WASM search module (HTTP ${response.status}).`); bytes = await response.arrayBuffer(); }
    sourceMs = clock() - began;
  }
  const moduleStarted = clock(), compiled = bytes instanceof WebAssembly.Module ? bytes : await WebAssembly.compile(bytes), moduleCompileMs = clock() - moduleStarted;
  const instantiateStarted = clock(), instance = await WebAssembly.instantiate(compiled, {}), wasm = instance.exports, instantiateMs = clock() - instantiateStarted;
  if (wasm.unified_abi_version?.() !== 2 || wasm.engine_abi_version?.() !== 6) throw new Error('The Rust/WASM module and JavaScript bridge versions do not match.');
  const buffers = new Map(); let disposed = false, handle = 0, near = 0;
  let retainedComponentWorkspace = 0, retainedColumnWorkspace = 0, retainedLexicalWorkspace = 0;
  const preparedQueries = new Map();
  let preparedQueryCacheBytes = 0, preparedQueryCacheTypedArrayBytes = 0, preparedQueryHistoryBytes = 0, preparedQueryHistoryEntries = 0;
  let preparedQueryCacheHits = 0, preparedQueryCacheMisses = 0, preparedQueryCacheEvictions = 0;
  function removePreparedQuery(key, entry, eviction = true) {
    preparedQueries.delete(key); preparedQueryCacheBytes -= entry.bytes; preparedQueryCacheTypedArrayBytes -= entry.typedBytes;
    if (!entry.query) { preparedQueryHistoryBytes -= entry.bytes; preparedQueryHistoryEntries--; }
    if (eviction) preparedQueryCacheEvictions++;
  }
  function trimPreparedQueries(limit) {
    // Optional retained preparation must never make a previously affordable
    // query fail its workspace budget. Evict it before reserving active work.
    while (preparedQueryCacheBytes > Math.max(0, limit)) {
      const [key, entry] = preparedQueries.entries().next().value;
      removePreparedQuery(key, entry);
    }
  }
  function preparedQuery(text, smart) {
    const key = `${smart ? 1 : 0}\0${text}`, cached = preparedQueries.get(key);
    if (cached) {
      preparedQueries.delete(key); preparedQueries.set(key, cached);
      if (cached.query) { preparedQueryCacheHits++; return { key, ...cached }; }
    }
    preparedQueryCacheMisses++;
    const query = reusableQuery(prepared, text, smart), typedBytes = QUERY_ARRAYS.reduce((sum, field) => sum + query[field].byteLength, 0);
    // Keys are UTF-16 strings. The fixed allowance bounds entry bookkeeping;
    // engine-specific object/Map allocator overhead is not a measured heap.
    return { key, query, typedBytes, bytes: typedBytes + key.length * 2 + 128, seenBefore: Boolean(cached) };
  }
  function retainPreparedQuery(entry, available) {
    const limit = Math.min(maxPreparedQueryCacheBytes, Math.max(0, available));
    const existing = preparedQueries.get(entry.key);
    if (existing?.query) { trimPreparedQueries(limit); return; }
    // Most new typing prefixes are never reused. Remember only a bounded key
    // on first sight; retain the cost tables after a clause actually recurs.
    // A shared NOT clause can then hit while its positive sibling keeps changing.
    const retained = entry.seenBefore && entry.bytes <= limit ? entry
      : { key: entry.key, query: null, typedBytes: 0, bytes: entry.key.length * 2 + 128 };
    if (retained.bytes > limit) { trimPreparedQueries(limit); return; }
    if (existing) removePreparedQuery(entry.key, existing, false);
    trimPreparedQueries(limit - retained.bytes);
    preparedQueries.set(entry.key, retained); preparedQueryCacheBytes += retained.bytes; preparedQueryCacheTypedArrayBytes += retained.typedBytes;
    if (!retained.query) { preparedQueryHistoryBytes += retained.bytes; preparedQueryHistoryEntries++; }
    if (preparedQueryHistoryEntries > 256 || preparedQueryHistoryBytes > 64 * 1024) {
      for (const [key, value] of preparedQueries) {
        if (!value.query) removePreparedQuery(key, value);
        if (preparedQueryHistoryEntries <= 256 && preparedQueryHistoryBytes <= 64 * 1024) break;
      }
    }
  }
  function copy(name, array) {
    let buffer = buffers.get(name);
    if (!buffer || buffer.capacity < array.byteLength) {
      if (buffer) wasm.release(buffer.pointer, buffer.capacity);
      const capacity = Math.max(64, array.byteLength, (buffer?.capacity ?? 0) * 2), pointer = wasm.allocate(capacity) >>> 0;
      if (!pointer) throw new Error('WASM input allocation failed.');
      buffer = { pointer, capacity }; buffers.set(name, buffer);
    }
    if (array.byteLength) new Uint8Array(wasm.memory.buffer, buffer.pointer, array.byteLength).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    return buffer.pointer;
  }
  const uploadStarted = clock();
  try {
    const trie = prepared.trie, packedNodes = new Uint8Array((trie?.symbols.length ?? 0) * 40), view = new DataView(packedNodes.buffer);
    if (trie) for (let i = 0; i < trie.symbols.length; i++) {
      const at = i * 40;
      view.setUint32(at, trie.symbols[i], true); view.setUint32(at + 4, trie.parents[i], true); view.setUint32(at + 8, trie.depths[i], true);
      view.setInt32(at + 12, trie.children[i], true); view.setInt32(at + 16, trie.siblings[i], true); view.setInt32(at + 20, trie.terminals[i], true);
      view.setFloat64(at + 24, trie.edits[i], true); view.setUint32(at + 32, trie.boundaries[i], true); view.setUint32(at + 36, trie.futureBoundaries[i], true);
    }
    const parts = prepared.components;
    near = wasm.create_engine(prepared.flat.length, fuzzyValues.length, prepared.characters.length, trie?.symbols.length ?? 0, prepared.maxLength, parts.flat.length, parts.offsets.length, parts.count, parts.items.length) >>> 0;
    if (!near) throw new Error('WASM catalog allocation failed.');
    const inputs = [prepared.flat, prepared.offsets, prepared.characters, prepared.edits, prepared.boundaries, prepared.identifiers, packedNodes, trie?.itemNext ?? new Int32Array(),
      parts.flat, parts.offsets, parts.itemOffsets, parts.items, parts.itemJoined, parts.maxLengths, parts.edits, parts.pairs, parts.lexical];
    for (let field = 0; field < inputs.length; field++) {
      // Fast traversal already stores these symbols, costs and boundaries in
      // the trie. ABI 6 never allocates their redundant scan representation.
      if (trie && [0, 1, 3, 4].includes(field)) continue;
      const array = inputs[field];
      if (array.byteLength) new Uint8Array(wasm.memory.buffer, wasm.engine_buffer(near, field), array.byteLength).set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
    }
    wasm.finish_engine(near);
    const catalogBytes = packCatalog(documents, fuzzyValues), pointer = copy('catalog', catalogBytes);
    handle = wasm.unified_create(near, pointer, catalogBytes.length) >>> 0;
    if (!handle) throw new Error('The native core rejected catalog field data.');
    const staging = buffers.get('catalog'); wasm.release(staging.pointer, staging.capacity); buffers.delete('catalog');
  } catch (error) {
    for (const buffer of buffers.values()) wasm.release(buffer.pointer, buffer.capacity);
    if (handle) wasm.unified_destroy(handle); else if (near) wasm.destroy_engine(near); throw error;
  }
  const catalogUploadMs = clock() - uploadStarted;
  const cachedComponentCount = wasm.nearfind_cache_tokens(near);
  let releasedBytes = prepared.encoded.reduce((sum, array) => sum + array.byteLength, 0); prepared.encoded = null;
  function drop(owner, key) { const value = owner[key]; if (ArrayBuffer.isView(value)) { releasedBytes += value.byteLength; owner[key] = null; } }
  for (const key of ['flat', 'offsets', 'edits', 'boundaries', 'identifiers', 'characters', 'separators']) drop(prepared, key);
  if (prepared.trie) for (const key of Object.keys(prepared.trie)) drop(prepared.trie, key); prepared.trie = null;
  for (const key of Object.keys(prepared.components)) if (key !== 'frequencies') drop(prepared.components, key);
  const retainedJsTypedArrayBytes = prepared.memoryInfo.typedArrayBytes - releasedBytes;
  const declaredFuzzyTypes = fuzzyValues.map(value => value.type);
  const queryKind = options.typeKey || declaredFuzzyTypes.some(type => ['identifier', 'code', 'email'].includes(type)) ? 'identifier'
    : options.kind ?? (declaredFuzzyTypes.length && declaredFuzzyTypes.every(type => type === 'url') ? 'url' : 'auto');
  const preparationTimings = { fuzzyPreparationMs, sourceMs, moduleCompileMs, instantiateMs, catalogUploadMs, totalMs: clock() - preparationStarted };
  function memorySnapshot() {
    if (disposed) return { disposed: true };
    return { wasmCommittedBytes: wasm.memory.buffer.byteLength, retainedJsTypedArrayBytes: retainedJsTypedArrayBytes + preparedQueryCacheTypedArrayBytes,
      preparedQueryCacheBytes, preparedQueryCacheTypedArrayBytes, preparedQueryHistoryBytes,
      nearfindNativeBytes: wasm.nearfind_live_bytes(near), unifiedDataBytes: wasm.unified_data_bytes(handle), queryWorkspaceBytes: wasm.unified_workspace_bytes(handle),
      bridgeBufferBytes: [...buffers.values()].reduce((n, b) => n + b.capacity, 0),
      note: 'WASM committed bytes are a high-water allocation, not live heap. Retained JS typed-array bytes include prepared-clause arrays. Prepared-clause cache bytes additionally account for UTF-16 keys and 128 bytes per entry; this is a budget counter, not a JavaScript heap measurement. Native and typed-array counters exclude other JavaScript strings, Maps, original records, object overhead and temporary JavaScript query preparation.' };
  }
  return {
    get metadata() { return { name: 'Unified Rust/WASM', nearfindVersion: NEARFIND_VERSION, strategy: options.memory === 'compact' ? 'prepared scan' : 'shared-prefix trie', preparationTimings, memory: memorySnapshot(), fuzzyValues: fuzzyValues.length,
      preparedQueryCache: { limitBytes: maxPreparedQueryCacheBytes, entries: preparedQueries.size - preparedQueryHistoryEntries, historyEntries: preparedQueryHistoryEntries, admission: 'second-use', hits: preparedQueryCacheHits, misses: preparedQueryCacheMisses, evictions: preparedQueryCacheEvictions, resultCache: false },
      executionBoundary: 'Shared JS syntax/Unicode/cost preparation; one native whole-query execution; one final result copy', noResultCap: true }; },
    get memoryBytes() { return wasm.memory.buffer.byteLength; },
    run(plan, searchOptions = {}) {
      if (disposed) throw new Error('Search core has been disposed.');
      validatePlan(plan); const started = clock(), threshold = searchOptions.threshold ?? options.threshold ?? DEFAULT_THRESHOLD;
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new RangeError('threshold must be between 0 and 1.');
      const eligible = searchOptions.eligibleRows;
      if (eligible !== undefined && eligible !== null && (!(eligible instanceof Uint8Array) || eligible.length !== documents.rows.length)) throw new TypeError('eligibleRows must have one byte per row.');
      const estimate = plan.leaves.length * (documents.rows.length * 8 + (plan.mode === 'logical' ? 0 : fuzzyValues.length * 16));
      const budget = options.maxQueryWorkspaceBytes ?? 256 * 1024 * 1024;
      if (estimate > budget) throw new RangeError(`too_complex: Query row/leaf workspace requires at least ${Math.ceil(estimate / 1048576)} MiB; configured budget is ${Math.floor(budget / 1048576)} MiB. Simplify the query or increase maxQueryWorkspaceBytes.`);
      trimPreparedQueries(budget - estimate - retainedComponentWorkspace - retainedColumnWorkspace - retainedLexicalWorkspace);
      const out = new Writer(); out.u32(QUERY_MAGIC); out.u32(plan.mode === 'logical' ? 1 : plan.mode === 'combined' ? 2 : 0); out.f64(threshold);
      out.u32(options.prune === false ? 0 : 1); out.u32(searchOptions.smart === false ? 0 : 1); out.u32(plan.leaves.length); out.u32(plan.nodes.length); out.u32(plan.root); out.u32(eligible ? 1 : 0); if (eligible) out.data(eligible);
      for (const node of plan.nodes) {
        out.u32(node.op === 'all' ? 0 : node.op === 'none' ? 1 : node.op === 'leaf' ? node.negated ? 3 : 2 : node.op === 'and' ? 4 : 5);
        out.u32(node.op === 'leaf' ? node.leaf : node.left ?? 0); out.u32(node.right ?? 0);
      }
      const activeBuffers = new Set(['query']);
      let maximumComponentWorkspace = retainedComponentWorkspace, maximumColumnWorkspace = retainedColumnWorkspace, lexicalWorkspace = retainedLexicalWorkspace, substitutionWorkspace = 0;
      for (let index = 0; index < plan.leaves.length; index++) {
        const leaf = plan.leaves[index];
        if (leaf.pattern) {
          const variants = positiveVariants(leaf.pattern, 64);
          if (variants) { out.u32(2); out.u32(variants.length); for (const value of variants) { out.units(rawNormal(value)); out.units(normal(value)); } }
          else { out.u32(1); writeNfa(out, compileNfa(leaf.pattern, rawNormal)); writeNfa(out, compileNfa(leaf.pattern, normal)); }
          out.u32(0); continue;
        }
        out.u32(0); out.units(rawNormal(leaf.text)); out.units(normal(leaf.text));
        const fuzzy = plan.mode !== 'logical' && fuzzyValues.length > 0 && threshold < 1; out.u32(fuzzy ? 1 : 0);
        if (!fuzzy) continue;
        const queryText = canonicalizeQuery(leaf.text, { kind: queryKind });
        substitutionWorkspace += queryText.normalize('NFC').toLowerCase().length * prepared.alphabet.length * 16;
        if (estimate + substitutionWorkspace > budget) throw new RangeError('too_complex: Query substitution tables exceed the configured workspace budget.');
        trimPreparedQueries(budget - estimate - substitutionWorkspace - maximumComponentWorkspace - maximumColumnWorkspace - lexicalWorkspace);
        const entry = preparedQuery(queryText, searchOptions.smart !== false), query = entry.query;
        // The caches are shared between leaves, so budget their largest live
        // shape rather than multiplying it by the number of clauses. Allow
        // for Vec capacity growth before entering the native allocator.
        maximumComponentWorkspace = Math.max(maximumComponentWorkspace, query.componentScales.length * 2 * cachedComponentCount * 8 * 2);
        maximumColumnWorkspace = Math.max(maximumColumnWorkspace, (prepared.memory === 'fast' ? Math.max(3, prepared.maxLength + 1) * Math.max(16, 2 * (query.chars.length + 1)) : 3 * Math.max(16, 2 * (prepared.maxLength + 1))) * 8);
        if (query.lexical) lexicalWorkspace = Math.max(lexicalWorkspace, 2 * cachedComponentCount * 8 * 2 + fuzzyValues.length * 8);
        const completeEstimate = estimate + substitutionWorkspace + maximumComponentWorkspace + maximumColumnWorkspace + lexicalWorkspace;
        if (completeEstimate > budget) throw new RangeError(`too_complex: Estimated query buffers and native caches require ${Math.ceil(completeEstimate / 1048576)} MiB; configured workspace budget is ${Math.floor(budget / 1048576)} MiB.`);
        retainPreparedQuery(entry, budget - completeEstimate);
        const upload = (name, array) => { const key = `${index}:${name}`; activeBuffers.add(key); return copy(key, array); };
        for (const key of ['chars', 'edits', 'pairs', 'substitutions']) out.u32(upload(key, query[key]));
        // Null denotes an exact uniform default, not a truncated route list.
        // Most typo queries have no exact/alias route and no identity penalty.
        out.u32(query.routes.length ? upload('routes', query.routes) : 0);
        out.u32(query.chars.length); out.f64(query.scale);
        for (const key of ['components', 'componentScales', 'componentWhole']) out.u32(upload(key, query[key]));
        out.u32(query.componentScales.length); out.u32(upload('reorders', query.reorders)); out.u32(query.reorders.length);
        out.u32(query.identityFloors.length ? upload('identityFloors', query.identityFloors) : 0); out.u32(query.gateComponent);
        for (const value of [prepared.model.competition, prepared.model.globalWeight, prepared.model.globalAllowance, prepared.model.componentEvidence]) out.f64(value);
        out.u32(query.lexical);
      }
      for (const [name, buffer] of buffers) if (!activeBuffers.has(name)) { wasm.release(buffer.pointer, buffer.capacity); buffers.delete(name); }
      const packed = out.finish(), pointer = copy('query', packed), preparedAt = clock();
      const count = wasm.unified_search(handle, pointer, packed.length); const nativeAt = clock();
      if (count < 0) throw new Error(count === -2 ? 'too_complex: The native row-score table is limited to 256 MiB; simplify the expression or reduce the authorized catalog scope.' : 'The native core rejected the compiled query packet.');
      retainedComponentWorkspace = maximumComponentWorkspace; retainedColumnWorkspace = maximumColumnWorkspace; retainedLexicalWorkspace = lexicalWorkspace;
      const address = wasm.unified_results_ptr(handle) >>> 0, view = new DataView(wasm.memory.buffer), matches = new Array(count);
      for (let i = 0; i < count; i++) { const at = address + i * 16, score = view.getFloat64(at, true); matches[i] = { index: view.getUint32(at + 8, true), score: Number.isNaN(score) ? null : score }; }
      const finished = clock();
      return { matches, timings: { queryPrepareMs: preparedAt - started, nativeMs: nativeAt - preparedAt, copyMs: finished - nativeAt, totalMs: finished - started } };
    },
    dispose() { if (disposed) return; disposed = true; for (const buffer of buffers.values()) wasm.release(buffer.pointer, buffer.capacity); buffers.clear(); preparedQueries.clear(); preparedQueryCacheBytes = 0; preparedQueryCacheTypedArrayBytes = 0; preparedQueryHistoryBytes = 0; preparedQueryHistoryEntries = 0; wasm.unified_destroy(handle); },
  };
}
