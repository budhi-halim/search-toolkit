# Input policy and validation

The default policy applies Unicode NFC to query text and searchable values. It preserves literal spacing, punctuation, case, accents, and operators. Matching normalization remains the engine's responsibility. It does not HTML-escape, interpret markup, remove arbitrary punctuation, or repair operator names.

Use the default when your application accepts ordinary text and wants canonical Unicode equivalence. For domain-specific transformations, provide synchronous functions:

```js
const search = await createSearch(rows, {
  fields: ['name'],
  inputPolicy: {
    query: text => text.replaceAll('_', ' '),
    value: (text, { field, id, index }) => text.replaceAll('_', ' '),
  },
});
```

A custom object replaces the default; an omitted method leaves that text unchanged. `inputPolicy:false` disables these transformations. It does **not** disable engine normalization, argument validation, threshold checks, Unicode validity, null-character rejection, the 8,192 UTF-16 query-length limit, the 1,048,576 UTF-16 per-value limit, parser complexity limits, or native workspace limits. Oversized queries retain the parser’s invalid/too_complex result; oversized catalog values throw INPUT_TOO_LARGE. There is no silent truncation or match-count cap.

IDs, unsearched properties, and returned original items are not transformed. The policy receives only the searchable value and its field/row metadata. It must be deterministic and return a string synchronously. Promise/non-string returns fail with `INVALID_INPUT_POLICY`; callback exceptions become `INPUT_POLICY_ERROR` with a local cause. An empty transformed field contributes no text match; normal blank-query rules still apply.

Search results contain `query` (the transformed text), `originalQuery`, and `inputChanged`. Diagnostics refer to `query`; if your transform changes length, map those positions before highlighting the original input. The low-level `compileSearchQuery` API parses the text supplied directly and does not apply an index's policy.

## Worker policies

Functions cannot be structured-cloned to a Worker. Use `inputPolicy:false`, the default, or an application-owned ES module:

```js
const client = createSearchClient({
  inputPolicyModule: new URL('./my-input-policy.js', location.href).href,
});
```

The module must default-export the same `{query, value}` object. It executes in the Worker. Supply an absolute URL from trusted application configuration; never construct module URLs from end-user query input. For a custom module, the main-thread scheduler uses a conservative query key and may do redundant work; correctness does not depend on deduplicating transformed input.

## Stable errors

Public search methods and `createSearch` throw errors with a string `code`. Existing TypeError/RangeError names remain useful where applicable.

| Code | Meaning |
| --- | --- |
| `INVALID_ARGUMENT` / `INVALID_OPTION` | Invalid configuration, query type, filter, or threshold |
| `INVALID_INPUT_POLICY` / `INPUT_POLICY_ERROR` | Incorrect or failing transformation |
| `INVALID_UNICODE` / `INVALID_INPUT` | Unpaired surrogate or null character |
| `INPUT_TOO_LARGE` | Mandatory input size exceeded |
| `NOT_READY` / `DISPOSED` | Index/client lifetime misuse |
| `ABORTED` | Request canceled |
| `ENGINE_ERROR` | Engine loading or execution failure |

User query syntax normally returns `status:'incomplete'` or `status:'invalid'` with diagnostics, rather than throwing. A valid query with no matches returns `status:'valid'` and an empty array. Applications should distinguish all three.

Sanitization is not authorization, SQL escaping, or HTML output encoding. Use parameterized ORM/database queries on the server and textContent or framework escaping when rendering results.
