import { createSearchClient } from './src/client.js';
import { createSearchScheduler } from './src/scheduler.js';
import { buildCatalog, categories, scenarios } from './site/catalog.js';
import { compileSearchQuery } from './src/query.js';

const $ = id => document.getElementById(id);
const MODES = { nearfind: 'Fuzzy search', logical: 'Logical', combined: 'Combined' };
const PAGE_SIZE = 50;
const state = { mode: 'combined', client: null, staging: null, catalog: null, generation: 0, loading: false,
  matches: [], result: null, resultCatalog: null, resultConfiguration: null, page: 1, latestKey: '', measurements: [], benchmark: null, sourceConfig: null };
const number = value => Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 0 }) : '—';
const ms = value => Number.isFinite(value) ? `${value < 0.01 ? value.toFixed(3) : value.toFixed(2)} ms` : '—';
const ratio = value => Number.isFinite(value) ? `${(value * 100).toFixed(value > .995 ? 2 : 1)}%` : '—';
const scalar = value => Number.isFinite(value) ? value.toFixed(3) : '—';
const mib = value => Number.isFinite(value) ? `${(value / 1048576).toFixed(2)} MiB` : '—';
const plain = value => value == null ? '' : String(value);
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = String(text); return node; }
function download(value, name) { const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })); const anchor = element('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
let toastTimer;
function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4200); }
function config() { return { layout: $('layout').value, size: Number($('size').value), category: $('category').value, memory: $('memory').value }; }
function setStatus(text, kind = '') { const node = $('catalog-status'); node.replaceChildren(element('span', `status-dot ${kind}`), element('span', '', text)); }
function queryOptions() { const cutoff = Number($('threshold').value); const options = { threshold: Number.isFinite(cutoff) && cutoff >= 0 && cutoff <= 1 ? cutoff : .53, literal: $('literal-input').checked, includeItem: false };
  if ($('scope').value === 'even' && state.catalog) options.allowedIds = state.catalog.items.filter((_, i) => i % 2 === 0).map((item, i) => String(typeof item === 'string' ? i * 2 : item.id ?? i * 2));
  return options;
}
function request() { if (!state.client?.ready) return null; const query = $('query').value, options = queryOptions(), mode = state.mode;
  return { query, options, mode, client: state.client, catalog: state.catalog, configuration: state.sourceConfig, generation: state.generation, key: `${state.generation}:${state.client.queryKey(query, { ...options, mode })}` };
}
const scheduler = createSearchScheduler(async input => {
  const began = performance.now();
  const result = await input.client[input.mode](input.query, input.options);
  if (input.key !== state.latestKey || input.client !== state.client || input.generation !== state.generation) return;
  state.result = { ...result, uiRoundTripMs: performance.now() - began };
  showSearch(result, input);
}, { mode: 'adaptive', key: input => input.key, onError: error => {
  if (error?.name === 'AbortError') return;
  $('query-status').textContent = 'Search error'; $('query-status').className = 'query-status error';
  $('diagnostics').textContent = error.message || String(error); $('diagnostics').hidden = false;
  $('results-region').setAttribute('aria-busy', 'false'); $('stale-notice').hidden = !state.matches.length;
} });
function scheduleSearch() {
  inspectInput();
  const input = request(); if (!input) return;
  if (input.key === state.latestKey && state.result?.status && !scheduler.running) return;
  state.latestKey = input.key;
  $('query-status').textContent = 'Searching'; $('query-status').className = 'query-status';
  $('results-region').setAttribute('aria-busy', 'true'); $('stale-notice').hidden = !state.result;
  scheduler.schedule(input);
}
function setMode(mode, trigger = true) {
  state.mode = mode;
  $('selected-mode').textContent = mode === 'nearfind' ? 'FUZZY SEARCH' : mode.toUpperCase() + ' SEARCH';
  $('api-name').textContent = (mode === 'nearfind' ? 'fuzzy' : mode) + 'Search()';
  for (const button of document.querySelectorAll('[data-mode]')) { const active = button.dataset.mode === mode; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); }
  $('query-hint').textContent = mode === 'nearfind' ? 'Everything is search text. Typos can match; operators have no special meaning.' : mode === 'logical' ? 'Text must match exactly. Uppercase AND, OR, and NOT combine the conditions.' : 'Uppercase operators are exact. The phrases between them can contain typos.';
  $('threshold').disabled = mode === 'logical';
  $('literal-input').disabled = mode === 'nearfind';
  if (trigger) scheduleSearch();
}
function inspectInput(result) {
  const compiled = result ?? compileSearchQuery($('query').value, { mode: state.mode, literal: $('literal-input').checked });
  $('interpretation').replaceChildren();
  if (compiled.status !== 'valid') {
    $('interpretation').append(element('p', 'muted', compiled.status === 'incomplete' ? 'The expression is still being written.' : 'This expression needs a correction.'));
  } else if (compiled.plan) {
    let shown = 0;
    const plan = compiled.plan;
    let patternBudget = 80;
    const patternText = node => {
      if (--patternBudget < 0) return '…';
      if (node.type === 'literal') return node.value;
      if (node.type === 'or') return `(${patternText(node.left)} OR ${patternText(node.right)})`;
      return `${patternText(node.left)}${node.separator ?? ''}${patternText(node.right)}`;
    };
    const walk = (index, depth = 0) => {
      const node = plan.nodes[index];
      if (++shown > 35 || depth > 12) return element('p', 'small-note', '… more conditions in this expression');
      if (node.op === 'all' || node.op === 'none') return element('span', 'plan-leaf', node.op === 'all' ? 'ALL eligible entries' : 'NO entries');
      if (node.op === 'leaf') {
        const leaf = plan.leaves[node.leaf];
        return element('span', `plan-leaf${node.negated ? ' plan-negated' : ''}`, `${node.negated ? 'NOT ' : ''}${leaf?.text ?? (leaf?.pattern ? patternText(leaf.pattern) : 'phrase pattern')}`);
      }
      const group = element('div', depth ? 'plan-group' : ''); group.append(element('span', 'plan-bracket', '('), walk(node.left, depth + 1), element('span', 'plan-op', node.op.toUpperCase()), walk(node.right, depth + 1), element('span', 'plan-bracket', ')')); return group;
    };
    $('interpretation').append(walk(plan.root));
  } else {
    const code = element('code', 'plan-leaf', compiled.explanation || ($('query').value.trim() ? $('query').value : 'ALL eligible entries')); $('interpretation').append(code);
  }
  const diagnostics = compiled.diagnostics ?? [];
  $('diagnostics').hidden = !diagnostics.length; $('diagnostics').replaceChildren(...diagnostics.map(item => element('p', '', item.message ?? item)));
  const count = compiled.stats?.leaves;
  $('interpretation-detail').textContent = state.mode === 'nearfind' ? 'One complete text query is scored. Syntax is disabled in this mode.' : `${Number.isFinite(count) ? `${number(count)} distinct phrase${count === 1 ? '' : 's'}. ` : ''}${state.mode === 'logical' ? 'Exact field matching; catalog-order results.' : 'Positive evidence determines rank. Exclusions only determine eligibility.'}`;
}
async function loadCatalog() {
  const generation = ++state.generation, desired = config();
  for (const button of document.querySelectorAll('[data-memory]')) {
    button.setAttribute('aria-pressed', String(button.dataset.memory === desired.memory));
  }
  state.loading = true; state.latestKey = ''; scheduler.cancel();
  state.staging?.dispose(); state.staging = null;
  $('category-field').hidden = desired.layout !== 'separate';
  setStatus('Preparing new catalog…', 'pending'); $('refresh-catalog').disabled = true;
  if (!state.client) { $('query-status').textContent = 'Preparing'; $('results-region').setAttribute('aria-busy', 'true'); }
  try {
    const built = buildCatalog(desired);
    const client = createSearchClient({ ...built.options, memory: desired.memory, engine: 'wasm' });
    state.staging = client;
    const prepared = await client.replace(built.items, { scopeKey: `${desired.layout}:${desired.category}` });
    if (generation !== state.generation) { client.dispose(); return; }
    const previous = state.client; state.client = client; state.staging = null; state.catalog = built; state.sourceConfig = desired; state.loading = false;
    previous?.dispose();
    client.subscribe(status => { if (client !== state.client) return; if (status.state === 'updating') setStatus('Refreshing · current catalog ready', 'pending'); else if (status.state === 'ready') setStatus(`${number(built.items.length)} entries ready`); });
    $('prepare-duration').textContent = ms(prepared.metadata?.preparationMs ?? prepared.timing?.indexPrepareMs);
    renderMemory(prepared.metadata);
    $('refresh-catalog').disabled = false;
    $('refresh-note').textContent = built.description;
    scheduler.invalidate(); scheduleSearch();
  } catch (error) {
    if (generation !== state.generation || error?.name === 'AbortError') return;
    state.loading = false; state.staging = null;
    setStatus('Preparation failed', 'error'); $('query-status').textContent = 'Unavailable'; $('query-status').className = 'query-status error';
    $('diagnostics').hidden = false; $('diagnostics').textContent = error.message || String(error);
    $('results-region').setAttribute('aria-busy', 'false');
    if (!state.result) setEmpty('The catalog could not be prepared', error.message || 'Please reload and try again.');
    $('refresh-catalog').disabled = !state.client?.ready;
  }
}
function memoryNumbers(metadata = {}) {
  const mem = metadata.memory ?? {};
  return { committed: mem.wasmCommittedBytes ?? metadata.wasmCommittedBytes ?? metadata.memoryBytes,
    retained: mem.retainedJsTypedArrayBytes ?? mem.retainedTypedArrayBytes ?? mem.jsTypedArrayBytes,
    indexed: mem.typedArrayBytes ?? mem.normalizedTextBytesEstimate };
}
function renderMemory(metadata = {}) { const value = memoryNumbers(metadata); const parts = [`After preparation: ${metadata.memoryMode === 'compact' ? 'compact scan' : 'fast shared-prefix index'}`];
  if (Number.isFinite(value.committed)) parts.push(`WASM committed: ${mib(value.committed)}`);
  if (Number.isFinite(value.retained)) parts.push(`Retained JS payload: ${mib(value.retained)}`);
  parts.push('Payload accounting excludes original objects and total browser heap.'); $('memory-note').textContent = parts.join(' · ');
}
function setEmpty(title, message, loading = false) { $('empty-state').replaceChildren(); if (loading) $('empty-state').append(element('span', 'spinner')); $('empty-state').append(element('h3', '', title), element('p', '', message)); $('empty-state').hidden = false; $('result-list').hidden = true; }
function showSearch(result, input) {
  state.resultCatalog = input.catalog; state.resultConfiguration = input.configuration;
  $('results-region').setAttribute('aria-busy', 'false'); $('stale-notice').hidden = true;
  $('query-status').textContent = result.status === 'valid' ? 'Ready' : result.status;
  $('query-status').className = `query-status${result.status === 'valid' ? '' : result.status === 'incomplete' ? ' warning' : ' error'}`;
  inspectInput();
  const t = result.timings ?? {};
  $('setup-duration').textContent = ms((t.compileMs ?? 0) + (t.filterMs ?? 0) + (t.queryPrepareMs ?? 0));
  $('native-duration').textContent = ms(t.nativeMs); $('total-duration').textContent = ms(t.endToEndMs ?? t.totalMs);
  $('result-duration').textContent = ms(t.endToEndMs ?? t.totalMs);
  if (result.status !== 'valid') {
    state.matches = []; state.page = 1; $('result-count').textContent = '—'; $('export-results').disabled = true;
    setEmpty(result.status === 'incomplete' ? 'Finish this expression' : 'Check this expression', result.diagnostics?.[0]?.message ?? 'No partial interpretation has been applied.'); updatePagination(); return;
  }
  state.matches = result.matches ?? []; state.page = 1;
  $('query-status').textContent = number(state.matches.length) + (state.matches.length === 1 ? ' match' : ' matches');
  $('result-count').textContent = number(state.matches.length); document.querySelector('.result-word').textContent = state.matches.length === 1 ? ' result' : ' results'; $('export-results').disabled = false;
  $('result-description').textContent = input.mode === 'logical' ? 'Exact matches in catalog order. Every matching entry is included.' : 'Positive matches ranked first. Neutral-only matches follow in catalog order.';
  renderResults();
}
function displayItem(item) {
  if (typeof item === 'string') return { title: item, category: 'String', fields: [] };
  if (!item || typeof item !== 'object') return { title: '', category: 'Entry', fields: [] };
  if (item.text !== undefined) return { title: String(item.text), category: categories.find(c => c.id === item.category)?.label ?? item.category ?? item.kind ?? 'Value', fields: [] };
  const title = item.name ?? item.title ?? item.description ?? item.id;
  const keys = ['description', 'email', 'phone', 'code', 'url', 'address', 'filepath', 'amount'];
  return { title, category: item.category ?? 'Record', fields: keys.filter(key => item[key] !== undefined && String(item[key]) !== String(title)).slice(0, 6).map(key => [key, String(item[key])]) };
}
function renderResults() {
  const count = state.matches.length;
  if (!count) { setEmpty('No matching entries', 'Try a longer or different phrase, adjust the cutoff, or inspect the interpreted conditions.'); updatePagination(); return; }
  const start = (state.page - 1) * PAGE_SIZE;
  $('result-list').replaceChildren();
  for (let offset = 0; offset < Math.min(PAGE_SIZE, count - start); offset++) {
    const match = state.matches[start + offset], item = match.item ?? state.resultCatalog?.items[match.index], info = displayItem(item);
    const row = element('li', 'result-row'); row.append(element('span', 'result-number', String(start + offset + 1).padStart(2, '0')));
    const text = element('div', 'result-content'); text.append(element('div', 'result-title', info.title));
    if (info.fields.length) { const fields = element('div', 'result-fields'); for (const [key, value] of info.fields) { const line = element('span'); line.append(element('b', '', key), document.createTextNode(value)); fields.append(line); } text.append(fields); }
    const meta = element('div', 'result-meta'); meta.append(element('span', '', info.category), element('code', '', match.id)); text.append(meta); row.append(text);
    const scored = typeof match.score === 'number' && Number.isFinite(match.score); const score = element('span', `result-score${scored ? '' : ' neutral'}`, scored ? match.score.toFixed(3) : state.mode === 'logical' ? 'exact' : 'neutral');
    score.title = scored ? 'Similarity score; not a calibrated probability' : state.mode === 'logical' ? 'Logical mode does not assign relevance scores' : 'This entry satisfies a neutral branch without positive matching evidence'; row.append(score); $('result-list').append(row);
  }
  $('empty-state').hidden = true; $('result-list').hidden = false; updatePagination();
}
function updatePagination() { const total = Math.max(1, Math.ceil(state.matches.length / PAGE_SIZE)); state.page = Math.max(1, Math.min(total, state.page)); $('page-number').value = state.page; $('page-number').max = total; $('page-number').disabled = !state.matches.length; $('page-total').textContent = `/ ${number(total)}`; $('previous-page').disabled = state.page <= 1; $('next-page').disabled = state.page >= total;
  $('page-description').textContent = state.matches.length ? `${number((state.page - 1) * PAGE_SIZE + 1)}–${number(Math.min(state.page * PAGE_SIZE, state.matches.length))} of ${number(state.matches.length)} · no match limit` : '50 per page · no match limit';
}
function changePage(next) { state.page = Math.max(1, Math.min(Math.ceil(state.matches.length / PAGE_SIZE) || 1, next)); renderResults(); $('results-heading').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
function setEvidenceTab(which) { for (const type of ['quality', 'speed']) { const active = type === which; $(`${type}-tab`).setAttribute('aria-selected', String(active)); $(`${type}-tab`).tabIndex = active ? 0 : -1; $(`${type}-panel`).hidden = !active; } }
function drawMeasurement(index) {
  const entry = state.measurements[index]; if (!entry) return;
  const memoryMode = entry.memoryMode ?? (typeof entry.memory === 'string' ? entry.memory : entry.memory?.mode) ?? 'fast';
  const modes = Array.isArray(entry.modes) ? entry.modes : Object.entries(entry.modes ?? {}).map(([mode, item]) => ({ mode, ...item }));
  $('speed-source').textContent = entry.source ?? 'Recorded measurement';
  $('performance-chart').replaceChildren(); const chart = element('div', 'bar-chart');
  const maximum = Math.max(.0001, ...modes.map(m => (m.meanMs ?? m.mean ?? 0) + (m.stdMs ?? m.std ?? 0)));
  for (const mode of modes) { const mean = mode.meanMs ?? mode.mean ?? 0, sd = mode.stdMs ?? mode.std ?? 0, key = mode.mode ?? mode.name;
    const row = element('div', 'bar-row'); row.append(element('span', 'bar-label', MODES[key] ?? key)); const track = element('div', 'bar-track'); const fill = element('span', `bar-fill ${key}`); fill.style.width = `${mean / maximum * 100}%`; const error = element('span', 'bar-std'); error.style.left = `${Math.max(0, mean - sd) / maximum * 100}%`; error.style.width = `${(Math.min(maximum, mean + sd) - Math.max(0, mean - sd)) / maximum * 100}%`; track.append(fill, error); row.append(track, element('span', 'bar-value', ms(mean))); chart.append(row);
  }
  chart.setAttribute('role', 'img'); chart.setAttribute('aria-label', modes.map(m => `${MODES[m.mode] ?? m.mode}: mean ${ms(m.meanMs)}, standard deviation ${ms(m.stdMs)}`).join('; ')); $('performance-chart').append(chart);
  $('performance-table').replaceChildren();
  for (const mode of modes) { const row = element('tr'); for (const value of [MODES[mode.mode] ?? mode.mode ?? mode.name, `${ms(mode.meanMs ?? mode.mean)} ± ${ms(mode.stdMs ?? mode.std)}`, ms(mode.p95Ms ?? mode.p95), ms(mode.rustMeanMs ?? mode.nativeMeanMs), number(typeof mode.samples === 'number' ? mode.samples : mode.count ?? mode.samples?.length)]) row.append(element('td', '', value)); $('performance-table').append(row); }
  $('performance-prepare').textContent = `Preparation: ${ms(entry.preparationMs ?? entry.prepareMs)}. This includes module initialization and catalog preparation; it is outside every measured search. ${entry.layout ?? 'mixed'} · ${number(entry.size ?? entry.count)} entries · ${memoryMode} mode.`;
  const measuredMemory = entry.memory && typeof entry.memory === 'object' ? entry.memory : entry.metadata?.memory ?? entry.memoryAfterPreparation;
  const memory = memoryNumbers({ memory: measuredMemory, memoryBytes: entry.memoryBytes });
  const preparedMemory = memoryNumbers({ memory: entry.memoryAfterPreparation ?? {} });
  $('performance-memory').textContent = `${Number.isFinite(preparedMemory.committed) ? `WASM after preparation: ${mib(preparedMemory.committed)}. ` : ''}WASM after measured searches: ${mib(memory.committed)}.${Number.isFinite(memory.retained) ? ` Retained JS payload: ${mib(memory.retained)}.` : ''} Committed memory is a high-water allocation, not total browser heap.`;
  $('performance-protocol').textContent = JSON.stringify({ protocol: entry.protocol, environment: entry.environment, preparationMs: entry.preparationMs, memory: measuredMemory, memoryAfterPreparation: entry.memoryAfterPreparation, config: { layout: entry.layout, size: entry.size, memory: memoryMode }, comparison: entry.comparison, comparisonNote: entry.comparisonNote, note: entry.note }, null, 2);
  $('performance-comparison')?.remove();
  if (entry.comparison) {
    const comparison = entry.comparison, block = element('section', 'reference-benchmarks'); block.id = 'performance-comparison';
    block.append(element('h3', '', 'Before / current · same catalog and query workload'), element('p', 'small-note', 'Both versions were rerun on the same host. These are separate benchmark runs; the difference between averages is not a statistical-significance claim.'));
    if (entry.runtimeDecision) block.append(element('p', 'small-note', entry.runtimeDecision));
    const table = element('table', 'data-table'), head = element('thead'), heading = element('tr'), body = element('tbody');
    for (const label of ['Mode', 'Before mean ± SD', 'Current mean ± SD', 'Mean change']) heading.append(element('th', '', label)); head.append(heading);
    for (const mode of comparison.modes ?? []) { const row = element('tr'); for (const text of [MODES[mode.mode] ?? mode.mode, `${ms(mode.beforeMeanMs)} ± ${ms(mode.beforeStdMs)}`, `${ms(mode.afterMeanMs)} ± ${ms(mode.afterStdMs)}`, `${mode.relativeChange >= 0 ? '+' : '−'}${Math.abs(mode.relativeChange * 100).toFixed(1)}%`]) row.append(element('td', '', text)); body.append(row); }
    table.append(head, body); const scroll = element('div', 'table-scroll'); scroll.append(table); block.append(scroll);
    block.append(element('p', 'small-note', `Preparation: ${ms(comparison.beforePreparationMs)} → ${ms(comparison.afterPreparationMs)}. WASM after preparation: ${mib(comparison.beforeMemoryAfterPreparation?.wasmCommittedBytes)} → ${mib(comparison.afterMemoryAfterPreparation?.wasmCommittedBytes)}. WASM after searches: ${mib(comparison.beforeMemoryAfterWorkload?.wasmCommittedBytes)} → ${mib(comparison.afterMemoryAfterWorkload?.wasmCommittedBytes)}. Lower search time is faster; lower committed memory uses fewer WASM pages.`));
    $('performance-memory').closest('.performance-footnotes').after(block);
  }
  $('reference-benchmarks')?.remove();
  if (entry.baselines?.Fuse || entry.baselines?.MiniSearch) {
    const block = element('section', 'reference-benchmarks'); block.id = 'reference-benchmarks'; block.append(element('h3', '', 'Plain-text timing references'), element('p', 'small-note', entry.baselines.cohort));
    const table = element('table', 'data-table'), head = element('thead'), headings = element('tr');
    for (const label of ['Library', 'Prepare', 'Search mean ± SD', 'p95', 'Searches']) headings.append(element('th', '', label)); head.append(headings); table.append(head); const body = element('tbody');
    for (const mode of modes) { if (!mode.plain) continue; const value = mode.plain, row = element('tr'); for (const text of [MODES[mode.mode] ?? mode.mode, 'Shared catalog', `${ms(value.meanMs)} ± ${ms(value.stdMs)}`, ms(value.p95Ms), number(value.samples)]) row.append(element('td', '', text)); body.append(row); }
    for (const name of ['Fuse', 'MiniSearch']) { const value = entry.baselines[name]; if (!value) continue; const row = element('tr'); for (const text of [`${name} ${value.version ?? ''}`, ms(value.preparationMs), `${ms(value.meanMs)} ± ${ms(value.stdMs)}`, ms(value.p95Ms), number(value.samples)]) row.append(element('td', '', text)); body.append(row); }
    table.append(body); const scroll = element('div', 'table-scroll'); scroll.append(table); block.append(scroll); $('performance-table').closest('.table-scroll').after(block);
  }
  $('download-performance').disabled = false;
}
function addMeasurements(entries, source) { for (const entry of entries) state.measurements.push({ ...entry, memoryMode: entry.memoryMode ?? (typeof entry.memory === 'string' ? entry.memory : entry.memory?.mode) ?? entry.metadata?.memoryMode ?? 'fast', source: entry.source ?? source }); const select = $('measurement'); select.replaceChildren(); state.measurements.forEach((entry, index) => { const option = element('option', '', `${entry.source?.startsWith('This device') ? 'This device' : 'Recorded'} · ${entry.layout ?? 'mixed'} · ${number(entry.size ?? entry.count)} · ${entry.memoryMode}`); option.value = index; select.append(option); }); select.disabled = !state.measurements.length; select.value = String(state.measurements.length - 1); drawMeasurement(Number(select.value)); }
function gatherCohorts(report) {
  if (Array.isArray(report.cohorts)) return report.cohorts;
  if (report.summary?.combined) return Object.entries(report.summary).filter(([, value]) => Number.isFinite(value?.count)).map(([mode, value]) => ({ mode, split: report.split, label: `${report.split === 'holdout' ? 'Held out' : 'Development'} · ${MODES[mode] ?? mode}${mode === 'nearfind' ? ' (plain input)' : ''}`, ...value }));
  const found = []; const visit = (value, path = '', depth = 0) => { if (!value || typeof value !== 'object' || depth > 5) return; if (Number.isFinite(value.targetRecall) && Number.isFinite(value.count)) { found.push({ label: path, ...value }); return; } for (const [key, item] of Object.entries(value)) if (!['failures', 'cases', 'byCategory', 'byTypo', 'raw'].includes(key)) visit(item, path ? `${path} · ${key}` : key, depth + 1); }; visit(report.summary ?? report); return found;
}
function renderQuality(report) {
  document.querySelectorAll('.retrieval-cautions,.challenge-card,.hard-not-card,.improvement-card').forEach(node => node.remove());
  const cohorts = gatherCohorts(report), combined = cohorts.find(c => c.mode === 'combined' && /holdout/i.test(c.split ?? c.cohort ?? c.label ?? '')) ?? cohorts.find(c => c.mode === 'combined') ?? cohorts[0];
  const contract = report.summary?.contract ?? report.contract ?? {}, contractCases = contract.total ?? contract.count ?? contract.cases, contractPassed = contract.passed ?? contract.pass;
  const independentCases = report.summary?.caseCount ?? report.summary?.totalCases ?? report.caseCount ?? report.totalCases;
  $('quality-source').textContent = report.coverage?.totalIntentCases ? `Recorded study · ${number(report.coverage.totalIntentCases)} intent cases · development + held out` : `${report.split === 'holdout' ? 'Held-out evaluation' : 'Recorded evaluation'} · realistic synthetic tasks${report.version ? ` · ${report.version}` : ''}`;
  const metrics = [
    ['Rule correctness', Number.isFinite(contractPassed) && Number.isFinite(contractCases) ? ratio(contractPassed / contractCases) : Number.isFinite(contract.agreement) ? ratio(contract.agreement) : 'See report', Number.isFinite(contractCases) ? `${number(contractCases)} contract checks` : 'Language and consistency checks'],
    ['Main held-out · target found', ratio(combined?.targetRecall), `${number(combined?.retrievalQueries)} retrieval queries · combined mode`],
    ['Main held-out · top result', ratio(combined?.top1), 'Intended result ranked first'],
    ['Main held-out · false exclusions', ratio(combined?.falseExclusionRate), `${number(combined?.protectedQueries)} protected-result cases · lower is better`],
  ];
  $('quality-metrics').replaceChildren(...metrics.map(([label, value, note]) => { const node = element('div', 'metric'); node.append(element('span', '', label), element('strong', '', value), element('small', '', note)); return node; }));
  const developmentNot = report.largeCatalog?.development?.challengeSummary, holdoutNot = report.largeCatalog?.holdout?.challengeSummary;
  if (developmentNot && holdoutNot) {
    const warning = element('section', 'hard-not-card');
    warning.append(element('p', 'eyebrow', 'KNOWN LIMIT · HARD EXCLUSIONS'), element('h3', '', 'Short-word NOT searches still need improvement.'), element('p', '', 'The easier main set hides a weakness: an ambiguous short typo can also match a result that should remain. Both 20,000-entry challenge samples are shown below.'));
    const compare = element('div', 'hard-not-comparison');
    for (const [label, metric] of [['Development', developmentNot], ['Held out', holdoutNot]]) { const item = element('div'); item.append(element('span', '', label), element('strong', '', `${(metric.protectedRetention * 100).toFixed(2)}%`), element('small', '', `Protected results retained · ${number(metric.protectedQueries)} queries`)); compare.append(item); }
    warning.append(compare, element('p', 'small-note', 'Higher retention is better. These are different authored word families, with few hard-negative queries. The favorable held-out result does not establish a generally safe exclusion rate.'));
    if (report.importantLimits?.some(text => text.includes('NOT oast'))) {
      const example = element('p', 'hard-not-example'); example.append(document.createTextNode('A small-catalog example: '), element('code', '', 'NOT oast'), document.createTextNode(' can remove '), element('code', '', 'cats flour roasted'), document.createTextNode(' even when the intended excluded word was “oats”: “oast” also occurs literally inside “roasted”.')); warning.append(example);
    }
    $('quality-metrics').after(warning);
  }
  $('quality-table').replaceChildren();
  for (const cohort of cohorts) { const row = element('tr'); const label = cohort.label ?? [cohort.split ?? cohort.cohort, MODES[cohort.mode] ?? cohort.mode].filter(Boolean).join(' · '); for (const value of [label || 'Retrieval cohort', number(cohort.count), ratio(cohort.targetRecall), ratio(cohort.top1), scalar(cohort.mrr)]) row.append(element('td', '', value)); $('quality-table').append(row); }
  if (!cohorts.length) { const row = element('tr'); const cell = element('td', 'muted', 'Detailed results are available in the downloadable evaluation.'); cell.colSpan = 5; row.append(cell); $('quality-table').append(row); }
  $('quality-method').textContent = report.methodology?.summary ?? report.notes?.join?.(' ') ?? `${Number.isFinite(independentCases) ? `${number(independentCases)} authored/generated task cases. ` : ''}${report.protocol?.caveats?.join(' ') ?? 'Targets and distractors are specified independently of model scores. Full per-category, negative-retention, and ambiguity results are in the download.'}`;
  const breakdown = report.combinedByCategory ?? report.byCategory ?? report.summary?.byCategory ?? report.breakdowns ?? {};
  const typo = report.combinedByTypo ?? report.byTypo ?? report.summary?.byTypo ?? {};
  const breakdownBox = $('quality-breakdown-content'); breakdownBox.replaceChildren();
  for (const [title, data] of [['Data category', breakdown], ['Typo family', typo]]) {
    breakdownBox.append(element('h3', 'breakdown-title', title));
    const table = element('table', 'data-table'), head = element('thead'), heading = element('tr');
    for (const label of [title, 'Cases', 'Target found', 'Top result', 'False exclusions']) heading.append(element('th', '', label)); head.append(heading); table.append(head); const body = element('tbody');
    for (const [key, value] of Object.entries(data)) { const row = element('tr'); for (const text of [report.protocol?.categoryLabels?.[key] ?? key, number(value.count), ratio(value.targetRecall), ratio(value.top1), ratio(value.falseExclusionRate)]) row.append(element('td', '', text)); body.append(row); }
    table.append(body); breakdownBox.append(table);
  }
  const cautions = element('div', 'retrieval-cautions');
  cautions.append(element('h3', '', 'Where mistakes still matter'), element('p', '', `No-answer / policy rejection: ${ratio(combined?.noAnswerRejection)} across ${number(combined?.noAnswerQueries)} cases, including exact-field policy rejections. Intended exclusions applied: ${ratio(combined?.intendedExclusion)} across ${number(combined?.exclusionQueries)} cases. These outcomes are separate from finding a planted target.`));
  const absent = report.combinedByKind?.['declared-no-answer'] ?? report.combinedByTypo?.['absent-value'];
  if (Number.isFinite(absent?.noAnswerRejection) && Number.isFinite(absent?.noAnswerQueries)) cautions.append(element('p', '', `Fully absent identities alone: ${number(Math.round(absent.noAnswerRejection * absent.noAnswerQueries))}/${number(absent.noAnswerQueries)} correctly returned no match (${(absent.noAnswerRejection * 100).toFixed(2)}%).`));
  cautions.append(element('p', '', 'Logical mode deliberately does not repair typos. Fuzzy search is evaluated on plain input; logical and combined also receive structured queries. Their percentages describe different capabilities, not interchangeable accuracy scores.'));
  $('quality-table').closest('.table-scroll').after(cautions);
  const challenge = report.challengeSummary?.combined;
  let lastQualityDetail = cautions;
  if (challenge) {
    const card = element('section', 'challenge-card'); card.append(element('p', 'eyebrow', 'HARDER AMBIGUITY & EXCLUSION CASES'), element('h3', '', 'A separate challenge set'));
    card.append(element('p', '', `${number(challenge.count)} cases · target found ${ratio(challenge.targetRecall)} · top result ${ratio(challenge.top1)} · protected results retained ${ratio(challenge.protectedRetention)} · intended exclusions applied ${ratio(challenge.intendedExclusion)}.`));
    card.append(element('p', 'small-note', 'Short neighboring words, misspelled exclusions, affixes, long chains, and unfinished input. These results are kept separate from easier complete-value searches.'));
    cautions.after(card); lastQualityDetail = card;
  }
  if (report.beforeAfter?.development && report.beforeAfter?.largeDevelopment) {
    const improvement = element('section', 'improvement-card'); improvement.append(element('p', 'eyebrow', 'MEASURED CHANGE · SAME DEVELOPMENT CASES'), element('h3', '', 'Better recovery when the words are swapped.'), element('p', 'small-note', 'Target recall before and after adding the missing word-order route. Cutoff and Boolean rules stayed the same.'));
    const chart = element('div', 'improvement-chart');
    for (const [label, comparison] of [['Small-catalog challenge', report.beforeAfter.development], ['20,000-entry challenge', report.beforeAfter.largeDevelopment]]) {
      const group = element('div', 'improvement-group'); group.append(element('h4', '', `${label} · ${number(comparison.after.challenge.retrievalQueries)} retrieval queries`));
      for (const [phase, values] of [['Before', comparison.before.challenge], ['After', comparison.after.challenge]]) {
        const row = element('div', 'improvement-row'); row.append(element('span', '', phase)); const track = element('div', 'improvement-track'); const fill = element('i', phase.toLowerCase()); fill.style.width = `${values.targetRecall * 100}%`; track.append(fill); row.append(track, element('strong', '', `${(values.targetRecall * 100).toFixed(2)}%`)); group.append(row);
      }
      chart.append(group);
    }
    chart.setAttribute('role', 'img'); chart.setAttribute('aria-label', `Target recall. Small-catalog challenge: ${(report.beforeAfter.development.before.challenge.targetRecall * 100).toFixed(2)} percent before, ${(report.beforeAfter.development.after.challenge.targetRecall * 100).toFixed(2)} percent after. 20,000-entry challenge: ${(report.beforeAfter.largeDevelopment.before.challenge.targetRecall * 100).toFixed(2)} percent before, ${(report.beforeAfter.largeDevelopment.after.challenge.targetRecall * 100).toFixed(2)} percent after.`);
    improvement.append(chart, element('p', 'small-note', 'This improved reordered-phrase retrieval. It did not improve the hard NOT retention shown above. Main complete-value metrics were unchanged.'));
    lastQualityDetail.after(improvement);
  }
  const failures = report.failures ?? [];
  $('quality-failures-content').replaceChildren();
  const rows = Array.isArray(failures) ? failures : Object.values(failures).flat();
  if (!rows.length) $('quality-failures-content').append(element('p', '', 'See the full report for remaining limitations and ambiguous cases.'));
  const failureCards = [];
  for (const failure of rows.slice(0, 15)) { const card = element('article', 'failure-card'); const explanation = element('div', 'failure-explanation'); card.append(element('strong', '', [failure.category, failure.typo, failure.mode].filter(Boolean).join(' · ') || 'Retrieval case'), element('code', '', failure.query ?? failure.input ?? ''), explanation); $('quality-failures-content').append(card); failureCards.push({ failure, explanation }); }
  if (rows.length > 15) $('quality-failures-content').append(element('p', '', `${number(rows.length)} reported difficult cases; the first 15 appear here. The full download includes the rest.`));
  let examplesLoaded = false;
  $('quality-failures').ontoggle = async () => {
    if (!$('quality-failures').open || examplesLoaded) return;
    examplesLoaded = true;
    for (const { explanation } of failureCards) explanation.append(element('p', '', 'Loading readable catalog examples…'));
    try {
      const { buildIntentPacks } = await import('./src/evaluation.js');
      const rowsById = new Map();
      for (const pack of buildIntentPacks(report.split ?? 'holdout')) for (const item of pack.items) rowsById.set(String(item.id), item);
      const categoryField = { products: 'description', names: 'name', phones: 'phone', emails: 'email', urls: 'url', codes: 'code', addresses: 'address', files: 'filepath', organizations: 'organization', numbers: 'amount', dates: 'date', phrases: 'note' };
      function readable(id, category) { const item = rowsById.get(id); return item ? String(item.text ?? item[categoryField[category]] ?? item.name ?? item.description ?? id) : id; }
      for (const { failure, explanation } of failureCards) {
        explanation.replaceChildren();
        const show = (label, ids) => { if (!ids?.length) return; const text = ids.slice(0, 4).map(id => readable(id, failure.category)).join(' · '); explanation.append(element('p', '', `${label}: ${text}${ids.length > 4 ? ` · +${number(ids.length - 4)} more` : ''}`)); };
        if (failure.expectedIds?.length === 0) explanation.append(element('p', '', 'Expected: no matching source in this catalog.'));
        show('Intended target', failure.expectedIds); show('Should remain', failure.protectedIds); show('Should be excluded', failure.blockedIds);
        if (!failure.returnedIds?.length) explanation.append(element('p', '', 'Returned: no matches.')); else show('Returned', failure.returnedIds);
        if (failure.reason || failure.message) explanation.append(element('p', '', failure.reason ?? failure.message));
      }
    } catch {
      for (const { failure, explanation } of failureCards) { explanation.replaceChildren(element('p', '', failure.reason ?? failure.message ?? `Expected IDs: ${(failure.expectedIds ?? failure.protectedIds ?? []).join(', ') || 'none'}. Returned IDs: ${(failure.returnedIds ?? []).slice(0, 4).join(', ') || 'none'}.`)); }
    }
  };
}
function renderQualityRound2(report) {
  const pair = report.fresh?.holdout;
  const current = pair?.candidate?.summary?.combined;
  const previous = pair?.baseline?.summary?.combined;
  if (!current || !previous) throw new Error('The selected model has no complete held-out report.');
  document.querySelectorAll('.retrieval-cautions,.challenge-card,.hard-not-card,.improvement-card,.round2-detail').forEach(node => node.remove());
  const contract = report.contract?.aggregate;
  const metricLabels = { targetRecall: 'Source recovered', top1: 'Source ranked first', tieAwareTop1: 'Source first · ties shared', intendedExclusion: 'Intended exclusions applied', protectedRetention: 'Protected alternatives retained', noAnswerRejection: 'Absent identities rejected' };
  const groupLabels = { contrasts: 'Similar short words', identities: 'Structured values', reorders: 'Reordered phrases + errors', 'short-contrasts': 'Similar short words', 'reorder-context': 'Reordered phrases in context', 'short-negative': 'Short negative query', 'short-positive-with-exclusion': 'Positive query + short exclusion', 'two-edits': 'Two edits', 'three-edits': 'Three edits', 'reorder-plus-two-edits': 'Reorder + two edits', 'reorder-plus-deletion': 'Reorder + deletion', 'reorder-plus-substitution': 'Reorder + substitution', cs: 'Czech pool', da: 'Danish pool', de: 'German pool', en: 'English pool', es: 'Spanish pool', fi: 'Finnish pool', fr: 'French pool', hu: 'Hungarian pool', id: 'Indonesian pool', nl: 'Dutch pool', pl: 'Polish pool', pt: 'Portuguese pool', ro: 'Romanian pool', sv: 'Swedish pool', tr: 'Turkish pool', vi: 'Vietnamese pool', structured: 'Structured values' };
  const labelFor = name => groupLabels[name] ?? name.replaceAll('-', ' ');
  const percent = value => Number.isFinite(value) ? `${(100 * value).toFixed(2)}%` : '—';
  const delta = (before, after) => Number.isFinite(before) && Number.isFinite(after) ? `${after >= before ? '+' : '−'}${Math.abs((after - before) * 100).toFixed(2)} pp` : '—';
  const denominator = (value, key) => key === 'noAnswerRejection' ? value.absentQueries ?? value.noAnswerQueries : key === 'intendedExclusion' ? value.exclusionQueries : key === 'protectedRetention' ? value.protectedQueries : value.positiveQueries ?? value.retrievalQueries;
  const makeTable = (headings, rows) => { const box = element('div', 'table-scroll'), table = element('table', 'data-table'), head = element('thead'), heading = element('tr'), body = element('tbody'); for (const text of headings) heading.append(element('th', '', text)); head.append(heading); for (const cells of rows) { const row = element('tr'); for (const text of cells) row.append(element('td', '', text)); body.append(row); } table.append(head, body); box.append(table); return box; };
  $('quality-source').textContent = `Round 2 · ${number(current.cases)} fresh held-out cases · ${number(report.counts?.totalAuthoredCases)} total authored cases`;
  $('quality-download').href = './studies/round2/evaluation.json';
  const metrics = [
    ['Source recovered', percent(current.targetRecall), `${number(current.positiveQueries)} positive queries · before ${percent(previous.targetRecall)}`],
    ['Source first · ties shared', percent(current.tieAwareTop1), `Fractional credit for equally scored sources · before ${percent(previous.tieAwareTop1)}`],
    ['Intended exclusions applied', percent(current.intendedExclusion), `${number(current.exclusionQueries)} negative queries · before ${percent(previous.intendedExclusion)}`],
    ['Protected alternatives retained', percent(current.protectedRetention), `${number(current.protectedQueries)} negative queries · before ${percent(previous.protectedRetention)}`],
  ];
  $('quality-metrics').replaceChildren(...metrics.map(([label, value, note]) => { const card = element('div', 'metric'); card.append(element('span', '', label), element('strong', '', value), element('small', '', note)); return card; }));
  const change = element('section', 'improvement-card round2-detail');
  change.append(element('p', 'eyebrow', 'SAME FRESH HELD-OUT QUERIES · BEFORE / CURRENT'), element('h3', '', 'More recovery, with the remaining trade-offs visible.'), element('p', 'small-note', 'The new scorer was selected using development cases, then frozen before these held-out families were tested. The cutoff stays at 0.53.'));
  const chart = element('div', 'improvement-chart round2-chart');
  for (const [key, title] of [['contrasts', 'Similar short words'], ['reorders', 'Reordered phrases + typing errors']]) {
    const before = pair.baseline.byCohort?.[key], after = pair.candidate.byCohort?.[key]; if (!before || !after) continue;
    const group = element('div', 'improvement-group'); group.append(element('h4', '', `${title} · ${number(after.positiveQueries)} positive queries`));
    for (const [phase, value] of [['Before', before.targetRecall], ['Current', after.targetRecall]]) { const row = element('div', 'improvement-row'), track = element('div', 'improvement-track'), fill = element('i', phase === 'Current' ? 'after' : 'before'); fill.style.width = `${100 * value}%`; track.append(fill); row.append(element('span', '', phase), track, element('strong', '', percent(value))); group.append(row); }
    chart.append(group);
  }
  change.append(chart, element('p', 'small-note', 'The bars show recovery of authored source IDs, averaged per query. They do not claim to know every result that a real user would consider relevant.'));
  $('quality-metrics').after(change);
  const table = $('quality-table'); table.replaceChildren();
  const heading = table.closest('table').querySelector('thead tr'); heading.replaceChildren(...['Fresh held-out measure', 'Queries', 'Before', 'Current', 'Change'].map(text => element('th', '', text)));
  $('quality-cohort-heading').textContent = 'Held-out results, including regressions';
  for (const key of ['targetRecall', 'top1', 'tieAwareTop1', 'intendedExclusion', 'protectedRetention', 'noAnswerRejection']) {
    const row = element('tr'); for (const text of [metricLabels[key], number(denominator(current, key)), percent(previous[key]), percent(current[key]), delta(previous[key], current[key])]) row.append(element('td', '', text)); table.append(row);
  }
  const cautions = element('section', 'retrieval-cautions round2-detail');
  cautions.append(element('h3', '', 'What still falls below 90%'), element('p', '', 'Short corrupted words can have several plausible sources. A missed exclusion leaves a result in the set; a false exclusion removes an alternative that the fixture intended to keep. Both outcomes are measured with the same matching predicate.'));
  const weak = (report.residualWeakGroups ?? []).filter(x => x.section === 'fresh' && x.split === 'holdout' && x.groupKey === 'byTypo' && x.queries >= 20 && ['targetRecall', 'tieAwareTop1', 'intendedExclusion', 'protectedRetention'].includes(x.metric)).sort((a, b) => a.value - b.value);
  cautions.append(makeTable(['Held-out error family', 'Measure', 'Queries', 'Current'], weak.slice(0, 8).map(x => [labelFor(x.group), metricLabels[x.metric], number(x.queries), percent(x.value)])));
  cautions.append(element('p', 'small-note', 'These are overlapping subgroups of the same held-out cases. The complete report includes all groups, including small samples and the 20,000-entry replays.'));
  table.closest('.table-scroll').after(cautions);
  const scale = report.scale?.holdout;
  if (scale?.candidate) {
    const large = element('section', 'challenge-card round2-detail'), before = scale.baseline.summary.combined, after = scale.candidate.summary.combined;
    large.append(element('p', 'eyebrow', '20,000-ENTRY CATALOG · SELECTED HELD-OUT REPLAYS'), element('h3', '', 'The same intent, with more competing values.'), element('p', 'small-note', `${number(after.cases)} selected cases. Broad queries can match valid background rows; a planted source falling down the ranking is not automatically an irrelevant result.`));
    large.append(makeTable(['Measure', 'Before', 'Current'], ['targetRecall', 'tieAwareTop1', 'intendedExclusion', 'protectedRetention', 'noAnswerRejection'].map(key => [metricLabels[key], percent(before[key]), percent(after[key])])));
    cautions.after(large);
  }
  const breakdown = $('quality-breakdown-content'); breakdown.replaceChildren();
  for (const [key, title] of [['byCohort', 'Fresh held-out cohorts'], ['byCategory', 'Fresh held-out categories'], ['byTypo', 'Fresh held-out error families'], ['byLanguage', 'Small authored vocabulary pools']]) {
    breakdown.append(element('h3', 'breakdown-title', title), element('p', 'small-note', 'Each cell shows before → current. Source first shares credit across equal-score ties.'));
    if (key === 'byLanguage') breakdown.append(element('p', 'small-note', 'These small Latin-script pools test different spellings and accents. Their percentages are not representative language-wide accuracy.'));
    const rows = Object.entries(pair.candidate[key] ?? {}).map(([name, after]) => { const before = pair.baseline[key]?.[name] ?? {}; return [labelFor(name), number(after.cases), ...['targetRecall', 'tieAwareTop1', 'intendedExclusion', 'protectedRetention'].map(metric => `${percent(before[metric])} → ${percent(after[metric])}`)]; });
    breakdown.append(makeTable(['Group', 'Cases', 'Source recovered', 'Source first · ties', 'Exclusions applied', 'Alternatives kept'], rows));
  }
  breakdown.append(element('h3', 'breakdown-title', 'Development and earlier regression evidence'), element('p', 'small-note', 'Fresh development guided selection. All previous test cases—including the previous holdout—are now regression evidence. They are not new independent held-out tests.'));
  const rows = [];
  for (const [label, set] of [['Fresh development', report.fresh.development.candidate?.summary?.combined], ['Fresh held out', current]]) if (set) rows.push([label, number(set.cases), percent(set.targetRecall), percent(set.top1), percent(set.protectedRetention)]);
  for (const [name, set] of Object.entries(report.regressions ?? {})) { const result = set.candidate; if (!result) continue; const large = name.startsWith('large'); const main = large ? result.summary : result.summary?.combined, hard = large ? result.challengeSummary : result.challengeSummary?.combined; for (const [part, values] of [['main', main], ['challenge', hard]]) if (values) rows.push([`${labelFor(name.replace(/([A-Z])/g, '-$1').toLowerCase())} · ${part}`, number(values.count), percent(values.targetRecall), percent(values.top1), percent(values.protectedRetention)]); }
  breakdown.append(makeTable(['Evidence group', 'Cases', 'Source recovered', 'Source first', 'Alternatives kept'], rows));
  const declines = (report.strongGroupDeclines ?? []).filter(x => x.section === 'fresh' && x.split === 'holdout' && ['byCohort', 'byKind'].includes(x.groupKey));
  const failureBox = $('quality-failures-content'); failureBox.replaceChildren();
  if (declines.length) { failureBox.append(element('h3', 'breakdown-title', 'Previously strong groups that decreased'), element('p', '', 'An overall improvement can hide a loss within a stronger group. These held-out declines are included explicitly.'));
    failureBox.append(makeTable(['Group', 'Measure', 'Before', 'Current', 'Change'], declines.map(x => [labelFor(x.group), metricLabels[x.metric] ?? x.metric, percent(x.before), percent(x.after), delta(x.before, x.after)])));
  }
  const examples = element('div'); failureBox.append(element('h3', 'breakdown-title', 'Concrete held-out failures'), examples);
  let loaded = false;
  $('quality-failures').ontoggle = async () => {
    if (!$('quality-failures').open || loaded) return; loaded = true;
    examples.append(element('p', '', 'Loading the selected model’s held-out examples…'));
    try {
      const response = await fetch(`./${pair.candidate.file}`); if (!response.ok) throw new Error('Unavailable'); const raw = await response.json(); examples.replaceChildren();
      for (const failure of (raw.failures ?? []).slice(0, 12)) { const card = element('article', 'failure-card'); card.append(element('strong', '', [labelFor(failure.category ?? failure.cohort ?? ''), labelFor(failure.typo ?? failure.kind ?? '')].filter(Boolean).join(' · ')), element('code', '', failure.query ?? ''));
        if (failure.target) card.append(element('p', '', `Authored source: ${failure.target}${failure.mutated ? ` · typed: ${failure.mutated}` : ''}`));
        const failed = []; if (failure.blockedIds?.length && failure.blockedIds.some(id => failure.returnedIds?.includes(id))) failed.push('An intended exclusion remained.'); if (failure.protectedIds?.length && failure.protectedIds.some(id => !failure.returnedIds?.includes(id))) failed.push('A protected alternative was removed.'); if (failure.expectedIds?.length && failure.expectedIds.some(id => !failure.returnedIds?.includes(id))) failed.push('An authored source was not recovered.');
        card.append(element('p', '', failed.join(' ') || 'Recovery or ranking did not fully agree with the authored source intent.')); examples.append(card); }
      examples.append(element('p', 'small-note', `${number(raw.failures?.length)} cases with at least one incomplete intent metric. The first 12 are shown. These are authored expectations, not observed user judgments.`));
    } catch { examples.replaceChildren(element('p', '', 'Examples could not load. The raw selected-model report is included in the source download.')); }
  };
  $('quality-method').textContent = `${number(report.counts?.freshAuthoredCases)} fresh cases + ${number(report.counts?.priorAuthoredRegressionCases)} earlier regression cases. ${contract ? `${number(contract.passed)} / ${number(contract.count)} rule checks passed. ` : ''}Shared mutation templates and vocabulary families mean these are not independent user observations. Large-catalog runs replay cases; they do not increase the authored-case count.`;
  const links = element('p', 'round2-archives');
  for (const [label, href] of [['Round 2 protocol', './studies/round2/PROTOCOL.md'], ['Frozen model', './studies/round2/model-freeze.json'], ['Round 1 archive', './studies/evaluation.json']]) { const link = element('a', 'text-link', label); link.href = href; link.target = '_blank'; link.rel = 'noopener'; links.append(link); }
  breakdown.append(links);
}
function renderQualityRound3(report) {
  const pair = report.fresh?.holdout;
  const current = pair?.candidate?.summary?.combined, previous = pair?.baseline?.summary?.combined;
  if (!current || !previous) throw new Error('The Round 3 held-out report is incomplete.');
  const comparison = pair.comparison ?? {}, gates = comparison.gates ?? {};
  const gateValue = (phase, name) => {
    const value = pair[phase]?.decision?.gates?.[name];
    return typeof value === 'number' ? value : value?.value ?? gates[name]?.[phase === 'baseline' ? 'before' : 'after'];
  };
  const percent = value => Number.isFinite(value) ? `${(100 * value).toFixed(2)}%` : '—';
  const change = (before, after) => Number.isFinite(before) && Number.isFinite(after) ? `${after >= before ? '+' : '−'}${Math.abs((after - before) * 100).toFixed(3)} pp` : '—';
  const label = key => ({ core: 'Core · exact and ordinary typos', extended: 'Extended · more complex input', stress: 'Stress · heavily damaged input', words: 'Similar words', names: 'Names', addresses: 'Addresses', phones: 'Phone numbers', emails: 'Email addresses', urls: 'URLs', files: 'File paths', amounts: 'Amounts', codes: 'Exact codes', targetRecall: 'Authored sources recovered', sourceTop1: 'Authored source first', sourceTieCredit: 'Authored source first · ties shared', acceptableTieCredit: 'Acceptable top choice · ties shared', acceptableAvailability: 'An acceptable top choice available', intendedExclusion: 'Intended exclusions applied', protectedRetention: 'Authored alternatives retained', identifiableProtectedRetention: 'Identifiable alternatives retained', noAnswerRejection: 'Absent values rejected' }[key] ?? String(key).replaceAll('-', ' '));
  const makeTable = (headings, rows) => {
    const box = element('div', 'table-scroll'), table = element('table', 'data-table'), head = element('thead'), heading = element('tr'), body = element('tbody');
    for (const text of headings) heading.append(element('th', '', text)); head.append(heading);
    for (const cells of rows) { const row = element('tr'); for (const text of cells) row.append(element('td', '', text)); body.append(row); }
    table.append(head, body); box.append(table); return box;
  };
  const profile = comparison.profiles ?? {};
  document.querySelectorAll('.retrieval-cautions,.challenge-card,.hard-not-card,.improvement-card,.round2-detail,.round3-detail').forEach(node => node.remove());
  $('quality-source').textContent = `Round 3 · ${number(current.cases)} held-out cases · ${number(report.counts?.freshAuthoredCases)} fresh authored cases in total`;
  $('quality-download').href = './studies/round3/evaluation.json';
  $('quality-footer-download').href = './studies/round3/evaluation.json';
  const metrics = [
    ['Core source recovery', percent(gateValue('candidate', 'coreRecovery')), `Before ${percent(gateValue('baseline', 'coreRecovery'))} · ${number(gates.coreRecovery?.queries)} queries`],
    ['Identifiable alternatives kept', percent(gateValue('candidate', 'identifiableProtectedRetention')), `Before ${percent(gateValue('baseline', 'identifiableProtectedRetention'))} · ${number(gates.identifiableProtectedRetention?.queries)} queries across all tiers`],
    ['Core acceptable first choice', percent(gateValue('candidate', 'coreRanking')), `Before ${percent(gateValue('baseline', 'coreRanking'))} · ${number(gates.coreRanking?.queries)} complete-label queries; ties share credit`],
    ['Declared cost choices improved', Number.isFinite(profile.improved) ? `${number(profile.improved)} / ${number(profile.count)}` : '—', `${number(profile.unchanged)} unchanged · ${number(profile.worsened)} worse`],
  ];
  $('quality-metrics').replaceChildren(...metrics.map(([title, value, note], index) => { const card = element('div', index === 3 ? 'metric metric-profile' : 'metric'); card.append(element('span', '', title), element('strong', '', value), element('small', '', note)); return card; }));
  const decision = element('section', 'priority-decision round3-detail');
  const passed = comparison.acceptance?.pass;
  decision.append(element('span', `decision-badge${passed === false ? ' caution' : ''}`, passed === true ? 'Predeclared checks passed' : passed === false ? 'Review the trade-offs' : 'Measured comparison'), element('h3', '', 'Protect the everyday search first.'), element('p', '', 'Exact matches, ordinary typo recovery, and identifiable alternatives must hold up before a gain on badly damaged input can justify a change. The three percentages above give categories and families equal weight.'));
  const bands = element('div', 'priority-bands');
  for (const [title, description] of [['Required rules', 'Exact fields, eligible rows, query grammar, and equivalent engines must obey the API.'], ['Core experience', 'Recover ordinary input, put plausible choices first, and avoid hiding identifiable alternatives.'], ['Difficult cases', 'Measure multiple errors and ambiguous short words without letting a large gain conceal a core loss.']]) { const band = element('div'); band.append(element('strong', '', title), element('p', '', description)); bands.append(band); }
  decision.append(bands, element('p', 'small-note', `Recorded quality uses cutoff ${report.selectedModel?.options?.threshold ?? 0.53}; changing the live cutoff does not rerun this study. These priorities and relative costs are engineering choices, not estimates of how often people type each error. The complete policy and every failed experiment remain available below.`));
  $('quality-metrics').after(decision);
  const table = $('quality-table'); table.replaceChildren();
  table.closest('table').querySelector('thead tr').replaceChildren(...['Required held-out check', 'Queries', 'Before', 'Current', 'Change', 'Decision'].map(text => element('th', '', text)));
  $('quality-cohort-heading').textContent = 'Core protections, checked before a total score';
  for (const [key, title] of [['contractErrors', 'Contract, exact-input and literal errors'], ['plainParity', 'Plain-query function parity errors'], ['coreRecovery', 'Core source recovery'], ['coreRanking', 'Core acceptable first choice'], ['identifiableProtectedRetention', 'Identifiable alternatives retained']]) {
    const before = gateValue('baseline', key), after = gateValue('candidate', key), gate = gates[key], errors = key === 'contractErrors' || key === 'plainParity';
    const pass = gate?.pass ?? (Number.isFinite(after) && Number.isFinite(before) ? errors ? after === 0 : after >= before - 1e-12 : null);
    const row = element('tr');
    for (const text of [title, number(gate?.queries), errors ? number(before) : percent(before), errors ? number(after) : percent(after), errors ? (Number.isFinite(after) && Number.isFinite(before) ? `${after - before}` : '—') : change(before, after), pass === true ? 'Passed' : pass === false ? 'Failed' : '—']) row.append(element('td', '', text));
    table.append(row);
  }
  const costs = element('section', 'priority-costs round3-detail');
  costs.append(element('h3', '', 'Would the decision change with different priorities?'), element('p', '', `${number(profile.count)} predeclared cost choices: ${number(profile.improved)} improve, ${number(profile.unchanged)} are unchanged, and ${number(profile.worsened)} worsen. A false exclusion is assigned 4–8 times the cost of a missed exclusion. Difficult stress cases receive zero, quarter, or half the core weight.`), element('p', 'small-note', 'This primary comparison includes every authored protected alternative, including ambiguous ones. That is conditional on the source used to generate each query. It is not an objective relevance label for an unknown user. A single positive/negative matching rule is used throughout.'));
  if (Number.isFinite(profile.minDelta) && Number.isFinite(profile.maxDelta)) costs.append(element('p', 'small-note', `Weighted loss change: ${profile.minDelta.toFixed(6)} to ${profile.maxDelta.toFixed(6)} units; lower is better. These are ${number(profile.count)} cost choices applied to the same outcomes, not independent experiments or an accuracy percentage.`));
  if (Number.isFinite(comparison.membershipChanges)) costs.append(element('p', 'small-note', `${number(comparison.membershipChanges)} held-out queries changed their returned match set. Ranking changes are measured separately; preserving membership also preserves the measured recovery and exclusion decisions.`));
  table.closest('.table-scroll').after(costs);
  const tiers = element('section', 'round3-detail priority-tiers');
  tiers.append(element('h3', '', 'Results by importance'), element('p', 'small-note', 'Before → current, averaged per applicable query; n is that metric’s query count. Acceptable-first-choice results use only the complete-label subset, including the small stress subset. These descriptive rates differ from the category-balanced checks above. Stress intent remains conditional.'));
  tiers.append(makeTable(['Priority tier', 'Cases', 'Source recovered', 'Acceptable first choice', 'Exclusions applied', 'Alternatives kept'], ['core', 'extended', 'stress'].map(tier => { const before = pair.baseline.byPriority?.[tier] ?? {}, after = pair.candidate.byPriority?.[tier] ?? {}; return [label(tier), number(after.qualityCases ?? after.cases), ...['targetRecall', 'acceptableTieCredit', 'intendedExclusion', 'protectedRetention'].map(key => `${percent(before[key])} → ${percent(after[key])} · n=${number(after[key + 'Queries'])}`)]; })));
  costs.after(tiers);
  const diagnostics = element('section', 'retrieval-cautions round3-detail');
  diagnostics.append(element('h3', '', 'Keep ambiguity visible'), element('p', '', 'An authored source is one possible explanation of a typo. For fully labeled small catalogs, all plausible top choices receive credit. Large-catalog source ranking and uncertain exclusions are diagnostics; they do not prove which result a person wanted.'));
  diagnostics.append(makeTable(['All held-out tasks · descriptive', 'Queries', 'Before', 'Current'], ['targetRecall', 'acceptableAvailability', 'acceptableTieCredit', 'sourceTieCredit', 'intendedExclusion', 'protectedRetention', 'noAnswerRejection'].map(key => [label(key), number(current[key + 'Queries']), percent(previous[key]), percent(current[key])])));
  const scaleRanking = report.scale?.holdout?.comparison?.summary?.sourceTop1;
  if (scaleRanking?.worsenedCases) diagnostics.append(element('p', '', `The 20,000-entry replay also has trade-offs: ${number(scaleRanking.improvedCases)} queries gained authored-source first place and ${number(scaleRanking.worsenedCases)} lost it. Their source-only labels do not identify every acceptable background result. The losses remain reported; no match-set change is hidden by this ranking average.`));
  tiers.after(diagnostics);
  const breakdown = $('quality-breakdown-content'); breakdown.replaceChildren();
  for (const [key, title] of [['byCategory', 'Held-out categories'], ['byTypo', 'Held-out error families'], ['byLanguage', 'Authored Latin-script vocabulary pools']]) {
    breakdown.append(element('h3', 'breakdown-title', title));
    if (key === 'byLanguage') breakdown.append(element('p', 'small-note', 'Small vocabulary pools test spelling and accents; they are not estimates of language-wide performance.'));
    breakdown.append(makeTable(['Group', 'Cases', 'Source recovered', 'Acceptable first choice', 'Alternatives kept'], Object.entries(pair.candidate[key] ?? {}).map(([name, after]) => { const before = pair.baseline[key]?.[name] ?? {}; return [label(name), number(after.qualityCases ?? after.cases), ...['targetRecall', 'acceptableTieCredit', 'protectedRetention'].map(metric => `${percent(before[metric])} → ${percent(after[metric])} · n=${number(after[metric + 'Queries'])}`)]; })));
  }
  const large = report.scale?.holdout;
  if (large?.candidate?.summary?.combined) {
    const before = large.baseline.summary.combined, after = large.candidate.summary.combined;
    breakdown.append(element('h3', 'breakdown-title', '20,000-entry replay'), element('p', 'small-note', 'Selected queries are replayed against a larger catalog. These replays add competing values, not new independent user cases. Source-only ranking is diagnostic.'));
    breakdown.append(makeTable(['Measure', 'Before', 'Current'], ['targetRecall', 'sourceTieCredit', 'intendedExclusion', 'protectedRetention'].map(key => [label(key), percent(before[key]), percent(after[key])])));
  }
  if (report.experiments?.length) {
    breakdown.append(element('h3', 'breakdown-title', 'Development experiments, including rejected changes'), element('p', 'small-note', 'Selection used development outcomes. Rejected changes are retained to show where extra specificity would have cost recovery.'));
    const experimentLabel = experiment => ({ candidate3: 'Preserve literal-match placement', 'candidate3-c1.05': 'Placement + 5% stronger competition', 'candidate3-c1.1': 'Placement + 10% stronger competition' }[experiment.label] ?? experiment.label ?? experiment.name);
    breakdown.append(makeTable(['Experiment', 'Outcome', 'Reason'], report.experiments.map(experiment => { const failed = Object.entries(experiment.gates ?? {}).filter(([, value]) => value.pass === false).map(([key]) => ({ coreRecovery: 'Core recovery decreased', coreRanking: 'Core ranking decreased', identifiableProtectedRetention: 'Identifiable protection decreased', contractErrors: 'A required contract failed' }[key] ?? key)); if (experiment.profileRange?.worsened) failed.push(`${number(experiment.profileRange.worsened)} cost choices worsened`); return [experimentLabel(experiment), experiment.accepted === true ? 'Accepted' : experiment.accepted === false ? 'Rejected' : experiment.acceptance?.pass ? 'Passed selection checks' : 'See report', experiment.reason ?? experiment.acceptance?.reason ?? (failed.join('; ') || 'All gates passed; no declared cost choice worsened.')]; })));
  }
  const links = element('p', 'round2-archives');
  for (const [title, href] of [['Decision policy', './docs/ROUND3-PRIORITIES.md'], ['Frozen fixtures', './studies/round3/fixture-manifest.json'], ['Frozen model', './studies/round3/model-freeze.json'], ['Round 2 archive', './studies/round2/evaluation.json'], ['Round 1 archive', './studies/evaluation.json']]) { const link = element('a', 'text-link', title); link.href = href; link.target = '_blank'; link.rel = 'noopener'; links.append(link); }
  breakdown.append(links);
  const failures = $('quality-failures-content'); failures.replaceChildren(); $('quality-failures').ontoggle = null;
  const regressions = comparison.familyRegressions ?? [];
  failures.append(element('h3', 'breakdown-title', 'Small-catalog family regressions'), element('p', '', regressions.length ? 'These losses are shown even if other improvements make the aggregate pass.' : 'No family-level declines were reported in the small-catalog held-out comparison. This does not mean every query is solved.'));
  if (regressions.length) failures.append(makeTable(['Family', 'Measure', 'Before', 'Current', 'Change'], regressions.map(row => [row.family ?? row.group, label(row.metric), percent(row.before), percent(row.after), change(row.before, row.after)])));
  if (scaleRanking?.worsenedCases) {
    const box = element('article', 'failure-card');
    box.append(element('strong', '', 'Large-catalog source-order losses'), element('p', '', `${number(scaleRanking.worsenedCases)} of ${number(scaleRanking.queries)} source-labeled positive queries lost first place; ${number(scaleRanking.improvedCases)} improved. These broad queries can also match plausible background rows, so the planted source is not a complete relevance label.`));
    const scaleLink = element('a', 'text-link', 'Inspect every changed large-catalog query'); scaleLink.href = `./${report.scale.holdout.comparison.file}`; scaleLink.target = '_blank'; scaleLink.rel = 'noopener'; box.append(scaleLink); failures.append(box);
  }
  const examples = pair.candidate.failures ?? [];
  failures.append(element('h3', 'breakdown-title', 'Remaining difficult queries'));
  for (const example of examples.slice(0, 12)) { const card = element('article', 'failure-card'); card.append(element('strong', '', [label(example.category ?? ''), label(example.typo ?? ''), example.priority ? label(example.priority) : ''].filter(Boolean).join(' · ')), element('code', '', example.query ?? ''), element('p', '', example.target ? `Authored source: ${example.target}. ${example.protectedLabel === 'ambiguous' || example.rankingLabel === 'ambiguous' ? 'Intent is ambiguous under the declared model.' : 'Recovery or ordering did not fully satisfy the authored task.'}` : 'The full report includes the expected and returned IDs.')); failures.append(card); }
  failures.append(element('p', 'small-note', examples.length ? `${number(pair.candidate.failureCount ?? examples.length)} cases have an incomplete authored metric; the first 12 are shown. Source-only failures are not automatic evidence of bad human relevance.` : 'Per-case expected and returned IDs are available in the full evaluation files.'));
  $('quality-method').textContent = `${number(report.counts?.freshAuthoredCases)} fresh authored cases: ${number(report.counts?.freshQualityCases)} quality tasks and ${number(report.counts?.freshContractCases)} contract tasks. Another ${number(report.counts?.priorAuthoredRegressionCases)} earlier cases are regression evidence; ${number(report.counts?.largeReplayedCases)} large-catalog replays are not new cases. Fresh labels and priorities were frozen before scoring. Shared templates do not count as independent user observations.`;
}
async function loadEvidence() {
  const fetchReport = async paths => { for (const path of paths) { try { const response = await fetch(path); if (response.ok) return { report: await response.json(), path }; } catch { /* Try the explicitly labeled archive. */ } } throw new Error('Not available'); };
  const [quality, speed] = await Promise.allSettled([
    fetchReport(['./studies/round3/evaluation-ui.json', './studies/round3/evaluation.json', './studies/round2/evaluation.json', './studies/evaluation.json']),
    fetchReport(['./studies/round3/performance-ui.json', './studies/round3/performance.json', './studies/round2/performance.json', './studies/performance.json']),
  ]);
  if (quality.status === 'fulfilled') { const { report, path } = quality.value; if (report.version === 3 && report.fresh) renderQualityRound3(report); else if (report.version === 2 && report.fresh) { renderQualityRound2(report); $('quality-source').textContent = `Round 2 archive · ${$('quality-source').textContent.replace(/^Round 2 · /, '')}`; } else { renderQuality(report); $('quality-source').textContent = `Round 1 archive · ${$('quality-source').textContent}`; } const fullPath = report.version === 3 ? './studies/round3/evaluation.json' : path; $('quality-download').href = fullPath; $('quality-footer-download').href = fullPath; } else { $('quality-source').textContent = 'Recorded evaluation not available'; $('quality-table').innerHTML = '<tr><td colspan="5" class="muted">The published evaluation has not loaded. You can still explore searches and measure performance locally.</td></tr>'; }
  if (speed.status === 'fulfilled') {
    const report = speed.value.report;
    const entries = report.benchmarks ?? report.measurements ?? (Array.isArray(report) ? report : report.modes ? [report] : []);
    addMeasurements(entries.map(entry => ({ ...entry,
      rawDownload: report.presentationOnly && report.sourceReport ? `./${report.sourceReport}` : undefined,
      comparison: report.beforeAfter?.find(item => item.layout === entry.layout && item.size === entry.size && item.memory === (typeof entry.memory === 'string' ? entry.memory : entry.memoryMode ?? entry.memory?.mode)),
      comparisonNote: report.comparisonNote,
      runtimeDecision: report.runtimeDecision,
      environment: entry.environment ?? { runtime: report.runtime, platform: report.platform, measuredAt: report.date },
      protocol: entry.protocol ?? { queries: entry.queryCount, rounds: entry.rounds, clock: report.clock, included: report.timing, memoryAccounting: report.memory },
    })), `${speed.value.path.includes('/round3/') ? 'Round 3 recorded study' : speed.value.path.includes('/round2/') ? 'Round 2 performance archive' : 'Round 1 performance archive'}${report.runtime ? ` · Node ${report.runtime}` : ''}`);
  }
}
function runBenchmark() {
  if (state.benchmark) return;
  const worker = new Worker(new URL('./ui-worker.js', import.meta.url), { type: 'module' }); state.benchmark = worker;
  $('run-performance').disabled = true; $('benchmark-progress').hidden = false; $('benchmark-error').hidden = true; $('benchmark-progress-bar').value = 0; $('benchmark-progress-label').textContent = 'Preparing a separate benchmark catalog…'; setEvidenceTab('speed');
  const cleanup = () => { worker.terminate(); if (state.benchmark === worker) state.benchmark = null; $('run-performance').disabled = false; $('benchmark-progress').hidden = true; };
  worker.onmessage = event => {
    const message = event.data;
    if (message.type === 'progress') { $('benchmark-progress-label').textContent = message.message; $('benchmark-progress-bar').value = message.progress; }
    else if (message.type === 'done') { addMeasurements([{ ...message.measurement, source: `This device · ${new Date().toLocaleTimeString()}` }], 'This device'); cleanup(); toast('Measured all three modes. Raw samples are ready to download.'); }
    else if (message.type === 'error') { $('benchmark-error').textContent = message.message; $('benchmark-error').hidden = false; cleanup(); }
  };
  worker.onerror = event => { $('benchmark-error').textContent = event.message || 'The benchmark worker failed.'; $('benchmark-error').hidden = false; cleanup(); };
  worker.postMessage({ type: 'benchmark', config: config(), threshold: queryOptions().threshold, rounds: 3 });
}
for (const category of categories) { const option = element('option', '', category.label); option.value = category.id; if (category.id === 'products') $('category').replaceChildren(option); else $('category').append(option); }
const mobile = matchMedia('(max-width: 900px)');
const library = $('library');
function fitLibrary() { library.open = !mobile.matches; }
fitLibrary();
mobile.addEventListener('change', fitLibrary);
$('examples-link').addEventListener('click', event => {
  event.preventDefault();
  library.open = true;
  $('example-filter').focus();
});

let selected = scenarios[0];
function showSelection(scenario) {
  selected = scenario;
  const title = scenario?.label ?? 'Custom query';
  $('selected-title').textContent = title;
  $('mobile-selection').textContent = 'Choose an example · ' + title;
  $('scenario-note').textContent = scenario?.description ?? '';
  for (const button of $('examples').querySelectorAll('[data-scenario]')) {
    button.setAttribute('aria-current', String(scenarios[Number(button.dataset.scenario)] === selected));
  }
}
function applyExample(scenario, resetCatalog = false) {
  const previous = config();
  $('query').value = scenario.query;
  $('literal-input').checked = false;
  $('layout').value = scenario.layout;
  $('category').value = scenario.category;
  setMode(scenario.mode, false);
  showSelection(scenario);
  if (mobile.matches) library.open = false;
  if (resetCatalog || previous.layout !== scenario.layout || previous.category !== scenario.category) loadCatalog();
  else scheduleSearch();
}
function filterExamples() {
  const text = $('example-filter').value.toLowerCase().trim();
  const mode = $('example-mode').value;
  const list = $('examples');
  list.replaceChildren();
  let count = 0;
  for (const [key, label] of [['combined', 'Combined search'], ['logical', 'Logical search'], ['nearfind', 'Fuzzy search']]) {
    if (mode !== 'all' && mode !== key) continue;
    const matches = scenarios.filter(s => s.mode === key && (s.label + ' ' + s.query).toLowerCase().includes(text));
    if (!matches.length) continue;
    list.append(element('span', 'list-group', label));
    for (const scenario of matches) {
      const button = element('button', '', scenario.label);
      button.type = 'button';
      button.dataset.scenario = String(scenarios.indexOf(scenario));
      button.title = scenario.query;
      button.setAttribute('aria-current', String(scenario === selected));
      const arrow = element('span', '', '›');
      arrow.setAttribute('aria-hidden', 'true');
      button.append(arrow);
      button.addEventListener('click', () => applyExample(scenario));
      list.append(button);
    }
    count += matches.length;
  }
  $('example-count').textContent = count + (count === 1 ? ' example' : ' examples');
  $('no-examples').hidden = count !== 0;
}
$('example-filter').addEventListener('input', filterExamples);
$('example-mode').addEventListener('change', filterExamples);
filterExamples();
showSelection(selected);
for (const button of document.querySelectorAll('[data-memory]')) {
  button.addEventListener('click', () => {
    if ($('memory').value === button.dataset.memory) return;
    $('memory').value = button.dataset.memory;
    loadCatalog();
  });
}
$('reset-demo').addEventListener('click', () => {
  $('size').value = '500';
  $('memory').value = 'fast';
  $('scope').value = 'all';
  $('threshold').value = '0.53';
  $('example-filter').value = '';
  $('example-mode').value = 'all';
  filterExamples();
  applyExample(scenarios[0], true);
});
for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => { if (selected?.mode !== button.dataset.mode) showSelection(null); setMode(button.dataset.mode); });
for (const id of ['layout', 'category', 'size', 'memory']) $(id).addEventListener('change', loadCatalog);
$('query').addEventListener('input', () => { showSelection(null); scheduleSearch(); });
$('query').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); scheduler.flush(); scheduleSearch(); } });
for (const id of ['scope', 'literal-input']) $(id).addEventListener('change', scheduleSearch);
$('threshold').addEventListener('change', () => { const value = Number($('threshold').value); if (!Number.isFinite(value) || value < 0 || value > 1) { $('threshold').value = '.53'; toast('The similarity cutoff must be between 0 and 1.'); } scheduleSearch(); });
$('clear-query').addEventListener('click', () => { $('query').value = ''; showSelection(null); $('query').focus(); scheduleSearch(); });
$('previous-page').addEventListener('click', () => changePage(state.page - 1)); $('next-page').addEventListener('click', () => changePage(state.page + 1)); $('page-number').addEventListener('change', () => changePage(Number($('page-number').value) || 1));
$('export-results').addEventListener('click', () => download({ ...state.result, matches: state.matches.map(match => ({ ...match, item: match.item ?? state.resultCatalog?.items[match.index] })), catalog: state.resultConfiguration }, 'search-results.json'));
$('quality-tab').addEventListener('click', () => setEvidenceTab('quality')); $('speed-tab').addEventListener('click', () => setEvidenceTab('speed'));
for (const id of ['quality-tab', 'speed-tab']) $(id).addEventListener('keydown', event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); const next = id === 'quality-tab' ? 'speed' : 'quality'; setEvidenceTab(next); $(`${next}-tab`).focus(); } });
$('measurement').addEventListener('change', () => drawMeasurement(Number($('measurement').value)));
$('download-performance').addEventListener('click', () => { const measurement = state.measurements[Number($('measurement').value)]; if (measurement?.rawDownload) { const anchor = element('a'); anchor.href = measurement.rawDownload; anchor.download = 'search-performance.json'; anchor.click(); } else download(measurement, 'search-performance.json'); });
$('run-performance').addEventListener('click', runBenchmark);
$('cancel-benchmark').addEventListener('click', () => { state.benchmark?.terminate(); state.benchmark = null; $('run-performance').disabled = false; $('benchmark-progress').hidden = true; toast('Stopped this performance check.'); });
$('refresh-catalog').addEventListener('click', async () => { const client = state.client, generation = state.generation; if (!client?.ready || !state.sourceConfig) return; $('refresh-catalog').disabled = true; $('refresh-note').textContent = 'Preparing a fresh snapshot. The current snapshot stays searchable.'; try { const refreshed = await client.refresh(async ({ signal }) => { if (signal.aborted) throw new DOMException('Refresh cancelled', 'AbortError'); return buildCatalog(state.sourceConfig).items; }); if (client !== state.client || generation !== state.generation) return; $('prepare-duration').textContent = ms(refreshed.metadata?.preparationMs ?? refreshed.timing?.indexPrepareMs); renderMemory(refreshed.metadata); state.latestKey = ''; scheduler.invalidate(); scheduleSearch(); $('refresh-note').textContent = `Snapshot ${refreshed.revision} ready. The replacement became searchable atomically.`; toast('Catalog refreshed. The new snapshot is ready.'); } catch (error) { if (error?.name !== 'AbortError') toast(`Refresh failed: ${error.message}`); } finally { if (client === state.client) $('refresh-catalog').disabled = false; } });
window.addEventListener('pagehide', () => { scheduler.cancel(); state.client?.dispose(); state.staging?.dispose(); state.benchmark?.terminate(); });
setMode('combined', false); inspectInput(); loadCatalog(); loadEvidence();
