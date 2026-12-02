# Build and publish

## Local preparation

Install Node.js 22+ and Python 3.10+. Open Bash or PowerShell in the repository root (the folder containing package.json):

```sh
npm run build
python -m pip install "./python[django]"
npm run verify
npm run preview
```

Open http://localhost:4173. Stop the server with Ctrl+C. `dist/` is generated and ignored by Git. It includes the site and three ZIP downloads: `search-toolkit-library.zip`, `search-toolkit-source.zip`, and `search-toolkit-python.zip`. Raw study observations remain separate files under `dist/studies/`; the source ZIP includes their generators, fixtures and reports.

The standalone library ZIP is ready to import and omits development tooling. The source ZIP is for rebuilding and verification. The Python ZIP includes the native extension sources, embedded preparation code, and optional legacy Node runtime; install its directory with `python -m pip install .` (or `python3` in Bash). An npm tarball can be generated from the source repository with `npm pack`; publication to npm/PyPI is a separate maintainer action.

## GitHub and Pages

Push readable source, tests, docs, prebuilt WASM, provenance and historical evidence to `budhi-halim/search-toolkit`. Retain the repository's MIT license. Do not include runtime caches or local credentials. The Verify workflow runs on pushes and pull requests on Linux, Windows, and macOS. It builds the native Python extension, verifies native/WASM parity, and uploads platform wheels and source distributions. Source installs need Rust and a C compiler; see [Python prerequisites](PYTHON.md).

To host the demo on GitHub Pages, choose **Settings → Pages → Source → GitHub Actions**, then run the **Pages** workflow from the Actions tab. Its deployment URL is reported by the workflow. Relative module, Worker and download paths support the `/search-toolkit/` project prefix.

Before tagging `v1.0.0`, inspect the successful Verify run and preview. Attach the built ZIPs to a GitHub Release if downloadable release assets are desired. Creating a GitHub tag or release is distinct from uploading source; do not assume registry packages exist merely because a repository or tag exists.

## Rust rebuild

Install Rust and the `wasm32-unknown-unknown` target. Run `npm run build:wasm`, then build and verify again. SEARCH_TOOLKIT_RUSTC may select a compiler explicitly. Rebuilds record source and binary hashes and compiler information. The build script remaps the source checkout prefix. Historical Round 3 reports keep their original provenance; the current rebuilt binary has its own recorded compiler and hashes.

## Historical archive storage

Four large raw observation archives are stored as binary parts in Git because the connected upload service has a request-size limit. `npm run build` restores the original `.gz` files and verifies their SHA-256 hashes before preparing the website. The bytes are unchanged; no observations are dropped. Part files are excluded from generated website assets and source ZIPs. Source ZIPs omit raw observation archives as documented above.
