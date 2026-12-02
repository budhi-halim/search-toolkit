# Round 3 result: improve ordering while protecting the useful matches

The selected revision corrects ranking and keeps the previous competition
strength and 0.53 cutoff. It passes the predeclared development and fresh
holdout gates. It changes no returned membership set in the new development,
new holdout, or their 20,000-entry replays. Recovery and exclusion decisions
therefore stay the same on these comparisons.

The quality gain is better ordering, including a modest improvement on fully
labeled ordinary cases. It is not a claim that sensitivity or specificity
increased. Two more aggressive competition settings improved some protection
figures but lost valuable recovery, and were rejected.

## What changed in the scoring

The earlier catalog-word evidence could give a literal word inside a longer
value the same cost as a better-placed literal occurrence. That flattened an
existing ranking distinction. The correction retains the original position
cost for literal single-word matches, while preserving catalog competition and
the existing typo-handling rules. The Rust/WASM and JavaScript scorers implement
the same correction.

For example, a damaged exclusion in `dispatch NOT bajskt` may fail to remove
every authored unwanted `basket` row. Previously, `basket gasket dispatch
shared` could tie `dispatch receipt` and appear first. The correction places
`dispatch receipt` first because the positive literal query starts there.
The damaged negative still produces the same exclusion decision. This is
better survivor ordering for that authored task, rather than improved decoding
of the heavily corrupted negative word.

## Fresh validation, with importance kept separate

Development contains 4,170 authored queries; fresh holdout contains 4,203.
Together they contain 7,370 quality tasks and 1,003 exact/grammar/field/scope
contracts. The holdout was first evaluated only after model/runtime hashes were
frozen. An additional 9,242 previously viewed Round 2 queries remain regression
tests. The total is 17,615 authored queries, plus 430 large-catalog replays that
do not add new independent cases.

The required quality checks use equal category/family macro averages. Their
purpose is to prevent many mutations of one family from determining priority.

| Fresh holdout gate | Baseline | Selected | Outcome |
|---|---:|---:|---|
| Core target recovery | 99.8254% | 99.8254% | Preserved |
| Core acceptable first choice, ties shared | 99.9365% | 99.9539% | Improved |
| Identifiable protected alternatives retained | 98.7024% | 98.7024% | Preserved |
| Contract/literal/full-value errors | 0 | 0 | Passed |
| Plain typo / combined result disagreement | 0 | 0 | Passed |

Every one of the 162 predeclared importance profiles improves on both fresh
development and holdout. On holdout the loss reduction ranges from 0.000175 to
0.015501 units. These are alternative engineering priorities applied to the
same observations, not 162 independent experiments or accuracy percentages.
The zero-stress profiles also improve, so the decision does not depend on
counting the largest gains on the hardest inputs.

## Ordinary percentages and what they mean

The following are per-query descriptive averages, not the category-balanced
gate percentages above. Different metrics apply to different subsets.

| Fresh holdout measure | Applicable queries | Baseline | Selected |
|---|---:|---:|---:|
| Authored target recovery | 2,904 | 93.638% | 93.638% |
| An acceptable top candidate is available | 2,312 | 99.870% | 99.870% |
| Acceptable top candidate actually first | 2,312 | 99.784% | 99.784% |
| Acceptable top credit with ties shared | 2,312 | 99.663% | 99.766% |
| Authored source actually first | 2,904 | 92.321% | 93.629% |
| Authored source credit with ties shared | 2,904 | 91.582% | 93.533% |
| Intended exclusions applied | 1,368 | 84.686% | 84.686% |
| Authored protected alternatives retained | 1,368 | 95.894% | 95.894% |
| Identifiable protected alternatives retained | 1,053 | 98.908% | 98.908% |
| Independently authored absent values rejected | 56 | 100% | 100% |

The larger source-ranking gains are conditional on the authored source. They
include cases where several intentions remain plausible. Complete-label
ranking instead credits every candidate specified by the independent model.
Its gain is smaller and should not be described as a two-point improvement in
objective accuracy.

There are 38 improved and zero worsened actual source-first cases on fresh
holdout. Tie-aware source credit improves on 118 cases and worsens on none.
Complete-label tie credit improves on five cases and worsens on none. No
measured family declines on either fresh small-catalog split.

## Results by task priority

| Holdout tier | Quality cases | Target recovery | Conditional source first, before → after | Intended exclusion | Protected retention |
|---|---:|---:|---:|---:|---:|
| Core | 2,761 | 98.993% | 98.710% → 98.806% | 98.966% | 96.028% |
| Extended | 251 | 96.149% | 98.805% → 98.805% | Not measured | Not measured |
| Stress | 688 | 72.500% | 65.536% → 71.964% | 22.656% | 95.313% |

The metric denominators are smaller than each tier's case count when a task
does not ask that question. For example, only 23 stress queries have complete
ranking labels; their 100% acceptable-top credit does not describe all 688
stress cases. The complete report records each denominator.

The low stress exclusion rate remains a real limitation of the authored
generator. Most extremely damaged short negative words have insufficient
evidence to identify the intended source reliably. This release does not solve
that problem. The gain shown above moves better surviving values first while
preserving the measured exclusion behavior.

## Why the more aggressive candidates were rejected

Increasing competition from 1 to 1.1 raised development protected retention
from 95.461% to 96.205%. However, plain-positive recovery fell from 92.754% to
92.141%, and reordered phrases lost intended rows. Every importance profile
worsened. The smaller increase to 1.05 also failed the core recovery gate.
Those changes are not made the default just because one number improves.

Higher competition can restore targets in a combined NOT query by excluding
fewer alternatives. That explains its improved combined recovery on several
Hungarian contrasts; it did not add any positive-only fuzzy match. The report
separates plain-positive recovery so this effect cannot disguise its costs.
`EXPERIMENTS.md` and `experiments.json` retain every rejected option and its
paired outcomes.

## Scale results and their losses

At 20,000 entries, the selected holdout replay retains 100% target recovery,
100% intended exclusion, and 99.457% protected retention. These are unchanged.
Conditional source-first placement rises from 83.065% to 86.290%, and tie-aware
source credit rises from 82.316% to 86.694%.

There are also six actual source-first losses versus ten wins, and two
tie-credit losses versus thirty wins. They remain in the report. These are
broad `context NOT typo` queries whose new first item can be an equally literal
background value or a duplicate text from a different family. For example,
`reserva NOT farlo` now starts with another family's identical `reserva
receipt`; `depo NOT çatna` can start with `depozit receipt`, a literal prefix
match. The planted-source labels were marked incomplete before any outcome,
so these order changes do not become claims of uniquely correct relevance.
They are not relabeled after seeing results.

All large-catalog membership sets are unchanged. The complete-label ranking
component is unavailable there, and every measured importance profile is
unchanged. These replays validate scale behavior; they are not another model
selection round requiring improvement on already-perfect components.

## Previous results still hold

On the old Round 2 development/regression split, source-first rises from
93.637% to 94.436%. On the old holdout, now also regression data, it rises from
93.521% to 94.373%. Recovery, intended exclusion, protection, and absence
rejection are identical. No old Round 2 case loses source-first or tie-aware
source credit. The old reports remain intact.

## Limits and evidence files

The fixtures span 16 Latin-script spelling pools and common database value
types, but they remain small authored pools with shared templates. Their
frequencies are not production usage, and they do not establish language-wide
accuracy. The scores are similarities, not calibrated probabilities.
No conventional precision or specificity claim is inferred from the planted
source labels.

`evaluation.json` provides the UI-ready combined report. The paired comparison
files retain every family decline and changed case. Compressed observations
contain all returned IDs; fixture and model manifests preserve provenance.
`PROTOCOL.md` and `docs/ROUND3-PRIORITIES.md` explain the independent labels,
ambiguity assumptions, gates and cost profiles.

Preparation, full search latency, memory, and Fuse/MiniSearch durations are in
the separate `performance.json` report. Quality-run elapsed times are not used
to claim a performance gain.

## Final runtime validation after the performance decision

The original model freeze and primary quality reports remain unchanged. After
that holdout evaluation, performance measurements found that an experimental
native exact-field index slowed the more common large mixed logical workload.
The final release therefore restores the original Round 2 native orchestration
in `rust/lib.rs`. The selected 0.7 scorer, JavaScript preparation cache, grammar,
cutoff, labels, and model-selection decision remain unchanged. This is a
post-validation performance reversion, not a new scorer selected on holdout.

The final release runtime was compared directly with the originally validated
runtime on all 4,203 frozen holdout cases and the 216 selected 20,000-entry
holdout replays. Including every configured search mode and independent
negative-clause check, this produced **8,523 complete comparisons covering
3,068,954 returned match rows, with zero differences**. Status and full ordered
match objects, including every ID and exact score, agree without a tolerance or
result cap. Whole-cohort output hashes also agree. Both snapshots' source hashes
were verified before and after the comparison.

The final WASM SHA-256 is
`929662a34ea49d7829e1685417733084e75b800c69ea1e41c15eba7a7f157750`.
`final-runtime-validation.json` records both runtimes, all source hashes, counts,
output digests, options, and fixture hashes. `runtime-performance-correction.json`
records the performance decision and rejected intermediate experiments.
The original `model-freeze.json` remains the record of what was frozen before
the first fresh holdout run. The reused holdout now serves as regression
evidence for this execution change; it is not represented as a second unseen
validation. None of the quality metrics above was replaced or retuned.
