# Development decisions: a gain is useful only if its cost is acceptable

The ranking correction at the existing competition setting of 1 is selected.
Two attempts to strengthen relative competition are rejected. All three use
the same 0.53 cutoff. These decisions precede fresh held-out evaluation.

| Development result | Published baseline | Ranking correction, competition 1 | Competition 1.05 | Competition 1.1 |
|---|---:|---:|---:|---:|
| Conditional source placed first | 92.100% | **94.109%** | 94.109% | 94.109% |
| Complete-label first-place tie credit | 99.742% | **99.835%** | 99.835% | 99.835% |
| Plain-positive target recovery | 92.754% | **92.754%** | 92.498% | 92.141% |
| Conditional protected retention | 95.461% | **95.461%** | 95.511% | 96.205% |
| Primary cost profiles improved / 162 | — | **162** | 0 | 0 |
| Primary cost profiles worsened / 162 | — | **0** | 162 | 162 |
| Membership sets changed / 4,170 | — | **0** | 18 | 57 |

The percentages above are conventional case averages for readability. The
selection policy uses category/family macro-averages and separate gates.
The primary decision loss decreases by 0.000179–0.000357 across the 162
profiles for the selected change. This is a modest gain on already strong
complete-label ranking; it is not a two-point gain in objective accuracy.
The larger source-first gain includes difficult or ambiguous cases where the
authored source is a conditional preference, not the only possible answer.

At competition 1.05, the core recovery gate fails. At 1.1, macro recovery and
identifiable protection improve, but every full cost profile still worsens.
The loss increases by 0.01742–0.05478 at 1.1 because the extra protection comes
with positive retrieval losses and weaker reordered-phrase recovery. Both
candidates preserve the contract checks, but that alone does not justify them.

This is also why total target recovery can appear to improve when competition
is stronger. In `raktár NOT almaa`, a narrower fuzzy-negative match lets intended
`álma` rows survive. That legitimately improves combined-query recovery. It
does not mean that stronger competition added a positive fuzzy match: the
comparison found zero positive-only membership additions. Seven core negative
queries account for these restored survivors. A separate plain-positive
diagnostic prevents the two effects being confused.

Some concrete costs of stronger competition were visible immediately.
`cangvas` loses one authored substring target from its seven-target membership
set. At 1.1, `prta` also loses one of five source-membership rows. Reordered
phrases such as `opslag kmer`, `opslag hame`, `opslag stol`, and `opslag saal`
lose half to two-thirds of their intended rows. These losses are retained in
the reports, even though their best source may still appear first.

The selected correction has no membership changes on the new development set
and no measured family decline. On the two old Round 2 regression splits,
source-first ranking improves from 93.637% to 94.436% and from 93.521% to
94.373%. Their recovery, protection, intended exclusions, and absence rejection
stay identical. No old Round 2 case loses first-place or tie-aware source credit.

The machine-readable experiment report is `experiments.json`; each candidate
also has its full paired comparison and raw observations. It is possible for a
different application's costs to justify a different setting, but the general
default should not adopt these rejected settings under the declared policy.
