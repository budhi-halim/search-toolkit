# Round 2: preserve established quality and investigate weak cases

## Fixed comparison

The previous project snapshot is the baseline: source commit `9ad1a8449ef254bc17d85345388f496edee0fec5`, Nearfind preparation0.5.2 and WASM hash `b937662efa37a99067716118637ae5662fb5469681b84f984924e1ddfc3f7d2f`. The previous development and holdout sets are now regression data. Their labels and original reported metrics remain unchanged, including ambiguous failures.

Fresh fixture generation imports no search engine. Run `node scripts/evaluate-round2.mjs --freeze-only` before new-model outcomes. This writes materialized, compressed development and holdout catalogs/cases with payload hashes. Evaluation consumes these frozen files rather than regenerating or selecting examples from results.

## New coverage

Each split contains64 contrast pairs across16 Latin-script vocabulary pools. Both members of a pair serve as the intended source, and every catalog is shuffled with a fixed seed. There are96 structured-identity families, emphasizing24 phone and24 amount families, with12 each for emails, URLs, filenames and reference strings. Another32 contexts specifically probe reordered phrases combined with internal typing errors; these reuse a subset of the contrast vocabulary and are not claimed as32 independent language samples.

Mutations include generic substitutions, keyboard-neighbor substitutions, insertion, deletion, transposition, repeated characters, visual confusion, shift errors, two/three edits and Unicode presentation where applicable. Absence queries include independent identities and different identifying payloads embedded in the same scaffold. Phone/amount far-payload cases require at least four changed digits. A separate unknown-intent diagnostic preserves closer shared-scaffold inputs that could plausibly be multi-character typos.

A controlled20,000-string check includes every fixture anchor and deterministic general-catalog distractors. Its query selection is based only on category and mutation metadata, before outcomes. It re-executes existing cases at scale and is not counted as new independent intent evidence.

## Avoiding misleading ranking and exclusion reports

Ordinary top1 depends on catalog order when scores tie. In the previous hard examples, several source/alternative pairs had exactly equal scores while the intended entries happened to appear first. The new fixtures shuffle order before outcomes and additionally report **tie-aware top1**: the fraction of authored intended IDs among all returned candidates sharing the maximum score, using a tolerance of1e-12. A tied answer does not get full credit merely because its intended row was placed first. Ordinary top1, source recall, reciprocal rank and top-score tie frequency remain visible.

Negative clauses are evaluated independently against the same eligible catalog for exclusion and protected-retention statistics. This avoids counting a missed positive clause as a false exclusion. Only one negative measurement is created per mutation/direction; its presentation alternates between negative-only and positive-plus-negative forms.

Fresh queries that literally occur in a protected alternative, or shrink below two code points, are marked as ambiguity diagnostics before any engine result is read. This is a language-contract distinction, not a score-derived relevance rule. Previous failures are never removed by that new classification. Generic corruption may still leave multiple physically plausible sources; source-intent percentages remain conditional, not objective knowledge of a user's mind.

## Freeze and acceptance process

1. Freeze fresh fixtures and their catalog order.
2. Run the baseline on fresh DEVELOPMENT and the unchanged old regression cases.
3. Investigate weak categories with the development evidence. Protect groups already above90%; report any decrease explicitly rather than hiding it in an aggregate.
4. Freeze the selected implementation and options.
5. Run both baseline and candidate against fresh HOLDOUT once. Do not tune from those outcomes while describing that set as unseen. If a correctness bug requires a repair, label the reused holdout as regression evidence.
6. Measure preparation and actual search runtime separately after model selection, with no competing CPU-heavy work.

A single aggregate cannot certify improvement. Report per-cohort/per-category recall, tie-aware and ordinary ranking, intended exclusions, protected retention, absence rejection, family counts and concrete failures. The large-catalog sample and rare conditional ambiguity cases remain visible even if they lower headline numbers. Source hashes must include shared JavaScript preparation as well as Rust/WASM, because either may change the scoring behavior.
