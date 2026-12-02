import { createSearch } from './src/index.js';
import { buildCatalog, benchmarkQueries } from './site/catalog.js';
import Fuse from './vendor/fuse-7.5.0.js';
import MiniSearch from './vendor/minisearch-7.2.0.js';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function stats(values) {
  if (!values.length) return { meanMs: null, stdMs: null, p95Ms: null, samples: 0 };
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.length > 1 ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1) : 0;
  const sorted = [...values].sort((a, b) => a - b);
  return { meanMs: mean, stdMs: Math.sqrt(variance), p95Ms: sorted[Math.ceil(.95 * sorted.length) - 1], samples: values.length };
}
self.onmessage = async event => {
  const message = event.data;
  if (message.type !== 'benchmark') return;
  let engine;
  try {
    const config = message.config, catalog = buildCatalog(config), start = performance.now();
    engine = await createSearch(catalog.items, { ...catalog.options, memory: config.memory ?? 'fast', engine: 'wasm' });
    const preparationMs = performance.now() - start;
    const memoryAfterPreparation = { ...(engine.metadata.memory ?? {}), wasmCommittedBytes: engine.memoryBytes };
    const queries = [...benchmarkQueries({ ...config, items: catalog.items })];
    if (queries.length < 60) throw new Error('The benchmark requires at least 60 distinct query examples.');
    const modes = ['nearfind', 'logical', 'combined'], rounds = Math.max(3, message.rounds ?? 3);
    const searchOptions = { threshold: message.threshold ?? .53, includeItem: false };
    self.postMessage({ type: 'progress', progress: 2, message: 'Warming each mode on the prepared catalog…' });
    for (let i = 0; i < 12; i++) { for (const mode of modes) engine[mode](queries[i * 5 % queries.length], searchOptions); if (i % 3 === 0) await tick(); }
    const samples = [], total = rounds * queries.length * modes.length;
    for (let round = 0; round < rounds; round++) {
      for (let q = 0; q < queries.length; q++) {
        const queryIndex = (q * 17 + round * 13) % queries.length;
        for (let m = 0; m < modes.length; m++) {
          const mode = modes[(m + q + round) % modes.length];
          const began = performance.now(), result = engine[mode](queries[queryIndex], searchOptions), endToEndMs = performance.now() - began;
          if (result.status !== 'valid') throw new Error(`Benchmark query is ${result.status}: ${queries[queryIndex]}`);
          samples.push({ mode, round, queryIndex, query: queries[queryIndex], endToEndMs, nativeMs: result.timings?.nativeMs ?? null, queryPrepareMs: result.timings?.queryPrepareMs ?? null, compileMs: result.timings?.compileMs ?? null, copyMs: result.timings?.copyMs ?? null, matches: result.matches.length });
        }
        if (q % 3 === 0 || q === queries.length - 1) { self.postMessage({ type: 'progress', progress: 5 + samples.length / total * 73, message: `Measured ${samples.length.toLocaleString()} of ${total.toLocaleString()} mode searches · round ${round + 1}/${rounds}` }); await tick(); }
      }
    }
    const memory = { ...(engine.metadata.memory ?? {}), wasmCommittedBytes: engine.memoryBytes };
    const results = modes.map(mode => { const values = samples.filter(item => item.mode === mode); return { mode, ...stats(values.map(item => item.endToEndMs)), plain: stats(values.filter(item => item.queryIndex < 30).map(item => item.endToEndMs)), advanced: stats(values.filter(item => item.queryIndex >= 30).map(item => item.endToEndMs)), rustMeanMs: stats(values.map(item => item.nativeMs).filter(Number.isFinite)).meanMs, meanReturned: values.reduce((sum, value) => sum + value.matches, 0) / values.length }; });
    self.postMessage({ type: 'progress', progress: 79, message: 'Preparing Fuse and MiniSearch for the plain-text timing reference…' });
    const docs = catalog.items.map((item, i) => ({ id: String(item.id ?? i), text: config.layout === 'records' ? (catalog.options.fields ?? []).filter(field => field.searchable !== false && field.match !== 'disabled').map(field => item[field.key]).filter(value => value != null).join(' ') : typeof item === 'string' ? item : item.text }));
    let at = performance.now(); const fuse = new Fuse(docs, { keys: ['text'], includeScore: true, threshold: .4, ignoreLocation: true }); const fusePreparationMs = performance.now() - at;
    at = performance.now(); const mini = new MiniSearch({ fields: ['text'], storeFields: ['text'] }); mini.addAll(docs); const miniPreparationMs = performance.now() - at;
    const ordinary = queries.slice(0, 30), fuseSamples = [], miniSamples = [], baselineRaw = [];
    for (const q of ordinary.slice(0, 6)) { fuse.search(q); mini.search(q, { fuzzy: .2, prefix: true, combineWith: 'AND' }); }
    for (let round = 0; round < rounds; round++) for (let q = 0; q < ordinary.length; q++) {
      const query = ordinary[q]; at = performance.now(); const f = fuse.search(query); const fuseMs = performance.now() - at;
      at = performance.now(); const m = mini.search(query, { fuzzy: .2, prefix: true, combineWith: 'AND' }); const miniMs = performance.now() - at;
      fuseSamples.push(fuseMs); miniSamples.push(miniMs); baselineRaw.push({ query, round, fuseMs, miniMs, fuseMatches: f.length, miniMatches: m.length });
      if (q % 5 === 0) { self.postMessage({ type: 'progress', progress: 80 + (round * ordinary.length + q + 1) / (rounds * ordinary.length) * 20, message: `Measuring plain-text reference libraries · round ${round + 1}/${rounds}` }); await tick(); }
    }
    const baselines = { cohort: 'First 30 ordinary-text query cases only. Fuse and MiniSearch do not implement this custom grammar or exact-field policy; these are timing references, not feature-equivalent comparisons.', queries: ordinary.length, Fuse: { version: '7.5.0', preparationMs: fusePreparationMs, ...stats(fuseSamples) }, MiniSearch: { version: '7.2.0', preparationMs: miniPreparationMs, ...stats(miniSamples) }, rawSamples: baselineRaw };
    self.postMessage({ type: 'done', measurement: { layout: config.layout, category: config.category, size: catalog.items.length, memoryMode: config.memory ?? 'fast', preparationMs, memoryAfterPreparation, metadata: engine.metadata, memory, modes: results, baselines, rawSamples: samples, protocol: { queries: queries.length, rounds, samplesPerMode: queries.length * rounds, warmupPerMode: 12, order: 'Interleaved modes; deterministic rotated query order', resultCache: false, cutoff: searchOptions.threshold, includeItem: false, resultPayload: 'All matching row IDs, indices, and scores; original catalog objects are retained separately.', statistic: 'Arithmetic mean and sample standard deviation; nearest-rank p95', included: 'Public search call including parsing, query setup, Rust matching, ranking, all-result copying', excluded: 'Catalog/module preparation, worker messages, DOM rendering' }, environment: { userAgent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency, measuredAt: new Date().toISOString() }, note: 'The same strings are passed to every mode. Nearfind treats operators as literal text, so mode timings reflect different matching work. Synthetic demo data, not production traffic.' } });
  } catch (error) { self.postMessage({ type: 'error', message: error?.message ?? String(error) }); }
  finally { engine?.dispose(); }
};
