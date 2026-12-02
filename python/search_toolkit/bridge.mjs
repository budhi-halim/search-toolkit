import readline from 'node:readline';
import { readFile } from 'node:fs/promises';
const root = new URL('./runtime/', import.meta.url);
const { createSearch } = await import(new URL('src/index.js', root));
const wasmBytes = await readFile(new URL('prebuilt/search.wasm', root));
let index;
for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    const message = JSON.parse(line);
    let result;
    if (message.method === 'prepare') {
      const next = await createSearch(message.catalog, { ...message.options, wasmBytes });
      index?.dispose(); index = next; result = index.metadata;
    } else if (message.method === 'close') {
      index?.dispose(); process.stdout.write(JSON.stringify({ ok: true, result: null }) + '\n'); break;
    } else {
      if (!index) throw Object.assign(new Error('Prepare a catalog first'), { code: 'NOT_READY' });
      if (!['fuzzySearch', 'logicalSearch', 'combinedSearch'].includes(message.method)) throw new Error('Unknown search method');
      result = index[message.method](message.query, message.options);
    }
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: { code: error.code ?? 'ENGINE_ERROR', name: error.name, message: error.message } }) + '\n');
  }
}
index?.dispose();
