# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Node 20: Python-compatible number parsing (`10.0` stays a float) relied on JSON.parse source
  text access, which only exists from Node 21. It is now done by an own strict JSON parser, so
  validation messages and request bodies are identical on every supported Node version.

### Changed

- CI: unit tests on Node 22 and 24 (vitest 5 needs Node >= 22.12); new runtime job runs the
  shipped bundle with `scripts/smoke-runtime.mjs` on Node 20, 22 and 24 (Linux, macOS, Windows).

## [1.0.0] - 2026-12-02

First release of the TypeScript edition, maintained by Akrodyn GmbH.

### Added

- Feature-for-feature port of wise-mcp 0.2.0 (Python): 56 tools, 9 scopes incl.
  `transfer_funding`, request allowlist, profile/recipient allowlists, caps, two-step
  confirmation, audit log, SCA signing, `--print-policy [--json]`.
- Claude Desktop extension (`.mcpb`, Node, single-file bundle, no install needed) with
  drafts-only defaults: `recipients,quotes,transfers` enabled; funding, batches, balance moves,
  invoices and webhooks denied; `CHF=5000,EUR=5000` per transfer.
- Test suite: the complete Python test suite ported to vitest, validation golden cases recorded
  from the Python server, full-stack A/B tests and a randomised A/B of the compatibility layer
  against CPython. See docs/AB-TEST-REPORT.md.
