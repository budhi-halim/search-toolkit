# Round 3 implementation decisions

## Scoring: keep the useful placement information

Round 2 added whole-word catalog evidence. Its base score for a literal word in
a longer value used a uniform placement allowance. Consequently `inventory
panel` and `panel inventory` could tie even though the original alignment had
distinguished where the literal occurred.

The selected change preserves the existing alignment/route cost for a literal
single-word occurrence. Whole-word evidence still contributes its zero intrinsic
error and the same catalog competition. All nonliteral cases retain their
previous scoring rule. No language dictionary, special vocabulary pair, extra
negative threshold, or result limit was introduced. Default cutoff stays 0.53.

For an alphabetic query of at least three code points, a route at or below 0.44
is a literal occurrence: the offset routes cost more, and phone, URL, and
multiword reorder routes cannot produce it. The literal route guarantees a
base cost at most 0.44; minimum query scale is 1.2. Its intrinsic error remains
zero. Thus its score is at least exp(-0.44 / 1.2), about 0.693, which is above
the default cutoff. Literal matches cannot be lost. Nonliteral scores, the
best intrinsic score, and exact-word competition are unchanged, so their
membership is unchanged too. Boolean composition uses the same leaf membership.
This is a default-cutoff argument, not a promise at every custom cutoff.

The tested stronger-competition settings 1.05 and 1.1 are retained as rejected
experiments in the evaluation. They do not become the default simply because
they improve some exclusion diagnostics.

## Native exact-index experiment: rejected

A sorted fingerprint index with full string verification made whole-field code
lookups faster. It also slowed broad logical searches through mixed records.
Restoring only the sequential contains traversal did not remove that regression.
A controlled build with the original native execution code restored its timing.
The final release therefore keeps that original execution code and does not
include the exact-index optimization. A small absolute gain on a specialized
lookup was not accepted at the expense of broad logical search.

The scorer and labels did not change during this performance investigation.
The original holdout-validated runtime is preserved; a separate final-runtime
parity check and corrected timing report document removal of the experimental
native optimization. Exact field policies, case, Unicode normalization,
duplicate values, external eligibility, and compact phrase automata remain
unchanged. The experiment and its raw timing samples stay in the archive.

## Repeated clauses: save preparation, recompute the result

The cache is bound to one immutable catalog snapshot. Its key includes the
canonical clause and smart-mode setting; it does not lowercase case-sensitive
identities indiscriminately. First use records a bounded history key. Second
use may admit the prepared arrays; later uses can avoid rebuilding those
arrays. This prevents normal one-off typing prefixes from filling the array
cache. The default total budget is 4 MiB; 0 disables it.

Current eligibility and cutoff are never cached. Native matching, ranking,
Boolean evaluation, and result copying run again. Old entries are evicted
before they could make an otherwise affordable workspace request fail. No
matches are dropped to save time or memory. Counters expose retained typed
arrays and estimated cache accounting separately from committed WASM pages.

## Verification boundaries

Tests cover JS/WASM and fast/compact score agreement, pruning agreement,
multiple cutoffs and scopes, distinct exact identities, Unicode, automata,
cache on/off parity, history bounds, live-update/Worker forwarding, and
scheduler overload. Quality comparisons use independently authored labels;
timing compares full search calls and reports preparation separately.

Large query result sets still cost time to score, sort, and return. A preparation
cache is not a claim that every new fuzzy query becomes faster, and committed
WASM memory is not total application heap usage.
