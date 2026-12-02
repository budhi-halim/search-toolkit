import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseline = process.argv[2];
if (!baseline) throw Error('Usage: node scripts/run-performance-round2.mjs /absolute/round1-checkout');
const dir = path.join(root, 'studies/round2');
const logDir = path.join(root, '.preview/round2-performance-logs');
await fs.mkdir(logDir, { recursive: true });
const plans = [
  { layout:'mixed', size:500, memory:'fast', rounds:3, order:['before','current'] },
  { layout:'mixed', size:20000, memory:'fast', rounds:3, order:['current','before'] },
  { layout:'records', size:500, memory:'fast', rounds:3, order:['before','current'] },
  { layout:'records', size:20000, memory:'fast', rounds:1, order:['current','before'] },
  { layout:'mixed', size:20000, memory:'compact', rounds:3, order:['current','before'] },
];
for (const plan of plans) for (const version of plan.order) {
  const name=`${version==='before'?'before-':''}${plan.memory}-${plan.layout}-${plan.size}`;
  const out=path.join(dir,`benchmark-${name}.json`);
  const cwd=version==='before'?path.resolve(baseline):root;
  const args=['scripts/benchmark.mjs','--layout',plan.layout,'--size',String(plan.size),'--memory',plan.memory,'--rounds',String(plan.rounds),'--out',out];
  if(version==='before'||plan.memory==='compact'||plan.layout==='records'&&plan.size===20000)args.push('--skip-baselines');
  console.log(JSON.stringify({phase:'start',name,at:new Date().toISOString()}));
  const log=await fs.open(path.join(logDir,`${name}.log`),'w');
  try {
    await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,args,{cwd,stdio:['ignore',log.fd,log.fd]});
      child.on('error',reject);
      child.on('exit',code=>code===0?resolve():reject(Error(`Benchmark ${name} exited ${code}`)));
    });
  } finally { await log.close(); }
  const row=JSON.parse(await fs.readFile(out,'utf8')).benchmarks[0];
  console.log(JSON.stringify({phase:'done',name,preparationMs:row.preparationMs,
    modes:row.modes.map(x=>({mode:x.mode,meanMs:x.meanMs,stdMs:x.stdMs})),
    wasmMiB:row.metadata.memory.wasmCommittedBytes/1048576}));
}
await import('./merge-performance-round2.mjs');
