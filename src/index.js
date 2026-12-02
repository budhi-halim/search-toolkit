import { applyInputPolicy, validateInputPolicy, checkAbort, coded } from './input-policy.js';
export { SearchError, defaultInputPolicy } from './input-policy.js';
export { createSearchClient } from './client.js';
import { createCore } from './core.js';
import { prepareDocuments, eligibilityRows } from './documents.js';
import { compileSearchQuery } from './query.js';
import { canonicalizeQuery, validateMemoryOptions } from './vendor/nearfind.js';

export { compileSearchQuery, parseQuery } from './query.js';
export { createSearchScheduler } from './scheduler.js';
export const VERSION = '1.0.0';
export const DEFAULT_THRESHOLD = 0.53;

/** Conservative semantic key: syntax case and structured identity stay meaningful. */
export function queryKeyForOptions(query, config = {}, searchOptions = {}) {
  const modes = { fuzzySearch: 'nearfind', logicalSearch: 'logical', combinedSearch: 'combined' };
  const mode = modes[searchOptions.mode] ?? searchOptions.mode ?? 'combined';
  if (config.inputPolicyModule) return JSON.stringify([mode, query, config.inputPolicyModule,
    searchOptions.threshold ?? config.threshold ?? DEFAULT_THRESHOLD, searchOptions.smart ?? true,
    searchOptions.revision ?? null, searchOptions.scopeKey ?? null, searchOptions.filterRevision ?? null,
    searchOptions.literal ?? false, searchOptions.phraseLimit ?? null,
    searchOptions.allowedIds === undefined ? null : [...searchOptions.allowedIds].map(String).sort()]);
  query = applyInputPolicy(query, 'query', config);
  const parsed = compileSearchQuery(query, { mode, literal: searchOptions.literal, phraseLimit: searchOptions.phraseLimit });
  const defs = (config.fields ?? []).map(field => typeof field === 'string' ? { key: field } : field);
  const mayHaveExact = config.match === 'exact' || config.typo === false || config.matchKey || config.policyKey || defs.some(field => field.typo === false || field.match === 'exact');
  const sensitive = Boolean(config.caseSensitive || (config.match === 'exact' && config.caseSensitive !== false) || config.matchKey || config.policyKey || defs.some(field => field.caseSensitive || (field.match === 'exact' && field.caseSensitive !== false)));
  const preserveIdentity = config.typeKey || ['code', 'identifier', 'email', 'url'].includes(config.kind) || defs.some(field => ['code', 'identifier', 'email', 'url'].includes(field.type));
  function normalized(value) {
    if (sensitive) return value.normalize('NFC');
    if (mode === 'logical' || mayHaveExact) return preserveIdentity ? value.normalize('NFC') : value.normalize('NFC').toLowerCase();
    return canonicalizeQuery(value, { kind: preserveIdentity ? 'identifier' : 'auto' });
  }
  const structure = parsed.status === 'valid' ? {
    nodes: parsed.plan.nodes, root: parsed.plan.root,
    leaves: parsed.plan.leaves.map(leaf => leaf.text !== undefined ? { text: normalized(leaf.text) } : leaf),
  } : { status: parsed.status, raw: query };
  const allowed = searchOptions.allowedIds === undefined ? null : [...searchOptions.allowedIds].map(String).sort();
  return JSON.stringify([mode, structure, searchOptions.threshold ?? config.threshold ?? DEFAULT_THRESHOLD,
    searchOptions.smart ?? true, searchOptions.revision ?? null, searchOptions.scopeKey ?? null,
    searchOptions.filterRevision ?? null, searchOptions.literal ?? false, allowed]);
}

/**
 * Asynchronous preparation; synchronous searching inside the current thread.
 * In browsers, prefer createSearchClient() so preparation/search run in a Worker.
 * All three methods have the same arguments and result envelope.
 */
async function constructSearch(catalog, options = {}) {
  validateInputPolicy(options.inputPolicy);
  checkAbort(options.signal);
  const started = performance.now();
  validateMemoryOptions(options);
  if (options.engine !== undefined && options.engine !== 'wasm') throw new RangeError('This build uses the Rust/WASM engine.');
  if (options.memory !== undefined && !['fast', 'compact'].includes(options.memory)) throw new RangeError('memory must be fast or compact; automatic selection was removed');
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new RangeError('threshold must be between 0 and 1');
  const snapshot = options.copyCatalog === false ? catalog : structuredClone(catalog);
  const documents = prepareDocuments(snapshot, options);
  const documentPrepareMs = performance.now() - started;
  const core = await createCore(documents, { ...options, memory: options.memory ?? 'fast', threshold });
  try { checkAbort(options.signal); } catch (error) { core.dispose(); throw error; }
  const preparationMs = performance.now() - started;
  let disposed = false;
  function run(mode, query, searchOptions = {}) {
    if (disposed) throw new Error('Search index has been disposed');
    const began = performance.now();
    if (!searchOptions || typeof searchOptions !== 'object' || Array.isArray(searchOptions)) throw new TypeError('Search options must be an object');
    if ('eligible' in searchOptions || 'eligibleRows' in searchOptions) throw new TypeError('Use allowedIds or filter with the public API');
    const cutoff = searchOptions.threshold ?? threshold;
    if (!Number.isFinite(cutoff) || cutoff < 0 || cutoff > 1) throw new RangeError('threshold must be between 0 and 1');
    checkAbort(searchOptions.signal);
    const originalQuery = query;
    query = applyInputPolicy(query, 'query', options);
    const compiled = compileSearchQuery(query, { ...searchOptions, mode });
    const compiledAt = performance.now();
    const base = { status: compiled.status, mode, query, originalQuery, inputChanged: query !== originalQuery, diagnostics: compiled.diagnostics, explanation: compiled.explanation, stats: compiled.stats,
      revision: options.revision ?? 1, scopeKey: options.scopeKey ?? 'default' };
    if (compiled.status !== 'valid') return { ...base, matches: [], timings: { compileMs: compiledAt - began, filterMs: 0, queryPrepareMs: 0, nativeMs: 0, copyMs: 0, endToEndMs: performance.now() - began } };
    const eligibleRows = eligibilityRows(documents, searchOptions);
    // A filter callback may dispose this instance. Never enter native code then.
    if (disposed) throw new Error('Search index was disposed by a filter callback');
    const filteredAt = performance.now();
    let result;
    try { result = core.run(compiled.plan, { ...searchOptions, threshold: cutoff, eligibleRows }); }
    catch (error) {
      if (!String(error.message).startsWith('too_complex:')) throw error;
      return { ...base, status: 'invalid', matches: [], diagnostics: [{ code: 'too_complex', message: error.message.replace(/^too_complex:\s*/, ''), start: 0, end: query.length }],
        timings: { compileMs: compiledAt - began, filterMs: filteredAt - compiledAt, endToEndMs: performance.now() - began } };
    }
    const matches = result.matches.map(match => {
      const row = documents.rows[match.index];
      if (!row) throw new Error('Native search returned an unknown row');
      return { ...match, id: row.id, ...(searchOptions.includeItem ?? options.includeItem ?? true ? { item: row.item } : {}) };
    });
    return { ...base, matches, timings: { ...result.timings, compileMs: compiledAt - began, filterMs: filteredAt - compiledAt, endToEndMs: performance.now() - began } };
  }
  const safeRun = (mode, query, opts) => { try { return run(mode, query, opts); } catch (error) { throw coded(error); } };
  return {
    fuzzySearch: (query, opts) => safeRun('nearfind', query, opts),
    logicalSearch: (query, opts) => safeRun('logical', query, opts),
    combinedSearch: (query, opts) => safeRun('combined', query, opts),
    nearfind: (query, opts) => safeRun('nearfind', query, opts),
    logical: (query, opts) => safeRun('logical', query, opts),
    combined: (query, opts) => safeRun('combined', query, opts),
    queryKey: (query, opts) => queryKeyForOptions(query, options, opts),
    dispose() { if (!disposed) { disposed = true; core.dispose(); } },
    get metadata() { return { ...core.metadata, version: VERSION, engine: core.metadata.engine, memoryMode: options.memory ?? 'fast', documents: documents.rows.length, searchableValues: documents.values.length, layout: documents.layout, noResultCap: true, preparationMs, documentPrepareMs }; },
    get memoryBytes() { return core.memoryBytes; },
  };
}

/** Prepare once; callers own the index lifetime. */
export async function createSearch(catalog, options = {}) {
  try { return await constructSearch(catalog, options); } catch (error) { throw coded(error); }
}
export const fuzzySearch = (index, query, options) => index.fuzzySearch(query, options);
export const logicalSearch = (index, query, options) => index.logicalSearch(query, options);
export const combinedSearch = (index, query, options) => index.combinedSearch(query, options);
