# Combined search evaluation protocol

The catalog and intent fixtures are authored independently of the scorer. Their source does not import a production search engine or derive labels from a score threshold. The design was written before the first unified-engine evaluation.

## Three different questions

1. **Language contract:** generated Boolean expression trees are evaluated by a small independent exact-substring oracle. Explicit cases cover phrase construction, left-to-right operators, literal parentheses, exact codes, disabled fields, cross-field conditions and eligible-universe complements. This is deterministic rule correctness, not human relevance accuracy.
2. **Retrieval usefulness:** the source identity of an authored query is known. After controlled mutations, measure whether those identities remain in the results, whether a source appears first, reciprocal rank, intended exclusions, and retention of explicitly protected alternatives. This measures the stated synthetic intent convention. It does not prove that every additional result is irrelevant.
3. **Performance:** measure preparation separately from complete search calls. Report mean, sample standard deviation and p95 across 60 query strings and repeated rounds. Native time is a breakdown, not the headline search time. Run benchmarks without concurrent CPU-heavy tests.

## Coverage and split

There are 96 source families per split, covering twelve database categories: products, names, phone numbers, emails, URLs, codes, postal addresses, paths, organizations, amounts, timestamps and everyday phrases. The development split uses eight Latin-script vocabulary pools; the holdout uses eight different vocabulary pools. Queries also run in independent type-specific lists, a heterogeneous one-dimensional list, and multi-field records. Holdout is run only after development findings are reviewed and the implementation is frozen. If a holdout failure causes an implementation change, it becomes regression data and must not be described as an untouched holdout.

Each split contains more than 3,000 intent cases. Mutation families include uniform substitution, keyboard-neighbor substitution, insertion, deletion, repeated characters, adjacent transposition, accidental shift, visual confusion, separators, two and three edits, canonical Unicode presentation, and clean queries. Not every mutation applies to every string. A separate stress set corrupts every letter/digit; another set reports short fragments and exact-other-identity collisions without pretending there is one objective answer.

Positive, OR, NOT, positive-plus-exclusion and multi-field AND queries use the same catalog-dependent leaf scorer. The evaluator also checks that ordinary operator-free combined queries exactly match Nearfind in membership, order and score. Exact product-code fields intentionally reject misspellings, partial codes and case changes.

## What the measures mean

- **Source recall:** average fraction of authored source IDs returned for each positive query. **Any-source recall:** at least one source returned.
- **Top 1 / Top 5 / MRR:** placement of the first authored source. These are evaluation measures; the engine never caps its results at five.
- **Intended exclusion:** fraction of specified blocked IDs removed by a NOT query.
- **Protected retention:** fraction of explicitly protected alternatives retained. Its complement is a deliberately focused false-exclusion rate. This avoids a huge catalog of easy true negatives hiding a poor exclusion rule.
- **No-answer rejection:** fraction of declared absent identities or intentionally invalid exact-code queries that return nothing. The labels are a task convention, especially for approximate identifiers; they are not mathematically certain user intent.
- **Mean results returned:** a transparent breadth measure, not an accuracy score.

No universal "accuracy" score mixes these denominators. Separate category, typo, layout and query-kind breakdowns expose weak spots. Examples of misses are retained in the machine-readable report rather than removed from the evaluated set.

Exclusion and protected-retention measurements evaluate the negative predicate independently against the same frozen eligible universe. This prevents a misspelled positive condition from being misreported as a false exclusion caused by NOT. The complete query's protected retention is reported separately. A dedicated hard cohort tests short neighboring words, multiple misspelled conditions, unfinished input, phrase affixes, reorderings and longer operator chains. Exact literal substrings of a protected alternative are classified as ambiguity diagnostics: for example, `NOT bee` must remove both `beef` and `beer` under the agreed substring language, regardless of which source produced a synthetic deletion.

## Controls and limits

All modes use the same authorized catalog snapshot, field policies and external eligibility mask. The default cutoff is fixed at 0.53. There is no post-query top-k truncation. Fast mode is the default; compact remains an explicit option. Whole-query sorting and result conversion are counted in API time. Cold catalog preparation, WASM committed memory, per-query shared JavaScript preparation and native execution are reported separately when available.

Fuse 7.5.0 and MiniSearch 7.2.0 receive the same ordinary-text timing cohort, with disclosed settings. They are timing references rather than feature-equivalent implementations of this custom Boolean language. Records are flattened only for those baseline timing adapters, and that limitation must remain visible.

Synthetic families share templates, and mutations are not sampled from observed users. Percentages and standard deviations are descriptive. This study does not establish population error rates, significance, universal superiority, or a calibrated probability of user intent. Authored exact contracts should pass completely. Retrieval regressions against the accepted Nearfind scorer and excessive protected-result exclusions require investigation before release.

## Large-catalog check and audit trail

The 20,000-string check installs every frozen mixed-list and challenge anchor, then fills the remaining rows with the general demo catalog. Before seeing results it selects twelve ordinary cases per category and one absent query per category, followed by predefined short-negation, multiple-clause, chain and reorder challenge cases. The ordinary and hard summaries stay separate. This is a focused size/distractor check, not thousands of independently observed users.

An initial development-only fixture audit found that a supposedly absent timestamp had accidentally also been inserted as a distractor. The absent-value generator was corrected and an assertion now requires every declared-absent query to be absent verbatim. Another audit removed literal protected-word substring collisions from the scored hard cohort and retained them as ambiguity diagnostics. Neither correction used scores to define relevance. The corrected fixtures and before-improvement results were saved before changing the scorer. Shared JavaScript route preparation is part of the scorer; its source hash must accompany the WASM hash when comparing versions.
