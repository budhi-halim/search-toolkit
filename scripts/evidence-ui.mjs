import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value?.[key] !== undefined).map(key => [key, value[key]]));
const metricKeys = ['targetRecall', 'sourceTop1', 'sourceTieCredit', 'acceptableAvailability', 'acceptableTieCredit', 'intendedExclusion', 'protectedRetention', 'identifiableProtectedRetention', 'noAnswerRejection'];
const summaryKeys = ['cases', 'qualityCases', 'contractCases', 'families', ...metricKeys.flatMap(key => [key, key + 'Queries'])];
const summary = value => pick(value, summaryKeys);
const groups = value => Object.fromEntries(Object.entries(value ?? {}).map(([key, item]) => [key, summary(item)]));
const candidate = value => ({
  file: value?.file,
  summary: { combined: summary(value?.summary?.combined) },
  byPriority: groups(value?.byPriority),
  byCategory: groups(value?.byCategory),
  byTypo: groups(value?.byTypo),
  byLanguage: groups(value?.byLanguage),
  decision: { gates: Object.fromEntries(Object.entries(value?.decision?.gates ?? {}).map(([key, item]) => [key, typeof item === 'number' ? item : pick(item, ['value', 'queries', 'families', 'categories'])])) },
  failureCount: value?.failureCount ?? value?.failures?.length ?? 0,
  failures: (value?.failures ?? []).slice(0, 12).map(item => pick(item, ['query', 'target', 'category', 'typo', 'priority', 'protectedLabel', 'rankingLabel'])),
});
const comparison = value => pick(value, ['file', 'summary', 'gates', 'profiles', 'acceptance', 'membershipChanges', 'familyRegressions']);
const pair = value => ({ baseline: candidate(value?.baseline), candidate: candidate(value?.candidate), comparison: comparison(value?.comparison) });

function compactQuality(report) {
  return {
    ...pick(report, ['version', 'date', 'title', 'counts', 'policy', 'selectedModel', 'decision', 'caveats']),
    fresh: { holdout: pair(report.fresh?.holdout) },
    scale: report.scale?.holdout ? { holdout: pair(report.scale.holdout) } : undefined,
    experiments: (report.experiments ?? []).map(item => pick(item, ['label', 'name', 'options', 'accepted', 'gates', 'profileRange', 'reason', 'acceptance', 'failedGates'])),
  };
}

function compactPerformance(value, key = '') {
  // Raw query/sample observations stay in the original report. Summary means,
  // dispersions, preparation, memory, versions and comparison metadata remain.
  if (Array.isArray(value)) return key === 'samples' ? value.length : value.map(item => compactPerformance(item));
  if (!value || typeof value !== 'object') return value;
  const omit = new Set(['observations', 'rawObservations', 'rawSamples', 'samplesMs']);
  return Object.fromEntries(Object.entries(value).filter(([name]) => !omit.has(name)).map(([name, item]) => [name, compactPerformance(item, name)]));
}

const outputs = [];
for (const [name, compact] of [['evaluation', compactQuality], ['performance', compactPerformance]]) {
  const sourceReport = `studies/round3/${name}.json`;
  let bytes;
  try { bytes = await fs.readFile(path.join(root, sourceReport)); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  const report = JSON.parse(bytes), result = {
    ...compact(report),
    presentationOnly: true,
    sourceReport,
    sourceReportSha256: createHash('sha256').update(bytes).digest('hex'),
    presentationNote: 'Small presentation payload. The original report retains complete measurements, labels and observations; all download links point to it.',
  };
  const output = `studies/round3/${name}-ui.json`, payload = JSON.stringify(result) + '\n';
  await fs.writeFile(path.join(root, output), payload);
  outputs.push({ file: output, bytes: Buffer.byteLength(payload), sourceBytes: bytes.length });
}
console.log(JSON.stringify({ evidenceUi: outputs }));
