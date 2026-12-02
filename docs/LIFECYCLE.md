# Readiness, updates, cancellation, and permissions

`await createSearch(rows)` completes when a direct index can search. Its search calls are synchronous. `dispose()` is idempotent and releases the native engine; subsequent public search calls fail with `DISPOSED`.

`createSearchClient()` starts empty. `replace(rows)` or `refresh(loader)` resolves only when a new Worker has prepared its snapshot. Subscribe to its state (`empty`, `loading`, `ready`, `updating`, `disposed`) and preparation phase for loading indicators. A failed same-scope refresh retains the working snapshot.

The client prepares replacements in a fresh Worker and swaps them atomically. A new `scopeKey`, or `{transition:'clear'}`, immediately retires the old snapshot before awaiting a loader. Use this when account or permission scope changes. A same-scope replacement defaults to `retain` and allows searches on the previous snapshot until ready. In-flight results from a retired snapshot are rejected.

`upsert(rows)` and `remove(ids)` prepare new snapshots. Updates require stable record IDs; bare strings receive persistent IDs inside the client. Await updates to observe readiness and catch failures. Prefer batch changes to repeatedly preparing one row at a time.

Pass `{signal: controller.signal}` to a public search method to cancel a request. A pre-aborted signal prevents direct native execution. Worker cancellation rejects the caller immediately, removes its pending request, and ignores its eventual reply. It does not interrupt an already-running synchronous WASM call. Disposing the client terminates its Workers. Superseding a refresh aborts the loader signal and ignores loaders that resolve late despite cancellation.

`allowedIds` and direct-index `filter` operate on one fixed external universe shared by all clauses, including NOT. An empty allowed-ID list returns no results. Worker filters must use serializable `allowedIds`; function predicates stay in the direct index. A callback should not mutate or dispose its index; disposal during filtering is detected before native execution.

The full snapshot influences prepared statistics. Filtering an index need not produce the same score as constructing a new index from that subset. Prepare a subset-specific index when its statistics must be isolated.

Server authorization must happen before delivering browser data. Neither a browser filter nor `scopeKey` is a security boundary. Scope keys only invalidate prepared snapshots and stale results. Server caches must be keyed by authorization scope and catalog version, and retired when either changes.
