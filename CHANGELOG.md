# Changelog

## 1.0.0 — 2026-12-02

- Finalize Search Toolkit naming and the `fuzzySearch`, `logicalSearch`, and `combinedSearch` APIs.
- Preserve the Round 3 Nearfind 0.7 scorer, logical language, Rust/WASM engine, all-match behavior, and study evidence.
- Add configurable input policy, stable public error codes, and request cancellation.
- Add native Python bindings with a shared Rust scorer and embedded query preparation, callable input policies, serialized concurrent access, atomic replacement, and explicit lifecycle handling.
- Add a Django QuerySet adapter with scoped indexes and transaction-on-commit refresh.
- Verify ordered native/WASM parity and build Python wheels for Linux, Windows, and macOS.
- Add general integration, lifecycle, testing, and release documentation and Frontend Toolkit theme conventions.

The earlier `nearfind`, `logical`, and `combined` methods remain compatibility aliases for the experimental lab and frozen studies. New integrations should use the final public names.
