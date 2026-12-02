# Search language

| Input | Meaning |
|---|---|
| `cheese seasoning` | One literal phrase, with internal spacing retained in logical mode |
| `cheese AND seasoning` | Both conditions, possibly in separate declared fields |
| `(cheese OR bbq) seasoning` | `cheese seasoning OR bbq seasoning` |
| `(cheese AND bbq) seasoning` | `cheese seasoning AND bbq seasoning` |
| `(cheese NOT bbq) seasoning` | `cheese seasoning AND NOT bbq seasoning` |
| `cheese OR bbq NOT creamy` | `(cheese OR bbq) AND NOT creamy` |
| `cheese OR NOT creamy` | Cheese matches, plus anything not matching creamy |
| `Vitamin C (500mg)` | Ordinary text including literal parentheses |
| `salt and pepper` | Ordinary text; lowercase words are not operators |
| `*` or blank input | All externally eligible records |
| `cheese AND *` | Same membership as cheese |
| `C*01` / `C?01` | Literal characters, no inline wildcard expansion |

Only exact uppercase AND, OR, and NOT are recognized, at whitespace/parenthesis
boundaries. Operator and grouping typos are never silently repaired. AND and OR
have equal precedence and group left to right. NOT applies to the next complete
condition; bare `A NOT B` is shorthand for `A AND NOT B`.

Parentheses containing an operator or structural child group are structural;
other parentheses remain literal. Nesting is supported. Groups are classified
from the inside out. Quotes are ordinary searchable characters, not required
syntax. `literal:true` is the escape hatch for strings containing uppercase
operator words or standalone asterisks that must be treated as data.

The earlier group's Boolean structure stays outside when adjacent compound
groups construct phrases. For example:

```text
(cheese OR bbq) (smoked AND spicy)
= (cheese smoked AND cheese spicy) OR (bbq smoked AND bbq spicy)

(NOT cheese) (NOT bbq)
= NOT NOT (the phrase cheese bbq)
= cheese bbq
```

This is the agreed contextual phrase language, not conventional SQL precedence
or an assertion that every human would interpret these unusual cases alike.

## Combined mode

Construct complete phrases first, then fuzzy-match each phrase using Nearfind.
The syntax itself stays exact. Match membership is Boolean: each leaf either
passes its own cutoff or does not. NOT complements that same predicate within
the external eligible universe. It does not have a hidden stricter threshold.

This preserves `A NOT A = empty`, `NOT NOT A = A`, and
`A OR NOT A = all eligible` for membership. A fuzzy exclusion can still remove
a nearby but unintended term, so exclusion quality is evaluated separately.

For ranking, OR uses the strongest successful positive branch. AND uses the
weakest required positive evidence on a successful path. Neutral branches such
as NOT or match-all can satisfy eligibility without adding a score. An
implementation tracks both positive evidence and neutral-path availability;
simply replacing NOT with `1-score` would give misleading rankings.

Purely logical mode is exact, with scores null. Nearfind mode treats the complete
input as one text query. Switching modes does not weaken exact field policies.
