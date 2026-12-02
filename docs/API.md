# Public API

## One prepared index, three methods

`await createSearch(catalog, options)` prepares an index. Then
`index.fuzzySearch(query, options)`, `index.logicalSearch(query, options)`, and
`index.combinedSearch(query, options)` return the same result shape:

```js
{
  status: 'valid', // or 'incomplete', 'invalid'
  mode: 'combined',
  query: '(aple OR pear) tree',
  matches: [{ id: 'record-1', index: 0, score: 0.82, item: /* catalog row */ }],
  diagnostics: [],
  explanation: '(⟦aple tree⟧ OR ⟦pear tree⟧)',
  revision: 1,
  scopeKey: 'default',
  timings: { compileMs, filterMs, queryPrepareMs, nativeMs, copyMs, totalMs, endToEndMs },
}
```

`score` is a similarity, not a calibrated probability. It is `null` for logical
matches and combined matches admitted only by a negative or match-all branch.
Positive evidence sorts before these neutral matches. Ties retain catalog order.
All matches above the relevant leaf cutoff are returned; pagination belongs in
the application. `includeItem:false` returns IDs, indices, and scores without
copying original rows into results.

The index snapshots the catalog on preparation. `copyCatalog:false` avoids a
second copy inside a Worker; callers using it directly must not mutate the input
objects behind the prepared snapshot. Text used by the native index is always
prepared, not dynamically read from mutable caller objects.

## Catalog and field policies

Catalogs may be arrays of strings, arrays of `{id,text}` objects, or records with
explicit `fields`. Null placeholders are retained as nonsearchable rows and can
appear in browse or negative-only results. IDs must be unique. Missing/empty
values contribute no searchable text. Scalar numbers are converted to strings
when used as declared field values.

| Option | Default | Meaning |
|---|---|---|
| `memory` | `fast` | Shared-prefix trie; `compact` uses a prepared scan |
| `threshold` | `0.53` | Fuzzy similarity must be strictly greater than this |
| `fields` | none | Explicit searchable record fields |
| `idKey` / `textKey` | `id` / `text` | Keys for object catalogs |
| `typeKey` | none | Per-item Nearfind type, e.g. `kind` |
| `matchKey` | none | Per-item `typo`, `exact`, or `disabled` policy |
| `policyKey` | none | Per-item policy object for flat heterogeneous data |
| `maxPreparedQueryCacheBytes` | `4194304` (4 MiB) | Budget for reusable clause preparation; `0` disables it |
| `wasmUrl` / `wasmBytes` | bundled module | Override module loading or supply a compiled WebAssembly.Module |

A field supports `key`, `type`, `searchable`, `typo`, `extent`, and
`caseSensitive`. Normal text defaults to typo-aware, contains matching, and
case-insensitive alignment. For exact-only codes use:

```js
{ key: 'code', typo: false, extent: 'whole', caseSensitive: true }
```

Compatibility shorthand `match:'exact'` means whole-field, case-sensitive
matching unless explicitly overridden. `typo:false` alone means exact
substring matching, case-insensitive by default. `searchable:false` or
`match:'disabled'` prevents a field contributing to any mode. This controls searching, not data
redaction: project out unauthorized fields on the backend, and use
`includeItem:false` if results should contain IDs and scores only. Currently fuzzy
fields require contains matching; unsupported `typo:true,extent:'whole'` and
`typo:true,caseSensitive:true` combinations fail explicitly.

Exact-only policies remain in force in every mode. A phrase must occur in one
field; different AND conditions may match different fields. No field text is
concatenated into a fabricated phrase.

## Query options

All three methods accept the same options object. `threshold` changes fuzzy
leaf eligibility; it does not change logical matching. `allowedIds` restricts
the external eligible universe. A direct index also accepts a synchronous
`filter(item,{id,index})`; this is evaluated once per row before native execution,
not once per fuzzy leaf. Worker clients require serializable `allowedIds`.

`literal:true` disables the advanced syntax in logical/combined mode. Nearfind
always treats input as text. `phraseLimit` defaults to512 distinct fuzzy phrases,
with a configurable maximum4096. Exceeding it returns an explicit `too_complex`
diagnostic. This is unrelated to result count. Logical positive phrase families
use a compact exact automaton instead of enumerating all combinations.

Every leaf scores against the same externally eligible catalog. Logical
intermediate matches never narrow another leaf's scoring universe. The prepared
component dictionary still belongs to the complete prepared snapshot;
permission filters do not rebuild its frequency statistics. Nearfind 0.7.0
also uses eligible catalog words to resolve single-word ambiguity. Exact-word
competition observes the same external mask as every other scoring route.
Positive and negative leaves use identical scoring rules and thresholds.

The 0.7.0 default retains existing placement costs for literal single-word
matches. Its membership-preservation claim relative to 0.6.0 applies to the
default 0.53 cutoff. Higher custom cutoffs can change membership when corrected
scores cross the cutoff; all modes still apply the same chosen score rule.

Filtering in JavaScript is not authorization. Only send the browser catalog
data the current user may access. A backend should enforce authorization before
serializing data. The native Python and Django bindings follow the same rule; see [Python](PYTHON.md).

## Preparation, live updates, and readiness

`createSearchClient(options)` runs preparation and searches in a Worker.
`await client.replace(catalog,{scopeKey})` and
`await client.refresh(loader,{scopeKey})` resolve after the whole index is ready.
The loader receives `{signal}` for cancellation. Subscribe with
`client.subscribe(listener)` to receive `state`, `phase`, `ready`, `updating`,
`revision`, and `scopeKey`; the returned function unsubscribes.

Initial phases distinguish fetching from preparation. No invented percentage is
reported. During a same-scope refresh, the previous complete snapshot stays ready
and state becomes `updating`. The new snapshot swaps in atomically. Changing
scope retires the previous snapshot immediately, even while the new fetch is
pending. Failed same-scope refreshes retain the old snapshot. Superseded fetches
cannot publish stale data. Atomic refresh temporarily retains both indexes.
For constrained memory, `{transition: 'clear'}` retires the old snapshot before
preparing the replacement, at the cost of temporary search unavailability.

`client.upsert(rows)` and `client.remove(ids)` prepare fresh snapshots. They are
rebuilds, not incremental trie edits. String IDs survive removals. Use stable IDs
for object updates. The application should discard results with a stale
`revision` or semantic query key.

`createSearchScheduler` defaults to adaptive scheduling: one active operation,
one latest pending input. `mode:'fixed', interval:80` additionally enforces an
80ms start-to-start interval and still runs the trailing latest input. A running
calculation never overlaps another. `flush`, `cancel`, and `invalidate` support
application lifecycle needs. Cancel stops queued work, not a running WASM call.

Use `client.queryKey(query,{mode,...searchOptions})` as the scheduler key. It
includes syntax structure, policies relevant to text identity, threshold,
catalog revision, scope, and allowed IDs. Case of operators, exact codes, and
identity-bearing fields remains meaningful. Normalization is conservative when
a heterogeneous catalog might contain such fields. If external filter state
changes, use a new `filterRevision` or invalidate the scheduler.

## Timing and memory

Preparation is separate from search. `metadata.preparationMs` measures full
index construction. `metadata.preparationTimings` details fuzzy preparation,
module load/compile/instantiate, and native catalog upload. The Worker client
also reports fetch/copy/startup round-trip time in `client.timing`.

During searches, `endToEndMs` includes parsing, eligibility, shared JS query
preparation, WASM execution, and returned objects. `nativeMs` is a subset, not
the user-facing duration. Worker `workerRoundTripMs` adds message copying,
scheduling, and delivery. These overlapping times must not be added together.

The query-workspace budget estimates the batch/row-score table, substitution
tables, and retained native component, word-evidence, and DP workspaces. It
checks large substitution-table requests before allocating those tables.
It is not a bound on total process memory: original catalogs, JavaScript
objects, strings, Maps, and other preparation allocations also occupy memory.
An over-budget request returns `too_complex` and leaves the index usable.

Memory counters distinguish committed WASM pages from live native buffers and
retained JS typed-array bytes. They do not measure total browser heap, original
record objects, JavaScript strings/Maps, UI rows, or temporary allocations.
Fast and compact preserve the same scorer; fast is the default, and there is
no automatic selection or calibration step.

### Reusing clause preparation

The default bounded cache stores prepared query data, not search results.
The first occurrence records only a small history key; a repeated clause can
retain its preparation, and subsequent searches reuse it. For example, typing
`apple NOT dwarf`, then `apple t NOT dwarf`, then `apple tr NOT dwarf`
can reuse preparation of `dwarf`. Every call still evaluates native matching,
the current cutoff, eligibility, Boolean combination, and final ordering.

History is limited to 256 keys and 64 KiB, within the total cache budget. Cached
preparation yields to active query workspace and is discarded with its catalog
snapshot. Live updates therefore cannot reuse stale catalog preparation.
The direct index's live `metadata.preparedQueryCache` reports admission, hits,
misses, and eviction; `metadata.memory` distinguishes the cache budget counter from actual retained
typed-array bytes. The budget is an accounting bound, not a measured JS heap
size. The Worker client's `metadata` is a preparation snapshot, so it does not
stream live cache counters after every search. Use `maxPreparedQueryCacheBytes:0`
when retained query data is undesirable.

## Final public names and compatibility

Use `fuzzySearch`, `logicalSearch`, and `combinedSearch` on indexes and Worker clients. The package also exports helpers of the same names taking `(index, query, options)`. Earlier `nearfind`, `logical`, and `combined` methods remain compatibility aliases. Result `mode` retains the stable protocol values `nearfind`, `logical`, and `combined`; scheduler keys accept either protocol values or public function names.

See [input policy and errors](INPUT_POLICY.md), [lifecycle](LIFECYCLE.md), and [Python/Django](PYTHON.md). Search options accept `signal` for cancellation. Index construction accepts `inputPolicy` (default, custom object, or false), and the Worker client accepts `inputPolicyModule` for application-owned policy code.
