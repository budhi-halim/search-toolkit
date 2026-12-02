# Python and Django

Python 3.10+ uses an in-process PyO3 extension by default. The same Rust scorer is compiled for the host CPU; an embedded QuickJS runtime executes the shared JavaScript normalization, parser, and query-cost preparation. No Node.js process, browser, or external JavaScript runtime is needed. This preserves one implementation of the search rules instead of maintaining a separate Python scorer.

## Install

Download the wheel for your operating system and architecture from the successful [Verify workflow](https://github.com/budhi-halim/search-toolkit/actions/workflows/verify.yml) artifacts, extract the artifact ZIP, and install its `.whl` file:

```sh
python -m pip install path/to/budhi_search_toolkit-1.0.0-PLATFORM.whl
```

Use the actual filename; `PLATFORM` above is a placeholder. The `cp310-abi3` wheels support CPython 3.10 and later. CI builds Linux x64 (glibc 2.35+), Windows x64, and macOS ARM64 wheels. Choose a matching wheel; other platforms can build from source. Wheels bundle the native engine and shared preparation code. Python packages have not been published to PyPI.

A source install requires Rust stable, a C compiler for QuickJS, and Python development headers. Windows needs Visual Studio Build Tools with Desktop development with C++; macOS needs Xcode command-line tools; Linux needs its compiler/development packages. From the full repository:

```sh
npm run build
python -m pip install "./python[django]"
```

The standalone Python ZIP already contains the shared sources: extract it and run `python -m pip install ".[django]"` there. Omit `[django]` if you do not use Django. Source builds download maturin and Cargo dependencies; a prebuilt wheel needs no compiler. On systems where the command is named `python3`, substitute it for `python`.

## Search and lifecycle

```python
from search_toolkit import SearchIndex, SearchError

with SearchIndex(['apple tree', 'pear tree']) as index:
    result = index.combinedSearch('(aple OR pear) tree')
    print(result['matches'])
```

`fuzzySearch`, `logicalSearch`, and `combinedSearch` accept a query and options dictionary. Snake-case aliases are available. Results use the JavaScript result schema, including ordered matches, scores, input diagnostics, revision, and scope. `SearchError.code` is machine-readable. Native metadata reports `engine: 'Rust/native'`; browser metadata reports `Rust/WASM`.

Reuse an index for each catalog snapshot and authorization scope. Calls on the same instance are serialized; the extension releases the GIL during native work and reacquires it for Python policy callbacks. Separate indexes can run concurrently. Create indexes after server workers fork. An inherited index raises `PROCESS_CHANGED`. Use a context manager or `close()` to release its resources.

`replace(catalog, options)` prepares a new snapshot before swapping it in. Invalid replacements preserve the old snapshot and policy. Supply the complete configuration on every replacement. `timeout=30` is a per-call deadline: the interpreter checks it during execution and the native scorer checks it on return. It cannot preempt a Rust scoring call or a blocking Python callback; it is not a hard wall-clock termination guarantee. A timeout closes the index and raises `TIMEOUT`; construct a new index to continue.

Catalogs and options must be finite JSON-compatible data. Use string IDs for integers larger than JavaScript's exact integer range. Use `allowedIds` to restrict the search universe; Python filter callbacks and AbortSignal are not supported. The embedded interpreter has a 2 GiB allocation ceiling and the native transfer buffer a 1 GiB ceiling. Large catalogs with many searchable fields can take longer than the default deadline; set a suitable `timeout` during construction. Native memory counters report Rust buffers and the transfer arena, excluding interpreter/Python heaps; they are not total process RSS. No score-result cache or implicit result cap is added.

## Custom input policy

Native Python accepts synchronous `query` and `value` functions with `(text, context)` arguments. They must return strings. An omitted function leaves that input unchanged; `inputPolicy=False` disables the optional transformation. Mandatory Unicode validation and resource limits remain active. The original items and query remain available in results.

```python
def normalize(text, context):
    return text.strip()

with SearchIndex([' apple tree '], {
    'inputPolicy': {'value': normalize, 'query': normalize},
}) as index:
    print(index.logical_search(' apple '))
```

Callbacks must not search, replace, or close the same index while it is busy. Callback failures report `INPUT_POLICY_ERROR`; invalid return types report `INVALID_INPUT_POLICY`.

## Django

`DjangoSearchIndex` loads a QuerySet or iterable of mappings, prepares a reusable native index, and refreshes it after a successful transaction commit. Its loader must select rows authorized for its explicit `scope_key`. It does not implement authorization for you.

```python
from django.db import transaction
from search_toolkit.django import DjangoSearchIndex

index = DjangoSearchIndex(
    lambda: Fruit.objects.filter(owner_id=user_id),
    ['name', {'key': 'code', 'match': 'exact'}],
    scope_key=f'user:{user_id}',
)
try:
    print(index.combined_search('aple tree', {'includeItem': False}))
    with transaction.atomic():
        Fruit.objects.filter(pk=fruit_id, owner_id=user_id).update(name='pear tree')
        index.refresh_on_commit()
finally:
    index.close()
```

The adapter requests only selected fields and primary keys, converts IDs to strings without losing large integers, and serializes dates/decimals with Django's JSON encoder. Successful refreshes increment the revision; a failed refresh leaves the previous snapshot intact. Rollback discards an `on_commit` refresh. Refresh callbacks execute synchronously after commit; failures do not undo an already committed database write.

Keep a bounded per-process pool keyed by authorization scope. Invalidate or refresh indexes whenever rows **or permissions** change, and close them on eviction. `on_commit` refreshes only the current process; use your application's invalidation channel for other workers. No background synchronization is implied. Never serve a stale permission snapshot after access is revoked. For async views, run these synchronous methods in the application's executor. [View example](../examples/django-view.py).

## Legacy Node adapter

Existing applications may explicitly select `backend='node'`, optionally with `node='/path/to/node'`. That adapter requires Node.js 22+ and preserves the older persistent subprocess behavior. It supports finite JSON options, not Python input-policy functions. The default native backend never silently falls back to Node.

## Build and verify

```sh
npm run build
python -m pip install maturin "./python[django]"
npm run verify
python -m maturin build --release --manifest-path python/native/Cargo.toml --out python/dist
python -m maturin sdist --manifest-path python/native/Cargo.toml --out python/dist
```

Verification compares complete ordered native/WASM result envelopes (excluding timings), with a 1e-12 numerical score tolerance. It includes the independent language oracle, both frozen Round 3 fixture sets, and 20,000-row catalogs in both memory modes. Separate tests cover native execution without subprocesses, input policies, failed replacement, threads, fork rejection, timeout disposal, scoped QuerySets, commit, and rollback. These are compatibility tests, not new real-world accuracy measurements.
