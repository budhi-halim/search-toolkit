# Search Toolkit

Typo-aware matching, exact logical queries, and their combination, using one prepared catalog and a shared Rust engine (WebAssembly in browsers, native in Python).

Use `fuzzySearch`, `logicalSearch`, or `combinedSearch` with the same field policies, permissions filter, and result envelope. Every qualifying match is returned. No runtime framework or third-party JavaScript package is required.

[Demo](https://unified-search-lab.halimbudhiarto.chatgpt.site/) · [Repository](https://github.com/budhi-halim/search-toolkit) · [Integration guide](docs/GETTING_STARTED.md) · [API reference](docs/API.md)

The hosted demo retains its existing access settings. GitHub Pages can be enabled using the supplied workflow.

## Quick start

Copy `src/` and `prebuilt/` from the library download into your application, keeping their relative positions. In a browser ES module:

```js
import { createSearch } from './src/index.js';

const search = await createSearch([
  { id: '1', name: 'apple tree', code: 'SKU-001' },
  { id: '2', name: 'dwarf pear tree', code: 'SKU-002' },
], {
  fields: ['name', { key: 'code', match: 'exact' }],
});

search.fuzzySearch('aple tree');
search.logicalSearch('(apple OR pear) tree NOT dwarf');
search.combinedSearch('(aple OR pear) tree NOT dawrf');
search.dispose();
```

The direct index prepares asynchronously and searches synchronously in its calling thread. For interactive browser applications, use the Worker client in the [integration guide](docs/GETTING_STARTED.md).

## Search modes

| Function | Matching | Order |
| --- | --- | --- |
| `fuzzySearch` | Treat the entire input as text; tolerate typos | Descending positive score, stable ties |
| `logicalSearch` | Contiguous phrases with exact uppercase AND, OR, NOT | Catalog order; score is null |
| `combinedSearch` | Apply typo matching to complete phrases within the logical tree | Positive relevance first; exclusion-only scores are null |

AND and OR have equal precedence and evaluate left to right. `A NOT B` means `A AND NOT B`. A group can construct complete phrases: `(apple OR pear) tree`. Quotes are ordinary characters. See the [language guide](docs/LANGUAGE.md).

The default similarity cutoff is **0.53**, with strict `score > cutoff` matching. Scores express similarity, not probabilities. Negation uses the same predicate before complementing it within the eligible catalog; it adds no relevance bonus. No result-count cap is applied.

## Application integration

- Mixed strings, separate lists, or records with explicitly declared fields.
- Exact field policies alongside typo-enabled fields; unsearched properties remain ordinary application data.
- Fast memory mode by default, with Compact as an explicit alternative.
- Worker readiness, atomic replacement, live updates, request cancellation, and adaptive scheduling.
- Default input normalization, replaceable or disabled through `inputPolicy`, with mandatory validation and resource limits.
- Stable error codes, plus distinct valid, incomplete, and invalid query results.

A filter cannot secure data already delivered to a browser. Authorize the catalog on the server first; use `allowedIds` to restrict the search universe. [Input policy](docs/INPUT_POLICY.md) · [Lifecycle and permissions](docs/LIFECYCLE.md).

## Node.js, Python, and Django

Node.js can load the checked-in WASM bytes directly. The Python 3.10+ package uses a native PyO3 extension with the same Rust scorer and embedded shared query preparation. Its default backend needs no Node.js process. `DjangoSearchIndex` loads scoped QuerySets and refreshes after successful transaction commits. Applications remain responsible for authorization and invalidating stale snapshots.

[Python and Django guide](docs/PYTHON.md) · [Django view example](examples/django-view.py)

## Local development

Use Node.js 22 or newer and Python 3.10 or newer. In Bash or PowerShell, change into the extracted repository directory containing `package.json`:

```sh
npm run build
python -m pip install "./python[django]"
npm run verify
npm run preview
```

No npm install is needed for these commands. Open `http://localhost:4173`. Build creates the demo, standalone library/source ZIPs, and the Python package's runtime files. The website build uses precompiled WASM and needs no Rust installation. Building the Python extension from source requires Rust and a C compiler; prebuilt Python wheels need neither. See the Python guide for Windows prerequisites and wheel downloads.

To rebuild the engine itself, install Rust with `wasm32-unknown-unknown` and run `npm run build:wasm`. Source hashes and binary provenance are recorded in `prebuilt/build-info.json`. The current binary was rebuilt from the shared source; historical study reports remain unchanged.

## Evidence and compatibility

The project retains the original language-contract oracle, regression tests, frozen study fixtures, raw observation archives, and measured reports. Historical labels and versions remain unchanged. New release checks validate the public API and packaging; they do not turn old synthetic studies into new real-world accuracy claims.

[Testing](docs/TESTING.md) · [Implementation](docs/IMPLEMENTATION.md) · [Round 3 results](studies/round3/RESULTS.md) · [Build and publish](docs/PUBLISHING.md)

Modern browsers need ES modules, WebAssembly, Workers, structured cloning, and modern Unicode string support. Serve files over HTTP(S); do not open the demo through `file://`. Server processes should prepare and reuse an index for the appropriate catalog version and authorization scope.

## Repository layout

```text
src/              Public library, Worker client, parser, preparation
rust/             Shared matching and Boolean evaluation engine
prebuilt/         Compiled WASM and source/binary provenance
site/             Shared Frontend Toolkit styling and theme
python/           Native Python package and optional Node adapter
examples/         Application integration examples
docs/             General user and developer documentation
studies/          Frozen evaluations, measurements, observations
tests/            Contracts and regression tests
scripts/          Build, verification, packaging, local preview
```

## Contributing

Include a minimal catalog, query, expected result, field policies, runtime version, and selected memory mode with a bug report. Preserve established search semantics and use independent expected results when adding regression tests. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Search Toolkit is licensed under the [MIT License](LICENSE), copyright 2026 budhi-halim. Third-party comparison tools retain their own notices and are excluded from the library runtime. See [NOTICE.txt](NOTICE.txt).
