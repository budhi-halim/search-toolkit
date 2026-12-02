# Changelog

## 1.0.0 — 2026-12-02

- Finalize Search Toolkit naming and the `fuzzySearch`, `logicalSearch`, and `combinedSearch` APIs.
- Preserve the Round 3 Nearfind 0.7 scorer, logical language, Rust/WASM engine, all-match behavior, and study evidence.
- Add configurable input policy, stable public error codes, and request cancellation.
- Package a Python/Django integration using the same persistent JavaScript/Rust-WASM runtime.
- Add general integration, lifecycle, testing, and release documentation and Frontend Toolkit theme conventions.

The earlier `nearfind`, `logical`, and `combined` methods remain compatibility aliases for the experimental lab and frozen studies. New integrations should use the final public names.
