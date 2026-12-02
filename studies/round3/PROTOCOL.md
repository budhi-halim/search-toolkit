# Round 3 evaluation protocol

## Decision made before engine outcomes

The purpose of this round is to improve useful search behavior without buying
hard-case gains by weakening ordinary search or silently hiding intended
alternatives. `docs/ROUND3-PRIORITIES.md` defines the decision policy. Its final
hash and the fixture payload hashes are recorded in `fixture-manifest.json`.
The policy, priorities, catalogs, queries, row orders, target IDs, acceptable
first-place sets, and protection labels were frozen before any search-engine
outcome on the new fixtures.

The published Round 2 implementation is the baseline. All previously viewed
data, including the former Round 2 holdout, is now regression data. The new
holdout remains closed during development selection. Model source/options are
frozen separately before its first run. A new vocabulary split does not turn
related mutations into independent user observations.

## What is new in this fixture set

| Split | Authored queries | Quality queries | Contract queries | Families |
|---|---:|---:|---:|---:|
| Development | 4,170 | 3,670 | 500 | 112 |
| Fresh holdout | 4,203 | 3,700 | 503 | 112 |

Each split contains 32 nearby-word catalogs across 16 Latin-script spelling
pools, 64 structured-identity families across eight categories, and 16
multiple-field record catalogs. Development and holdout target identities are
disjoint. The vocabulary includes natural spellings and artificial contrast
forms; this is not a language dictionary or a language-wide accuracy study.

The word cases exercise literal values, adjacent catalog alternatives, phrase
context, NOT, nested expressions, reordering, single-character substitutions,
insertions, deletions, adjacent swaps, repetition, visual confusions, Unicode
presentation, and two/three-error corruption. Structured categories are names,
addresses, phones, emails, URLs, files, amounts/units, and exact-only codes.
Presentation checks include phone spacing and HTTP/HTTPS/www differences.
These are reproducible authored typing scenarios, not observed usage shares.

The record contracts cover literal parentheses, uppercase operators, left-to-
right logic, distributive phrase affixes, Boolean identities, browse queries,
different-field AND, disabled fields, whole exact code matching, case-sensitive
codes, and externally allowed IDs. Their expected sets come from an independent
literal/set construction, not the engine parser.

There are also 214 development and 216 holdout queries replayed in 20,000-row
mixed catalogs. These are selected by metadata before outcomes. They do not
increase the independent authored-query count. Since the large background can
contain additional legitimate answers, their planted-source ranking is marked
`source-only` and cannot enter the complete-label ranking gate.

## How labels avoid circular score definitions

Membership targets and intended exclusions come from the authored source and
literal task. No search score or cutoff defines correctness. The physical
keyboard model is not used to label candidate relevance.

For core positive word queries, complete first-place sets first honor literal
typed matches. Otherwise all known catalog-word hypotheses within one unit
character edit, including an adjacent transposition, are acceptable; phrase
context must remain contiguous. This is a declared generative assumption, not
proof of a person's unique intent. More severely corrupted inputs retain
conditional source diagnostics instead of claiming unique top relevance.

Some broad membership sets include more values than the preferred top set.
For example, the source string `canvas` is also a substring of `canvass`, but
the query `cavas` is one unit edit from `canvas` and two from `canvass`. Source
recovery and best-candidate availability are therefore reported separately.

A protected alternative is marked identifiable under the one-edit model when
the query is at most one unit edit from its source and more than one from the
alternative. Exact typed literals retain their literal interpretation. Other
protected examples remain conditional, ambiguous intent. Both directions of a
word contrast are exercised. These labels are fixed before scoring, and no
failed case is later demoted to make a score improve.

## Measurements and selection

- Target recovery: fraction of authored intended IDs returned.
- Acceptable first-place credit: fraction of the highest-score tie belonging
  to the complete acceptable-top set. Best-candidate availability is separate.
- Source first place: diagnostic placement of the planted source, including
  cases where the source is not uniquely identifiable.
- Intended exclusion: fraction of authored unwanted IDs removed.
- Protected retention: fraction of authored alternatives that survive.
- Absence rejection: fraction of independently authored absent-identity
  queries that return no matches.

Negative-clause measurements evaluate `NOT subquery` independently with the
same external eligible universe. Failure of a positive clause cannot be
mistaken for a false exclusion. Target recovery includes intended survivors of
combined queries; the report also provides a plain-positive diagnostic that
excludes uppercase NOT queries. Reducing negative matches can properly recover
survivors even when pure-positive membership only decreases.

The decision has zero-error contract checks, separate macro gates for core
recovery, complete core ranking, and identifiable protection, plus 162
predeclared relative-cost profiles. Each component averages within family,
then within category, then across categories. Conventional case-weighted
percentages remain visible. Neither average is a measured production traffic
mix. Every lost case and family remains in the comparison report.

The primary false-exclusion cost includes ambiguous conditional intent. Only
the independently identifiable subset enters the strict protection gate.
Profiles vary the cost of false exclusion from 4–8, missed target from 2–4,
ranking error from 1–2, false no-answer match from 1–3, and stress-case priority
from 0–0.5, with missed exclusion fixed at 1. These are declared engineering
preferences, not estimates of human utility. Selection requires no profile to
worsen and at least one to improve, in addition to all hard gates passing.

The three targeted development scorer candidates are the ranking correction
at the existing competition setting of 1, and that same correction with
competition 1.05 or 1.1. No holdout result is used to select among them.

## Reproduction and provenance

`src/evaluation-round3.js` generates the fixture definitions without importing
the search engine. `scripts/evaluate-round3.mjs` runs a chosen engine root on
the saved, checksum-validated fixtures. `scripts/compare-round3.mjs` compares
identical paired observations. `scripts/priority-metrics.mjs` implements the
published metric and cost formulas. Fixture and metric tests protect the
independent labels and aggregation rules.

The runner records source and WASM hashes, all options, runtime, every returned
ID, score ties, and full observations in compressed JSON. First-place ties use
an absolute 1e-12 score tolerance. Results are never limited by count.
The runner refuses to open the fresh holdout before a model-freeze file exists
and refuses to overwrite an already frozen fixture manifest.

Quality-run timings are incidental. Preparation, actual full-result search,
memory, and independent Fuse/MiniSearch timing belong in the separate recorded
performance report. Statistical claims about independent user traffic cannot
be inferred from repeated mutations of these authored families.
