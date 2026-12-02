import fs from 'node:fs/promises';
const dir = new URL('../studies/round2/', import.meta.url);
const specs = [
  ['fast-mixed-500', 500, 'mixed', 'fast'],
  ['fast-mixed-20000', 20000, 'mixed', 'fast'],
  ['fast-records-500', 500, 'records', 'fast'],
  ['fast-records-20000', 20000, 'records', 'fast'],
  ['compact-mixed-20000', 20000, 'mixed', 'compact'],
];
const reports=[], comparisons=[];
for (const [name,size,layout,memory] of specs) {
  const currentFile=`benchmark-${name}.json`, beforeFile=`benchmark-before-${name}.json`;
  const current=JSON.parse(await fs.readFile(new URL(currentFile,dir),'utf8'));
  const before=JSON.parse(await fs.readFile(new URL(beforeFile,dir),'utf8'));
  const afterRow=current.benchmarks[0],beforeRow=before.benchmarks[0];
  for (const [key,value] of Object.entries({size,layout,memory})) {
    if (afterRow[key]!==value || beforeRow[key]!==value) throw Error(`Benchmark cohort mismatch: ${name}/${key}`);
  }
  if (current.sourceHashes['src/catalog.js']!==before.sourceHashes['src/catalog.js']) throw Error('Benchmark catalogs changed');
  reports.push(current);
  comparisons.push({layout,size,memory,beforeFile,afterFile:currentFile,
    beforePreparationMs:beforeRow.preparationMs,afterPreparationMs:afterRow.preparationMs,
    beforeMemoryAfterPreparation:beforeRow.memoryAfterPreparation,afterMemoryAfterPreparation:afterRow.memoryAfterPreparation,
    beforeMemoryAfterWorkload:beforeRow.metadata.memory,afterMemoryAfterWorkload:afterRow.metadata.memory,
    modes:afterRow.modes.map(after=>{
      const old=beforeRow.modes.find(x=>x.mode===after.mode);
      return {mode:after.mode,beforeMeanMs:old.meanMs,beforeStdMs:old.stdMs,afterMeanMs:after.meanMs,afterStdMs:after.stdMs,
        relativeChange:after.meanMs/old.meanMs-1,beforeSamples:old.samples,afterSamples:after.samples,
        beforePlain:old.plain,afterPlain:after.plain,beforeAdvanced:old.advanced,afterAdvanced:after.advanced};
    }),beforeSourceHashes:before.sourceHashes,afterSourceHashes:current.sourceHashes});
}
const first=reports[0];
for(const report of reports)if(JSON.stringify(report.sourceHashes)!==JSON.stringify(first.sourceHashes))throw Error('Current runtime differs between benchmark runs');
const report={...first,version:2,date:new Date().toISOString(),benchmarks:reports.flatMap(r=>r.benchmarks),beforeAfter:comparisons,
  reportTitle:'Round 2: full API search timing, preparation, and measured memory',
  samplingNote:'Normal cohorts: 60 distinct query strings × 3 rounds = 180 calls per mode. The 20,000-record stress cohort: 60 strings × 1 round = 60 calls per mode. Fuse and MiniSearch: the same first 30 ordinary-text queries × 3 rounds = 90 calls each; not measured for the extreme record stress cohort.',
  comparisonNote:'The frozen previous and current versions were rerun sequentially on the same host, without concurrent evaluation jobs. Dataset and query generation are identical. Modes are warmed and interleaved within each run; versions are separate processes, not a randomized paired timing experiment. Mean ± sample SD describes query variation, not a confidence interval or statistical-significance claim. Nearfind treats operator syntax as text; logical/combined interpret it. Use the ordinary-text cohort when comparing aligned query inputs with Fuse/MiniSearch.',
  memoryNote:'WASM committed pages are a high-water allocation. Native live-buffer and retained JS typed-array counters are also recorded. Original catalog objects, JS strings/Maps/objects, temporary allocations, and rendering are outside these counters. Refresh may briefly retain two indexes.',
  sourceReports:specs.flatMap(([name])=>[`benchmark-before-${name}.json`,`benchmark-${name}.json`])};
await fs.writeFile(new URL('performance.json',dir),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({written:'studies/round2/performance.json',rows:report.benchmarks.length}));
