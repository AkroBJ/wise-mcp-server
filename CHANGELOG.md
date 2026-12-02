# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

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
