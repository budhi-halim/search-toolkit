import fs from 'node:fs/promises';
import { createSearch } from '../src/index.js';
import { allCases, TOTAL_CASES } from '../tests/legacy-fixtures/cases.js';
import { prepareReference, expandReference, searchReference } from '../tests/legacy-fixtures/reference.js';

const wasmBytes = await fs.readFile(new URL('../prebuilt/search.wasm', import.meta.url));
const failures = [], families = new Map();
let total = 0, passed = 0, lastData = null, index = null, reference = null;
const started = performance.now();
for (const c of allCases()) {
  if (lastData !== c.data) {
    index?.dispose();
    index = await createSearch(c.data, { ...c.prepare, wasmBytes });
    reference = prepareReference(c.data, c.prepare);
    lastData = c.data;
  }
  const result = index.logical(c.query, { ...c.options, filter: c.filter });
  const expected = c.status ? [] : Array.from(c.expected ?? searchReference(reference, expandReference(c.model), c.filter));
  const actual = result.matches.map(match => match.index);
  const ok = result.status === (c.status ?? 'valid') && JSON.stringify(actual) === JSON.stringify(expected) &&
    (!c.diagnosticCode || result.diagnostics.some(d => d.code === c.diagnosticCode));
  total++; passed += Number(ok);
  const f = families.get(c.family) ?? { family: c.family, total: 0, passed: 0 };
  f.total++; f.passed += Number(ok); families.set(c.family, f);
  if (!ok && failures.length < 40) failures.push({ name: c.name, query: c.query, expected, actual, expectedStatus: c.status ?? 'valid', status: result.status, diagnostics: result.diagnostics });
  if (total % 512 === 0) process.stderr.write(`Contract ${total}/${TOTAL_CASES}, failed ${total - passed}\n`);
}
index?.dispose();
const report = { total, passed, failed: total - passed, agreement: passed / total, durationMs: performance.now() - started,
  families: [...families.values()], failures, scope: 'Independent previous phrase-language oracle and authored contract cases; not subjective relevance accuracy.' };
await fs.mkdir(new URL('../studies/release/', import.meta.url), { recursive: true });
await fs.writeFile(new URL('../studies/release/language-contract.json', import.meta.url), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
if (report.failed) process.exitCode = 1;
