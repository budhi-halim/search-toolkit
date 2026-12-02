# Implementation boundary and compatibility

One WASM instance owns a Nearfind 0.6.0 index and an exact-field catalog. A whole
query arrives as one compact packet. Rust scores its leaves under one frozen
eligibility mask, takes the maximum match per record across searchable fields,
evaluates the Boolean DAG, combines positive evidence with neutral-path state,
and sorts the final result once. No per-candidate callback crosses into JS.

The weighted alignment remains the foundation. Round 2 adds a word-reordering
route for contiguous windows with at most one damaged word; the other words
must agree, including multiplicities. Fast mode indexes word positions;
compact mode scans the same prepared words. Both consider every qualifying
window, charge the same boundary/displacement costs, and score the damaged word
with whole-word alignment. There is no arbitrary window shortlist.

For a query that is one alphabetic word of at least three characters, catalog
word evidence supplements whole-value alignment. It scores candidate words on
their own, so a correct nearby word inside a long value is not treated as a
weak full-record match. Competition compares word error separately from the
surrounding-text penalty. An eligible exact word strengthens the penalty for
nonliteral alternatives; literal occurrences inside a longer token retain
their literal evidence. This uses Unicode letter/mark categories and catalog
contents, not an English vocabulary. It is a heuristic similarity model, not
a calibrated probability or a complete model of human typing.

The maximum allowance scale for a component containing digits is 3.6. This
prevents a long numeric component or intact surrounding text from granting an
excessive error allowance. Short-component scales remain as before. The default
cutoff is still 0.53. This can reject severely damaged identifiers that the
previous version accepted; the evaluation reports that trade-off explicitly.

Its internal result sort is bypassed during batched leaf evaluation because
only the final combined result order is needed. Repeated identical leaves share
their evaluation. There is no fixed top-k candidate shortlist or final cap.

JavaScript retains the existing phrase parser and Nearfind's Unicode/cost/route
preparation. The integration therefore combines the heavy search and result
logic inside Rust without pretending that all preparation has moved to Rust.
This boundary is measured in the benchmark: full query time is the headline,
with native execution shown separately. Python embeds that same preparation and parser in QuickJS and compiles the Rust
engine natively through PyO3. The transfer adapter relocates the existing packed
query buffers into aligned host memory; matching and Boolean evaluation remain
in the shared Rust implementation. Portable libm scoring avoids host-library
rounding differences that could reorder tied results.

## Scoring scope

Nearfind includes competition with the best eligible candidate. Narrowing the
catalog to the results of A before scoring B would change B's scores. All leaves
therefore see the same caller-supplied eligibility mask for the whole request.
AND/NOT evaluation does not feed an intermediate mask back into the scorer.
Preparation-time component statistics still describe the prepared snapshot.
Eligible exact-word competition also respects that external mask. A negative
leaf uses the same scoring predicate and cutoff as a positive leaf: NOT is its
Boolean complement. There is no separate, more sensitive exclusion scorer.

## Fast versus compact

Compact walks prepared strings separately. Fast shares dynamic-programming work
for common string prefixes using a trie. Both use the same scoring recurrence,
same safe bounds, and same completed result semantics. Fast is the default;
compact is an explicit memory choice. There is no auto picker.

Native fast mode no longer stores the redundant flat scan representation.
Component-distance caches retain only tokens reused across values; unique
tokens produce the same values by direct calculation. Exact-field storage
keeps only the case-policy-selected string. These changes reduce native memory
without changing the scores or result membership. WASM committed memory is a
high-water allocation and need not shrink when an individual buffer is freed.

## Memory limits

The ordinary logical engine keeps large positive phrase combinations compact
with an exact NFA. Combined search must materialize complete fuzzy phrases to
preserve Nearfind's whole-phrase scaling and components. Excessive construction
returns a diagnostic, never a truncated candidate/result list. Query workspace
also has an explicit budget. Its conservative estimate covers the batch/row
tables, substitution tables, and retained native component, word-evidence, and
DP workspaces. It is not a bound on total browser heap. A request that exceeds
it returns `too_complex`; it does not silently truncate results. Normal UI
pagination does not limit engine results.

## What is tested

The committed studies separate language-contract agreement, Nearfind-score
parity, realistic synthetic retrieval, hard/ambiguous stress cases, and speed.
Human relevance is not defined using the algorithm's threshold. Authored intent
IDs and independent semantic models determine evaluation labels. Metrics must
be read with their denominators and category/split descriptions.

Round 2 selects its model using only the fresh development split. A model-freeze
record identifies the runtime hashes before the new held-out split is opened.
The earlier held-out data is retained as regression evidence. Authored-source
ranking is reported separately from target recovery, intended exclusion, and
protected-result retention; several catalog entries can be plausible for the
same typo. Tie-aware ranking prevents catalog order from receiving full credit
when several rows share the best score.
