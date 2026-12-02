# Round 3: decide which trade-offs are acceptable

This policy is written before selecting the next scorer. Its purpose is to
prevent a large gain on a less important stress test from concealing damage to
ordinary search. The previous published revision is the comparison baseline.

## Importance comes from the consequence of an error

The library has no production query logs or application-specific error costs.
Consequently, neither the number of generated tests nor a numerical weight is
an estimate of real usage frequency. The following priorities are explicit
engineering judgments for a general-purpose search library. A particular
application can reasonably place different importance on them.

| Priority | What it covers | Why it matters |
|---|---|---|
| Required contract | External eligibility, field policies, literal/grammar rules, Boolean identities, completed-result parity | A search must obey the developer's declared rules. A quality gain cannot compensate for violating them. |
| Core user experience | Exact input, ordinary one-error recovery, ranking with identifiable intent, preserving alternatives that should survive an exclusion | These are central promises of the library. Losing an intended result or silently hiding it is more disruptive than returning an additional plausible result. |
| Extended recovery | Reordering, longer inputs with multiple errors, and other recoverable combinations | Valuable improvements, provided the core experience remains reliable. |
| Ambiguous stress | Very short inputs with multiple errors, heavily damaged identities, and broad queries with many plausible sources | Useful diagnostics, but limited surviving evidence makes one authored source less authoritative. A low percentage alone does not make this the highest-value optimization target. |

“Core” does not mean empirically most frequent: no such frequency has been
measured. Similarly, a protected alternative can remain important in an unusual
query. Cases are classified using their task and generative metadata before
reading engine outcomes; a failure is never demoted because it hurts a score.

## Required checks and non-regression gates

A candidate must satisfy these checks before any weighted total can favor it:

1. **Contract checks pass completely.** No unauthorized rows or disabled fields
   become searchable; exact-only fields retain their declared extent and case
   behavior; grammar and Boolean identities remain correct; plain combined
   queries agree with the typo-only function; fast and compact preserve the
   same completed-query result semantics. Explicit complexity/memory errors
   remain errors rather than silently truncated match sets.
2. **Exact-input promises hold.** Authored literal matches remain available,
   and a full-field exact match is not ranked below a nonliteral approximation.
   Typo-aware mode may still return additional approximate results. This gate
   does not redefine fuzzy search as an exact-only result set.
3. **Core target recovery does not decrease.** Exact and ordinary one-error
   cases have a separate gate, using labels fixed before outcomes.
4. **Identifiable protected-result retention does not decrease.** A gain in
   difficult exclusion recall cannot buy a decline in this aggregate. This
   gate includes every identifiable protected case, across all priorities;
   it is not restricted to the core tier.
5. **Core ranking does not decrease where ranking labels are complete.** The
   complete set of acceptable top choices must be authored in advance. Ranking
   of one planted source in a large background catalog is reported separately.

The three quality gates use category/family macro-averages, not the number of
template variants. Every predeclared category, typo family, and vocabulary pool
also receives a before/after table. Lost cases and lost families remain visible
even if the primary aggregate passes. A small subgroup is not dismissed because
the overall score improved, nor treated as a population estimate from a handful
of related examples. Gate comparisons tolerate only numerical roundoff, not an
undisclosed percentage-point regression allowance.

If no scorer change meets the gates, the defensible release is a performance or
memory improvement with preserved scoring. A failed quality experiment remains
an experiment rather than becoming the default.

## Outcome labels and metrics

The evaluation uses task-defined IDs, not the scorer's threshold, to specify
intent. New cases carry a priority of `core`, `extended`, or `stress` and a
ranking-label status of `complete`, `source-only`, or `ambiguous`.

- `expectedIds`: authored targets whose recovery is measured.
- `acceptableTopIds`: all authored equally acceptable first choices when the
  small-catalog ranking labels are complete. This can differ from source IDs.
- `blockedIds`: values the authored negative clause is intended to remove.
- `protectedIds`: values the authored negative clause is intended to retain.
- Declared-absence cases have an empty `expectedIds` array and no source target.

For the close-word fixtures, `protectedLabel` is
`identifiable-under-one-edit-model` when the typed input lies within one
unweighted adjacent-transposition edit of the authored source and more than
one such edit from each protected alternative. Exact-input cases retain their
literal interpretation. This label qualifies for the protected-retention gate.
It is an explicit generative assumption, not proof of a real person's intent;
the edit count is calculated independently of the search scorer. Equal or
closer alternative hypotheses are marked `ambiguous` before scoring. Heavily
corrupted inputs remain conditional intent diagnostics. A single physical
typing action can also require more than one character edit, so this rule does
not claim to identify every recoverable case.

Complete ranking sets include all plausible alternatives under the declared
model. Literal typed matches take preference where applicable; otherwise all
one-edit lexical hypotheses qualify, with the adjoining phrase context
preserved for phrase queries. Literal collisions receive a separate literal
preservation case rather than a claim that the original planted source is the
only correct first result. When a negative clause remains ambiguous, its
source-intent ranking is diagnostic rather than part of the ranking gate.

For positive cases, target recovery is the fraction of expected IDs returned.
Tie-aware first-place credit is the fraction of the highest-score tie belonging
to the acceptable top set. Source membership and preferred top choices can
differ: a substring target can occur in a longer word that needs more edits
than the best complete word. Do not pad the acceptable top set to make those
sets identical. Source-only and ambiguous ranking are retained as diagnostics;
they cannot support the core ranking gate or its weighted loss.

The loss components are:

| Component | Definition | Consequence |
|---|---|---|
| M: missed target | 1 − target recovery | An authored target is absent. |
| R: ranking error | max(0, any-acceptable-top-candidate-recovered − tie-aware first credit) | A preferred candidate is available but the first choice is worse. Missing every preferred candidate is reported separately, rather than being presented as an ordering error. |
| F: false exclusion | 1 − protected retention | The negative clause hides an alternative intended to remain. |
| E: missed exclusion | 1 − intended exclusion | A result intended to be excluded remains visible. |
| A: false match on declared absence | 1 − absence rejection | An authored no-answer query returns something. |

Negative-clause metrics are evaluated independently against the same external
eligible universe, so failure of a positive clause cannot masquerade as a false
exclusion. The actual engine continues to use **one matching predicate and one
cutoff for both positive and negative clauses**. Cost-sensitive evaluation does
not introduce a separate negative threshold.

The primary F loss includes **all authored protected outcomes**, including
ambiguous ones. Those outcomes are conditional on the source used to generate
the test, not objective human relevance. Keeping them in the cost analysis
prevents difficult false exclusions from silently acquiring zero importance.
Both directions of each close-word pair are tested so that one chosen source
does not receive a privileged interpretation. The identifiable-only F result
is reported separately; an additional cost grid using that subset is a
sensitivity analysis, not a replacement for the primary grid. Only identifiable
protection participates in the strict non-regression gate.

## Robustness across declared cost choices

After the gates pass, evaluate the candidate across a predeclared cost grid:

| Loss component | Relative costs to examine |
|---|---|
| False exclusion F | 4, 6, 8 |
| Missed target M | 2, 3, 4 |
| Ranking error R | 1, 2 |
| Missed exclusion E | 1 |
| False match on declared absence A | 1, 2, 3 |

These 54 combinations test how the decision changes when silently losing an
intended option is considered four to eight times as costly as leaving one
unwanted option visible. They are chosen policy values, not measured human
utilities. They do not claim that every extra result has the same cost.

For each applicable loss component and priority, first average within a family,
then average those family means within each category, then average category
means. Use identical category/family membership for both versions. Report the
denominators. An unmeasured component is marked unavailable, not presented as
perfect performance.

For a cost vector w, define L(priority) as the sum of its measured component
rates multiplied by their respective costs. Compare:

`L(core) + 0.5 × L(extended) + s × L(stress)`

for `s = 0, 0.25, 0.5`. This creates 162 policy profiles. The priority factors
are also engineering judgments. The zero-stress profile asks whether the change
still helps when none of the benefit from the hardest stress tests is counted.
They are not assumed percentages of production traffic.

A proposed general default must not worsen loss in any declared profile and
must strictly improve at least one, in addition to passing the core gates.
Show the full profile range and the failed gates for rejected candidates. Do
not select a favorable profile after viewing the results. With these linear
losses, the grid includes all endpoints of the declared cost ranges, so checking
the endpoints also bounds every interpolated cost choice within those ranges.
That guarantee applies to this measured fixture vector, not unknown future
traffic or all imaginable utility functions.

The user's illustrative trade-off makes the reason clear: a four-point loss on
A versus a fifteen-point gain on B becomes unfavorable once the effective
importance of A exceeds 15/4 = 3.75 times B. An unweighted accuracy average
cannot settle that decision.

## Data handling and final decision

Fresh development and held-out catalogs, labels, row order, and priority
metadata are frozen before engine outcomes. Select changes using development
and previous regression data. Freeze model options and runtime hashes before
opening the new held-out split. Reapply the same gates and profiles on held-out
data. A failed validation cannot be relabeled as successful by changing weights,
thresholds, or case classifications afterward.

Report conventional accuracy components alongside the policy result. The
weighted loss is a decision aid, not a new universal accuracy percentage. Keep
the published Round 2 results intact, including their strong-group losses and
their conditional-ranking limitations.

Measure preparation, full search time, and memory separately after model
selection. Compare the same workload and preserve all matches. A faster scorer
cannot compensate for failing the required contracts or the core quality gates.
If several candidates pass, prefer the one with stronger quality across the
declared profiles, then the faster/lower-memory implementation. Do not infer a
speed advantage from small timing differences alone.
