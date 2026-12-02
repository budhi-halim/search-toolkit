# Round 2 quality report

The new version substantially improves the weak reorder and short-clause tests. It does **not** improve every metric: some negative-query ranking, protected-result retention and heavily damaged identifiers regress. Those results remain in the published data.

## What was compared

The baseline is the previous published source, commit `9ad1a8449ef254bc17d85345388f496edee0fec5`. The selected candidate is library 0.2.0, Nearfind 0.6.0, with `wordEvidence: 2`, `numericComponentCap: 3.60` and the existing default cutoff **0.53**. The three public methods remain `nearfind`, `logical` and `combined`; proposed naming families have not renamed the API.

Fresh fixture catalogs, mutation seeds, labels and shuffled row order were frozen before any new outcomes. Development results informed selection; the implementation was frozen at **2026-11-27 14:43:34 UTC**, before the first fresh held-out run. No scoring changes were made after opening that held-out set. Runtime source and binary hashes were verified afterward.

There are **9,242 new authored cases**: 4,623 development and 4,619 held out. Together with 7,172 unchanged previous cases, this revision exercises **16,414 authored intent cases**. Each fresh split includes 64 contrast pairs across 16 Latin-script vocabulary pools, 96 structured-identity families, and 32 reorder contexts that reuse contrast vocabulary. Each split also has a 267-case replay against 20,000 strings. These large-catalog replays are not counted as additional independent cases.

This is synthetic, conditional source-intent evaluation. A known source was mutated; the metrics ask whether that authored source is recovered, ranked first or excluded as specified. They are not a universal definition of relevance and are not observed-user accuracy. Many cases share vocabulary families and mutation templates. Language-pool results cannot establish accuracy for an entire language.

## What changed

1. **Reordered phrases can contain one damaged word inside a longer value.** The engine enumerates contiguous word windows and checks all-but-one word agreement, rather than requiring the relevant window to consume the entire field. Existing error costs still score the damaged word. This is not arbitrary recovery when every word is corrupted.
2. **A short word query gets evidence from actual catalog words.** Whole-word alternatives help separate the typo itself from surrounding catalog text. An exact eligible word strengthens competition against nonliteral alternatives; literal substring matches remain recognized. The same eligible catalog and matching predicate apply to positive clauses and `NOT`.
3. **Long digit-containing components have a bounded error allowance.** A shared filename, phone or amount scaffold no longer gives a damaged identifying component an indefinitely larger allowance. This reduces false matches, but loses a few heavily damaged positive identifiers.

The original keyboard-cost matrix remains. A smooth replacement looked promising on old examples but worsened the fresh development evidence, so it was rejected. The grammar, left-to-right Boolean rules, result-count policy and default cutoff remain unchanged.

## Primary evidence: fresh held-out results

“Recovery” is the average fraction of authored target IDs returned per positive query. “Source first” gives credit when the first result is one of those IDs. “Tie-aware first” gives fractional credit when intended and other rows share the highest score; it avoids rewarding a favorable catalog order.

| Measure | Previous | Updated | Denominator |
|---|---:|---:|---:|
| Overall authored source recovery | 80.21% | **93.18%** | 3,874 positive queries |
| Overall source first | 82.78% | **93.52%** | 3,874 positive queries |
| Overall tie-aware first | 83.06% | **93.70%** | 3,874 positive queries |
| Short-contrast recovery | 79.60% | **92.24%** | 2,155 positive queries |
| Reorder plus error: recovery | 52.23% | **86.76%** | 672 positive queries |
| Reorder plus error: tie-aware first | 58.38% | **92.91%** | 672 positive queries |
| Intended negative exclusions applied | 82.27% | **87.64%** | 1,098 negative checks |
| Protected alternatives retained | 96.33% | **96.14%** | 1,089 protected checks |
| Structured identity recovery | 99.43% | **99.24%** | 1,047 positive queries |
| Authored absent identities rejected | 98.44% | **100.00%** | 192 absent queries |

The paired comparison improves recovery on 778 queries and worsens it on 47; 3,049 are unchanged. Intended exclusion improves on 139 queries with no worsened cases in this small-catalog held-out cohort. Protected retention improves on two and worsens on four. These counts describe this fixture set, not independent-user significance tests.

For example, `notebook pnel inventory` now recovers both `panel inventory notebook` and `portable panel inventory notebook refill`. Previously the shorter target was returned while the longer target was missed.

## The remaining low scores

The hardest cases are still short strings with little surviving evidence, especially when they control exclusion.

| Held-out group and measure | Previous | Updated | Queries |
|---|---:|---:|---:|
| Reorder plus deletion: recovery | 45.83% | 78.13% | 96 |
| Reorder plus substitution: recovery | 46.88% | 78.13% | 96 |
| Reorder plus two edits: recovery | 50.00% | 67.71% | 96 |
| Two-edit negative clause: intended exclusion | 32.34% | 35.10% | 128 |
| Deleted-letter negative clause: protected retention | 85.98% | 84.11% | 107 |

Some ambiguities cannot be separated from the typed evidence alone. For instance, `sau` can arise by deleting one letter from either `sapu` or `satu`; `pia` can arise from `pita` or `pipa`. Returning or excluding both helps one authored intent and harms the other. Other failures are ordinary limitations of the scoring model and remain candidates for future improvement. The report does not classify every failure as unavoidable.

The 16 vocabulary pools all improve in aggregate source recovery, but some remain low: Vietnamese 56.63% → 71.50%, Turkish 61.08% → 81.41%, Hungarian 69.32% → 85.99%, and Danish 65.08% → 86.08%. These small, deliberately difficult pools are useful diagnostics, not language-wide performance estimates. No English vocabulary model was introduced.

## Regressions that should stay visible

- In positive-plus-negative short queries, source first falls from **99.82% to 93.76%** and tie-aware first from 99.82% to 94.02% across 545 queries. Better whole-word evidence creates more equally scored context matches; when an intended exclusion is missed, its surviving row can share that top score. This revision improves overall ranking but does not uniformly improve this subgroup.
- Two additional held-out three-edit filenames are missed, reducing structured recovery by 0.19 percentage points. One example is `./records/28etarg/2qneizp.json` for `./records/28e4trh/2qneizp.json`. The stricter numeric-component allowance is the trade-off.
- The old development challenge's protected retention drops from **90.29% to 89.32%**. The old held-out challenge's source-first score drops from 96.53% to 94.79%; its 20,000-string replay drops from 93.75% to 89.58%.

The old ordinary held-out cohort preserves 99.60% recovery, 99.60% source first and 100% protected retention. Its absent-query rejection improves from 97.03% to 99.63%. The previously weak old large-development challenge protected retention improves from **77.14% to 82.86%**, still below 90%.

## The 20,000-string check

For the 267 metadata-selected held-out replays, source recovery rises **76.34% → 95.04%** over 131 positive queries. Intended exclusion rises **67.72% → 73.75%** over 127 checks; protected retention remains **89.68%** over 126 checks. Absent-query rejection rises **94.44% → 98.61%** over 72 queries. Reorder recovery rises 15.63% → 95.31% over 32 cases.

Large-catalog ranking is less conclusive. Overall source first is 41.98% → 45.04%, and tie-aware first is 39.26% → 40.18%. Within broad short-contrast queries, source first declines 22.22% → 17.46% and tie-aware first 19.88% → 11.06%. Many added background rows legitimately match the short context, but the authored expected-ID list names only the planted source rows. These percentages expose source placement; they do not prove that every other returned row is irrelevant. Better ranking for broad short inputs remains an open issue.

## Contracts, parity and reproducibility

All **6,890 query-language contract cases** pass with the selected native engine. All **5,507 measured plain-query comparisons** between `nearfind` and `combined` agree: 2,480 in the fresh small catalogs and 3,027 in the old regression catalogs. Those finite tests support compatibility; they do not claim correctness for every possible expression.

Timing collected incidentally by quality runners is not a performance benchmark. Final runtime measurements, preparation costs and memory are in the separate round-two performance report, measured after model selection without competing evaluation jobs.

Evidence files:

- `studies/round2/PROTOCOL.md` and `fixture-manifest.json`: fixed labels, seeds and payload hashes.
- `studies/round2/model-freeze.json` and `model-verification.json`: selected settings and runtime hashes.
- `studies/round2/evaluation.json`: complete compact aggregate with all fresh pairs, old regressions, weak groups and strong-group declines.
- `studies/round2/comparison-holdout.json`: paired changes and concrete examples.
- The corresponding `.observations.json.gz` files: full returned IDs and score samples, without an engine result-count cap.

The selected version is a substantial improvement for the targeted weak cases. The remaining priority is short, ambiguous clause ranking and exclusion, while preserving the gains in reorder recovery and identity rejection.
