# Round 2 performance and memory

The selected scorer and the previous published version were run in separate processes on the same host, using identical catalogs and query generation. Evaluation jobs had finished. Each run warms the paths, interleaves the three modes, and rotates their execution order. These are descriptive workload measurements, not a randomized paired experiment or a statistical-significance claim.

Runtime: v24.22.3; linux/x64. The normal cohorts use 60 query strings × 3 rounds = 180 calls per mode; the 20,000-record stress cohort uses 60 strings × 1 round = 60 calls. No result cache or fixed result-count cap is used.

## Search duration

Full synchronous public-API call, in milliseconds: parsing, external eligibility, JavaScript query preparation, Rust execution, sorting, and copying all result IDs/scores. Catalog preparation, network fetch, Worker messaging, and rendering are separate. Mean ± sample standard deviation describes variation across this query workload; it is not uncertainty around the mean.

| Catalog | Typo-aware | Logical | Combined |
|---|---:|---:|---:|
| 500 mixed strings · fast | 1.55 ± 1.23 | 0.34 ± 3.08 | 2.15 ± 2.29 |
| 20,000 mixed strings · fast | 32.46 ± 20.14 | 1.29 ± 1.01 | 44.41 ± 32.18 |
| 500 records · fast | 17.40 ± 16.74 | 0.75 ± 1.60 | 20.62 ± 19.13 |
| 20,000 records · fast | 428.57 ± 367.10 | 7.00 ± 4.26 | 516.13 ± 365.93 |
| 20,000 mixed strings · compact | 37.04 ± 24.27 | 1.37 ± 1.26 | 52.01 ± 41.66 |

Nearfind treats operators as text. Logical and combined modes interpret them. The full-workload columns therefore measure different matching work. Use the following ordinary-text cohort for aligned query inputs.

## Ordinary-text timing references

The same first 30 ordinary queries × 3 rounds = 90 searches per library. Fuse and MiniSearch do not implement the custom query language or this library’s exact-field policy. They are timing references, not a feature-equivalent accuracy contest.

| Catalog | Typo-aware | Logical | Combined | Fuse 7.5.0 | MiniSearch 7.2.0 |
|---|---:|---:|---:|---:|---:|
| 500 mixed strings · fast | 1.20 ± 0.80 | 0.07 ± 0.05 | 1.20 ± 0.73 | 9.43 ± 7.57 | 0.38 ± 0.35 |
| 20,000 mixed strings · fast | 27.57 ± 20.05 | 0.75 ± 0.51 | 29.52 ± 24.55 | 365.67 ± 282.50 | 3.12 ± 3.11 |
| 500 records · fast | 10.44 ± 7.67 | 0.29 ± 0.36 | 11.52 ± 9.78 | 73.28 ± 52.29 | 0.99 ± 0.70 |

The extreme record stress cohort omits the reference libraries; supplementary compact runs reuse the ordinary fast-mode reference timings rather than measuring them again.

## Same-host before/current comparison

| Catalog | Previous combined mean ± SD | Current combined mean ± SD | Mean change |
|---|---:|---:|---:|
| 500 mixed strings · fast | 1.65 ± 0.99 | 2.15 ± 2.29 | +30.03% |
| 20,000 mixed strings · fast | 46.37 ± 50.71 | 44.41 ± 32.18 | -4.23% |
| 500 records · fast | 14.41 ± 11.98 | 20.62 ± 19.13 | +43.09% |
| 20,000 records · fast | 524.74 ± 450.00 | 516.13 ± 365.93 | -1.64% |
| 20,000 mixed strings · compact | 43.75 ± 31.10 | 52.01 ± 41.66 | +18.90% |

Positive changes mean slower calls. Accuracy changes add work; native storage reductions do not guarantee a faster result for every workload. Small timing changes should not be presented as a proven speed advantage. Medians, p95, individual current-version observations, native-only time, and query-preparation time are retained in the JSON reports.

## Preparation and memory

Preparation includes catalog normalization, index construction, loading/compiling/instantiating the module from already available bytes, and native upload. Network fetch is excluded. Times are milliseconds. Memory values are MiB (1,048,576 bytes).

| Catalog | Preparation before → current | WASM after preparation before → current | WASM after searches before → current | Current retained JS typed arrays |
|---|---:|---:|---:|---:|
| 500 mixed strings · fast | 89.44 → 130.97 ms | 2.06 → 1.81 | 3.63 → 2.75 | 0.26 |
| 20,000 mixed strings · fast | 1334.23 → 1798.25 ms | 34.19 → 24.94 | 59.50 → 29.81 | 0.65 |
| 500 records · fast | 416.13 → 523.84 ms | 10.94 → 8.31 | 19.25 → 9.94 | 0.37 |
| 20,000 records · fast | 12968.88 → 13471.35 ms | 387.81 → 275.31 | 635.44 → 321.94 | 4.84 |
| 20,000 mixed strings · compact | 932.34 → 981.60 ms | 26.81 → 24.31 | 52.13 → 29.00 | 0.21 |

Committed WASM memory is a high-water allocation, not live usage or total browser heap. Native live-buffer counters are in the JSON. Original records, JavaScript strings/Maps/objects, UI elements, and temporary allocations are not included. A same-scope atomic refresh may temporarily retain two indexes.

Twenty thousand multi-field records contain 239,854 searchable field values in this fixture. They are substantially more work than 20,000 single strings. The record stress case remains useful for judging when preparation and computation should run on a backend; a Worker protects the page thread but does not eliminate result latency.

## Reproduce

Use `node scripts/run-performance-round2.mjs /absolute/path/to/the/round1-checkout`. It runs the versions sequentially and writes each cohort report. `scripts/merge-performance-round2.mjs` verifies catalog hashes and gathers the reports. `scripts/report-performance-round2.mjs` produces this document. The previous checkout is commit `9ad1a8449ef254bc17d85345388f496edee0fec5`.

The demo’s **Check performance** button runs its own measurements in a Worker on the visitor’s device. Those browser numbers can differ from these recorded Node results.
