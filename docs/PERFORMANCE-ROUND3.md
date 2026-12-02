# Round 3: performance, preparation, and memory

The final release retains the new scoring and the bounded cache of clause preparation. It retains the established native exact/logical scan. An experimental exact-field index was rejected after it slowed broad logical queries. There is no search-result cache and no result-count limit.

## What was measured

The frozen Round 2 and final Round 3 versions execute the same queries in alternating order. The three modes rotate. Each normal cohort has 60 queries × 3 rounds, or 180 calls per mode; the 20,000-record stress cohort has 60 calls per mode. Its 20,000 rows contain 239,854 searchable field values. Both fast and compact are explicit choices; fast remains the default.

API times include parsing, eligibility, JavaScript query preparation and upload, Rust evaluation and sorting, and copying all result IDs/scores. They exclude rendering and network fetch. The main timing tables use milliseconds and mean ± sample standard deviation. The cache table shows means; full standard deviations remain in its JSON report. Variation across queries is substantial; these figures are not confidence intervals or statistical-significance claims.

## Paired combined-search timing

| Catalog | Before, ms | Final, ms | Observed mean change |
|---|---:|---:|---:|
| 500 mixed strings (fast) | 1.494 ± 0.905 | 1.303 ± 0.797 | -12.8% |
| 20,000 mixed strings (fast) | 27.560 ± 18.181 | 26.758 ± 18.142 | -2.9% |
| 500 records (fast) | 10.309 ± 6.252 | 9.921 ± 6.113 | -3.8% |
| 20,000 records (fast) | 352.912 ± 244.860 | 356.759 ± 246.553 | +1.1% |
| 20,000 mixed strings (compact) | 32.512 ± 22.909 | 30.380 ± 20.814 | -6.6% |

These repeated workloads can reuse clause preparation. The main fuzzy alignment still runs on every search. Gains are modest and workload-dependent: the large record stress case is essentially unchanged.

## Final timings by mode

| Catalog | Typo search, ms | Logical search, ms | Combined search, ms |
|---|---:|---:|---:|
| 500 mixed strings (fast) | 1.058 ± 0.639 | 0.095 ± 0.120 | 1.303 ± 0.797 |
| 20,000 mixed strings (fast) | 20.913 ± 12.847 | 0.745 ± 0.740 | 26.758 ± 18.142 |
| 500 records (fast) | 9.093 ± 6.016 | 0.180 ± 0.088 | 9.921 ± 6.113 |
| 20,000 records (fast) | 301.777 ± 224.573 | 5.910 ± 7.943 | 356.759 ± 246.553 |
| 20,000 mixed strings (compact) | 24.092 ± 19.304 | 0.727 ± 0.573 | 30.380 ± 20.814 |

The final stress logical mean includes one 63.904 ms call: 59.992 ms was measured in JavaScript setup and 3.694 ms in Rust. The sample is retained. Across the full stress workload, native logical means were 4.307 ms before and 4.337 ms after; native medians were 4.043 and 3.915 ms. A separate logical-only diagnostic also restored comparable medians after removing the index experiment. Warmup covers six ordinary queries per mode, so the first advanced pattern is still cold. The final version happens to execute first at that boundary. A runtime warmup or allocator pause is an inference; no trace proves the cause.

## Ordinary-text comparator references

Fuse and MiniSearch receive the same first 30 ordinary-text queries. Normal cohorts use 90 calls per library; the 20,000-record cohort uses 60. They do not implement this custom logical grammar, exact-field policies or scoring. Searchable record fields are joined for those comparators, so these are contextual timings, not a feature-equivalent accuracy contest. Their unchanged samples are reused from the immediately preceding run, with full provenance in the report.

| Catalog | Final combined, ordinary inputs, ms | Fuse 7.5.0, ms | MiniSearch 7.2.0, ms |
|---|---:|---:|---:|
| 500 mixed strings (fast) | 0.906 ± 0.749 | 6.537 ± 5.275 | 0.251 ± 0.157 |
| 20,000 mixed strings (fast) | 18.219 ± 13.655 | 278.118 ± 222.085 | 1.949 ± 1.359 |
| 500 records (fast) | 6.335 ± 3.938 | 55.546 ± 37.486 | 0.673 ± 0.550 |
| 20,000 records (fast) | 233.851 ± 168.158 | 2264.320 ± 1480.182 | 16.316 ± 13.313 |

## Preparation and measured memory

Preparation is a single observed build per version, not a repeated preparation benchmark. It includes input copying, normalization, indexing, module instantiation and upload from already loaded WASM bytes. Do not interpret small differences as a stable preparation speedup.

| Catalog | Preparation before → final, ms | Final WASM after preparation → after searches, MiB | Final retained JS typed arrays, MiB | Prepared-clause cache budget counter, MiB |
|---|---:|---:|---:|---:|
| 500 mixed strings (fast) | 77.4 → 62.6 | 1.81 → 2.75 | 3.73 | 3.48 |
| 20,000 mixed strings (fast) | 1339.8 → 928.1 | 24.94 → 29.81 | 4.50 | 3.86 |
| 500 records (fast) | 225.8 → 226.8 | 8.31 → 9.94 | 4.34 | 3.98 |
| 20,000 records (fast) | 9962.0 → 9416.6 | 275.31 → 321.94 | 8.22 | 3.39 |
| 20,000 mixed strings (compact) | 553.7 → 522.1 | 24.31 → 29.00 | 4.05 | 3.86 |

WASM committed memory is an allocation high-water mark. Retained JS typed arrays include the cached preparation arrays. The cache budget counter additionally includes UTF-16 keys and a fixed per-entry allowance, so it must not be added to retained JS memory a second time. Original records, other strings, Maps, object overhead, temporary allocations and rendering are outside these counters. These are not total-process RAM measurements.

The native memory savings from the previous release are preserved. The new cache is an explicit bounded memory-for-reuse tradeoff: repeated benchmark queries can fill close to its 4 MiB limit. Developers can set `maxPreparedQueryCacheBytes: 0` to disable it.

## New queries versus reused clauses

The final supplementary experiment compares the same final runtime with caching disabled and enabled. It uses 50 previously unseen complete query strings, followed by 50 different positive prefixes sharing `NOT archived`. Every returned ID and score is compared exactly; all 300 comparisons agree.

| Catalog | New queries: cache off → on, ms | Shared-clause typing: off → on, ms | Shared-clause setup: off → on, ms | Cache after new queries → typing, KiB |
|---|---:|---:|---:|---:|
| 500 mixed strings | 1.182 → 1.168 | 1.844 → 1.743 | 0.577 → 0.371 | 9.6 → 32.2 |
| 20,000 mixed strings | 19.879 → 20.558 | 23.896 → 23.356 | 1.900 → 1.229 | 9.6 → 171.9 |
| 500 records | 6.210 → 6.222 | 7.250 → 7.014 | 0.630 → 0.389 | 9.8 → 70.8 |

Caching does not reliably accelerate a completely new query. It helps when a clause recurs, while retaining much less data than caching every typing prefix. On first use, only a bounded key/history entry remains. On second use, preparation is performed and its tables may be retained. Later uses can reuse those tables. History is capped at 256 entries and 64 KiB, within the overall cache budget. The current scope, cutoff, Boolean membership and ranking always run again in Rust.

## Rejected native optimization

The first index experiment sped up a narrow strict-code benchmark, but its added native code regressed common large mixed logical searches. A partial restoration of contiguous scanning did not remove that regression. Restoring the original native orchestration did. The release therefore drops the extra index instead of accepting that tradeoff. Scoring, grammar, field policies and result membership were not changed by this reversal.

The discarded runs remain available for audit. They are not final-release performance claims. The final native `rust/lib.rs` is byte-for-byte the Round 2 version; the selected 0.7 scoring changes remain in `rust/nearfind.rs` and shared preparation.

## Reproduction and evidence

- [Final paired performance and raw observations](../studies/round3/performance.json).
- [Final cache off/on experiment and exact parity checks](../studies/round3/prepared-clause-cache.json).
- [Post-validation runtime correction and source hashes](../studies/round3/runtime-performance-correction.json).
- [Restored logical-only timing diagnostic](../studies/round3/logical-latency-original-core.json).
- [Archived pre-correction measurements and unchanged comparator samples](../studies/round3/performance-pre-correction.json).

Run `scripts/performance-round3.mjs` with frozen `--baseline` and `--candidate` directories. `--baseline-wasm` supplies a same-compiler rebuild, and `--reuse-comparators` records provenance for unchanged comparator observations. The final report names the exact source and binary hashes.
