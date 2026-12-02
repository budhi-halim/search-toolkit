/** Assemble the selected model's evidence without changing frozen fixtures. */
import fs from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const root = path.resolve(new URL('..', import.meta.url).pathname);
const folder = path.join(root, 'studies/round2');
const candidateLabel = arg('--candidate-label', 'candidate');
const output = path.resolve(root, arg('--out', 'studies/round2/evaluation.json'));
const allowPartial = args.includes('--allow-partial');
const read = async (file, optional = false) => {
  try { return JSON.parse(await fs.readFile(path.resolve(root, file))); }
  catch (error) { if (optional && error.code === 'ENOENT') return null; throw error; }
};
const manifest = await read('studies/round2/fixture-manifest.json');
const observationFiles = new Set();
function reference(file) {
  observationFiles.add(file.replace(/\.json$/, '.observations.json.gz'));
  return file;
}
function compact(report, file) {
  if (!report) return null;
  return {
    file: reference(file), label: report.label, split: report.split, large: report.large,
    sourceHashes: report.sourceHashes, fixturePayloadHash: report.fixturePayloadHash,
    extraOptions: report.extraOptions, summary: report.summary,
    byCohort: report.byCohort, byCategory: report.byCategory, byKind: report.byKind,
    byTypo: report.byTypo, byLanguage: report.byLanguage, plainParity: report.plainParity,
    ambiguity: { total: report.ambiguity?.total, sampled: report.ambiguity?.sampled },
    failureCount: report.failures?.length,
  };
}
function compactPaired(report, file) {
  if (!report) return null;
  return {
    file, summary: report.summary, byCohort: report.byCohort,
    byCategory: report.byCategory, byKind: report.byKind, byTypo: report.byTypo, byLanguage: report.byLanguage,
    changedCases: report.changes.length, interpretation: report.interpretation,
  };
}
async function freshPair(split, large = false) {
  const stem = `${large ? 'large-' : ''}${split}`;
  const beforeFile = `studies/round2/baseline-${stem}.json`;
  const afterFile = `studies/round2/${candidateLabel}-${stem}.json`;
  const pairedFile = `studies/round2/comparison-${stem}.json`;
  const before = await read(beforeFile, allowPartial), after = await read(afterFile, allowPartial);
  const paired = await read(pairedFile, allowPartial);
  if (before && after && before.fixturePayloadHash !== after.fixturePayloadHash) throw Error(`Fixture mismatch: ${stem}`);
  if (paired && after && JSON.stringify(paired.candidate.sourceHashes) !== JSON.stringify(after.sourceHashes)) throw Error(`Stale paired comparison: ${stem}`);
  return {
    baseline: compact(before, beforeFile), candidate: compact(after, afterFile),
    paired: compactPaired(paired, pairedFile),
  };
}

const fresh = {}, scale = {};
for (const split of ['development', 'holdout']) {
  fresh[split] = await freshPair(split);
  scale[split] = await freshPair(split, true);
}

const regressionSpecs = {
  development: ['studies/evaluation-development.json', 'studies/round2/regression-development.json'],
  previousHoldout: ['studies/evaluation-holdout-final-native.json', 'studies/round2/regression-holdout.json'],
  largeDevelopment: ['studies/evaluation-large-development.json', 'studies/round2/regression-large-development.json'],
  largePreviousHoldout: ['studies/evaluation-large-holdout-final-native.json', 'studies/round2/regression-large-holdout.json'],
};
const metricNames = ['targetRecall', 'top1', 'tieAwareTop1', 'intendedExclusion', 'protectedRetention', 'noAnswerRejection'];
function summaryDelta(before, after) {
  if (!before || !after) return null;
  const comparison = {};
  for (const name of metricNames) {
    if (typeof before[name] !== 'number' || typeof after[name] !== 'number') continue;
    const delta = after[name] - before[name];
    comparison[name] = { before: before[name], after: after[name], delta,
      strongBaselineDecline: before[name] >= .9 && delta < -1e-12,
      fellBelow90: before[name] >= .9 && after[name] < .9 };
  }
  return comparison;
}
function compactRegression(report, file) {
  if (!report) return null;
  return { file: reference(file), split: report.split,
    sourceHashes: { 'prebuilt/search.wasm': report.wasmHash, 'src/vendor/nearfind.js': report.scorerSourceHash, 'src/core.js': report.coreSourceHash },
    fixtureHash: report.fixtureHash, summary: report.summary, challengeSummary: report.challengeSummary,
    byCategory: report.combinedByCategory ?? report.byCategory,
    byKind: report.combinedByKind ?? report.byKind, byTypo: report.combinedByTypo,
    contract: report.contract ? { count: report.contract.count, passed: report.contract.passed, failed: report.contract.failed } : undefined,
    plainParity: report.plainParity ? { count: report.plainParity.count, failed: report.plainParity.failed } : undefined,
    ambiguityCount: report.ambiguity?.count, stressCount: report.stress?.count,
  };
}
const regressions = {};
for (const [name, [beforeFile, afterFile]] of Object.entries(regressionSpecs)) {
  const before = await read(beforeFile), after = await read(afterFile, allowPartial);
  const large = name.startsWith('large');
  if (after && before.fixtureHash !== after.fixtureHash) throw Error(`Old fixture changed: ${name}`);
  const head = report => large ? report?.summary : report?.summary?.combined;
  const hard = report => large ? report?.challengeSummary : report?.challengeSummary?.combined;
  regressions[name] = { baseline: compactRegression(before, beforeFile), candidate: compactRegression(after, afterFile),
    delta: { main: summaryDelta(head(before), head(after)), challenge: summaryDelta(hard(before), hard(after)) } };
}

const selectedReports = [fresh.development, fresh.holdout, scale.development, scale.holdout].map(x => x.candidate).filter(Boolean);
const selectedHashes = selectedReports[0]?.sourceHashes;
if (selectedHashes && selectedReports.some(x => JSON.stringify(x.sourceHashes) !== JSON.stringify(selectedHashes))) {
  throw Error('Selected reports must refer to the same frozen implementation. Re-run only a documented score-preserving replay or select matching report labels.');
}
for (const [name, pair] of Object.entries(regressions)) {
  if (selectedHashes && pair.candidate && Object.entries(pair.candidate.sourceHashes).some(([file, digest]) => digest !== selectedHashes[file])) {
    throw Error(`Selected implementation differs from regression report: ${name}`);
  }
}
const selectionFile = arg('--selection-file', 'studies/round2/model-freeze.json');
const selection = await read(selectionFile, true);
const legacy = await read('studies/legacy-contract.json', true);
const currentContract = regressions.development.candidate?.contract;
const legacyPassed = legacy?.passed ?? legacy?.contract?.passed;
const legacyCount = legacy?.total ?? legacy?.count ?? legacy?.contract?.count;

const residualWeakGroups = [];
const strongGroupDeclines = [];
for (const [section, pairs] of Object.entries({ fresh, scale })) {
  for (const [split, pair] of Object.entries(pairs)) {
    for (const groupKey of ['byCohort', 'byCategory', 'byKind', 'byTypo', 'byLanguage']) {
      for (const [group, values] of Object.entries(pair.candidate?.[groupKey] ?? {})) {
        for (const metric of metricNames) {
          if (typeof values[metric] !== 'number' || values[metric] >= .9) continue;
          const denominator = metric === 'noAnswerRejection' ? values.absentQueries
            : metric === 'intendedExclusion' ? values.exclusionQueries
              : metric === 'protectedRetention' ? values.protectedQueries : values.positiveQueries;
          residualWeakGroups.push({ section, split, groupKey, group, metric, value: values[metric], queries: denominator, families: values.families });
        }
      }
      for (const [group, values] of Object.entries(pair.paired?.[groupKey] ?? {})) {
        for (const [metric, comparison] of Object.entries(values)) {
          if (comparison.strongBaselineDecline) strongGroupDeclines.push({ section, split, groupKey, group, metric, ...comparison });
        }
      }
    }
  }
}
const oldDevelopment = regressions.development.baseline;
const oldHoldout = regressions.previousHoldout.baseline;
const oldCaseCount = oldDevelopment.summary.combined.count + oldDevelopment.challengeSummary.combined.count
  + oldHoldout.summary.combined.count + oldHoldout.challengeSummary.combined.count;
const freshCaseCount = Object.values(manifest.splits).reduce((sum, split) => sum + split.totalCases, 0);
const report = {
  version: 2, date: new Date().toISOString(), status: allowPartial ? 'draft' : 'complete',
  selectedModel: { label: candidateLabel, selectionFile: selection ? selectionFile : null, selection,
    sourceHashes: selectedHashes, extraOptions: selectedReports[0]?.extraOptions },
  protocol: {
    file: 'studies/round2/PROTOCOL.md', fixtureManifest: 'studies/round2/fixture-manifest.json',
    primaryEvidence: 'Fresh held-out families; old holdout is regression evidence after Round 2 development.',
    labels: { targetRecall: 'Authored source recovery', top1: 'Authored source first', tieAwareTop1: 'Source first with fractional tie credit',
      intendedExclusion: 'Intended exclusions applied', protectedRetention: 'Protected alternatives retained', noAnswerRejection: 'Authored absent identities rejected' },
    caveats: [
      'Synthetic, authored source intent is not observed-user relevance or a universal accuracy estimate.',
      'Source recovery, intended exclusions and protected retention are averaged per query; a query can have several authored target IDs. Query counts are denominators, not individual-row counts.',
      'Cases share mutation templates and vocabulary families. They are not independent users or independent natural-language judgments.',
      'Fresh shuffled catalogs and fractional tie credit avoid awarding full credit because an intended source was placed first.',
      'A generic typo can have several equally plausible sources. No scorer can infer missing intent from identical evidence.',
      'The 32 reorder contexts per split reuse contrast vocabulary; family-instance counts do not imply 192 independent language families.',
      'Large-catalog cases are selected replays with distractors, excluded from the count of additional authored cases.',
      'Large negative queries can legitimately match many background rows; exclusion and protected retention are more informative than the planted source position there.',
      'Prior fixture labels and prior reported failures are preserved, including old literal collisions. Fresh ambiguity diagnostics were classified before new outcomes.',
      'Contract passes establish the tested finite query-language cases, not perfect behavior for every possible expression.',
    ],
  },
  counts: { freshAuthoredCases: freshCaseCount, priorAuthoredRegressionCases: oldCaseCount,
    totalAuthoredCases: oldCaseCount + freshCaseCount,
    development: manifest.splits.development, holdout: manifest.splits.holdout,
    freshContrastFamiliesPerSplit: 64, freshIdentityFamiliesPerSplit: 96, reusedReorderContextsPerSplit: 32,
    largeReplays: Object.fromEntries(Object.entries(manifest.splits).map(([split, info]) => [split, info.large.cases])),
  },
  contract: { new: currentContract ?? null, previous: legacyCount ? { count: legacyCount, passed: legacyPassed, failed: legacyCount - legacyPassed } : null,
    aggregate: currentContract && legacyCount ? { count: currentContract.count + legacyCount, passed: currentContract.passed + legacyPassed,
      failed: currentContract.failed + legacyCount - legacyPassed } : null },
  fresh, scale, regressions, residualWeakGroups, strongGroupDeclines,
  rawObservationFiles: [...observationFiles].sort(),
};
if (!Number.isFinite(freshCaseCount)) throw Error('Fixture manifest case count unavailable.');
await fs.writeFile(output, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ output, status: report.status, counts: { fresh: freshCaseCount, prior: oldCaseCount, total: report.counts.totalAuthoredCases },
  contract: report.contract.aggregate, residualWeakGroups: residualWeakGroups.length, strongGroupDeclines: strongGroupDeclines.length }, null, 2));
