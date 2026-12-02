# Testing and evidence

From the repository directory, run `npm run build` followed by `npm run verify`. No npm dependencies are required. Node.js 22+ and Python 3.10+ are required; use SEARCH_TOOLKIT_PYTHON to select a different Python executable.

Verification checks the checked-in binary and scorer/preparation source against `prebuilt/build-info.json`, checks built files for stale copies, runs Node tests, runs the 5,255-case independent phrase-language contract, and exercises Python against the shared runtime. The language-contract output is written to `studies/release/language-contract.json`, leaving historical results unchanged.

The recovered baseline had 57 passing tests. Release tests add the final API surface, custom/disabled input policy, error codes, permission-universe preservation, direct cancellation and Worker stale-reply handling. Python tests cover all three modes, malformed input, Unicode, permissions, replacement failure and cleanup.

The native scorer, native Boolean engine, parser, and cost preparation retain their verified source/binary hashes. Historical evaluations under `studies/round3/` remain old measurements; release testing does not represent a rerun of expensive large-catalog studies. A Rust compiler is needed only to rebuild WASM. Browser visual checks and CI run status are reported separately from unit-test results.

For scoring changes, rerun the relevant frozen development/regression studies before considering held-out evidence. Preserve all original reports and write new observations separately. Read the corresponding protocol before interpreting accuracy, timing, or memory figures.
