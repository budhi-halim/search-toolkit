# Getting started

## Browser

Extract the library ZIP into your application's static files. Keep `src/` next to `prebuilt/`; the default engine URL is `prebuilt/search.wasm`. Serve ES modules as JavaScript and WASM as `application/wasm`. No bundler or global variable is required.

Use a Worker for responsive interactive searches:

```js
import { createSearchClient, createSearchScheduler } from './src/index.js';
const client = createSearchClient({ fields: ['name', 'description'] });
const unsubscribe = client.subscribe(status => {
  document.querySelector('#loading').hidden = status.ready && !status.updating;
});
await client.refresh(async ({ signal }) => {
  const response = await fetch('/api/authorized-catalog', { signal });
  if (!response.ok) throw new Error(`Catalog request failed (${response.status})`);
  return response.json();
}, { scopeKey: 'account-42:permissions-3' });

let latestQuery = '';
const identity = query => client.queryKey(query, { mode: 'combinedSearch' });
const scheduler = createSearchScheduler(async query => {
  const key = identity(query);
  const result = await client.combinedSearch(query);
  if (key !== identity(latestQuery) || result.revision !== client.revision || result.scopeKey !== client.scopeKey) return;
  // Use textContent for catalog text. Render status/diagnostics separately.
  renderResults(result);
}, { key: identity, onError: showError });
input.addEventListener('input', () => {
  latestQuery = input.value;
  scheduler.schedule(latestQuery);
});
// On page/component teardown:
// scheduler.cancel(); unsubscribe(); client.dispose();
```

`input`, `renderResults`, and `showError` are application functions/elements. Include every search-affecting option in a scheduler key, including filter revision and threshold, or invalidate it after those options change. The scheduler keeps one active call and one newest pending input. It is not a result cache.

## Node.js

From the project directory in Bash or PowerShell, save this as `example.mjs`, then run `node example.mjs`:

```js
import { readFile } from 'node:fs/promises';
import { createSearch } from './src/index.js';
const wasmBytes = await readFile(new URL('./prebuilt/search.wasm', import.meta.url));
const search = await createSearch(['cheese seasoning', 'bbq seasoning'], { wasmBytes });
try {
  console.log(search.combinedSearch('(cheees OR bbq) seasoning'));
} finally {
  search.dispose();
}
```

Direct searches occupy their calling thread. Put large workloads in worker threads or a process pool. Creating a Promise around a synchronous search does not make it nonblocking.

## Package import

The source tree and library ZIP contain an npm manifest named `@budhi-halim/search-toolkit`. Install a local directory or generated npm tarball, then import `createSearch` from that package. This repository does not claim publication to the npm registry. `npm pack` packages only the listed runtime, documentation, license, and Rust source files.

## Field declarations

Bare strings receive string IDs based on their initial positions. For records, provide stable string or numeric IDs and declare fields. `{key:'code', match:'exact'}` means case-sensitive whole-field equality. `{key:'description', searchable:false}` cannot produce a match. Prices and other undeclared values do not influence matching.

A complete phrase cannot cross fields. Independent AND clauses may match separate fields in a record. Returned items retain the original data; input policy affects only searchable text.
