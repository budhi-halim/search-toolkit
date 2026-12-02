# Python and Django

The Python package uses a persistent Node.js subprocess running the existing JavaScript preparation code and the checked-in Rust/WebAssembly binary. It shares the actual engine and does not implement a second Python scorer. This is a process bridge, **not a native PyO3 extension**. It requires Node.js 22+ on PATH and Python 3.10+.

From the repository directory in **PowerShell** on Windows:

```powershell
npm run build
python -m pip install ./python
```

In **Bash**, use `python3 -m pip install ./python` instead. A normal package install may download the setuptools build dependency. Offline environments with setuptools already installed can add `--no-build-isolation`.

```python
from search_toolkit import SearchIndex, SearchError

with SearchIndex(['cheese seasoning', 'bbq seasoning']) as index:
    result = index.combinedSearch('(cheees OR bbq) seasoning')
    print(result['matches'])
```

`fuzzySearch`, `logicalSearch`, and `combinedSearch` accept a query and options dictionary. Python-style aliases `fuzzy_search`, `logical_search`, and `combined_search` are also available. Results are JSON-compatible dictionaries with the JavaScript result schema. `SearchError.code` is machine-readable.

One instance owns one process and a persistent prepared index. Calls are serialized by a lock. Create instances after server workers fork; using an inherited instance fails with `PROCESS_CHANGED`. Use a context manager or call `close()` to release the process. An optional `node=` executable path supports installations where Node is not on PATH.

`timeout=30` bounds each bridge call. A timeout terminates the runtime and raises `TIMEOUT`; create a new index to continue. `replace(catalog, options)` prepares a new snapshot atomically; invalid replacements preserve the previous one. Pass the complete field/scope configuration when replacing.

Only finite JSON-compatible data crosses the bridge. Callback functions, AbortSignal, and Python objects are not transferred. Use `allowedIds` for filtering; use the default input policy or `inputPolicy:false`. To customize normalization in Python, preprocess searchable fields and query consistently, retaining original records separately if needed. JSON protocol overhead and one process per instance are material costs; do not spawn an instance for every keystroke.

## Django

[The view example](../examples/django-view.py) shows authentication, server-side authorization, input size handling, and public error codes. Supply your application's `authorized_rows_for(user)` ORM query. It is intentionally explicit about preparing only rows the requester can access.

For larger data, keep a bounded pool of indexes per process keyed by authorization scope and catalog version. Close old indexes on eviction. Do not share results across users merely because their query strings match. For asynchronous Django views, run this synchronous bridge outside the event loop using your application's executor; a Python async declaration alone does not make it nonblocking.

## Native integration boundary

The Rust files are available for a future native Python binding, but preparation and parsing currently live in JavaScript. Replacing this bridge with PyO3 requires porting that layer and verifying full ordered-result and score parity, including Unicode, field policies, competition adjustment, and phrase distribution. This release does not claim that work is complete.
