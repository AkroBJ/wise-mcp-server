# Wise MCP Server

A secure, scope-gated [Model Context Protocol](https://modelcontextprotocol.io) server for the
[Wise](https://wise.com) API, for Claude Desktop and other MCP clients.

- **Read-only by default.** Profiles, balances, bank details, activities, statements, transfers,
  recipients, exchange rates, price comparison, invoices and webhooks.
- **Writes are explicit opt-in scopes** (`WISE_ENABLE`). The deny list (`WISE_DENY`) always wins,
  `WISE_READ_ONLY=true` turns every write off.
- **Drafts without the power to pay:** the `transfers` scope creates *unfunded* transfers that a
  human pays in the Wise app. Funding is a separate scope (`transfer_funding`).
- **Money movements** (if enabled) are two-step: `prepare_*` returns a summary and a single-use,
  parameter-bound confirmation token; `execute_*` re-checks everything before calling Wise.
- **Local guardrails:** profile and recipient allowlists, per-transaction and per-day caps (fail
  closed), JSONL audit log of every write attempt (fail closed), token never in output or logs.

This is the TypeScript edition maintained by [Akrodyn GmbH](https://akrodyn.com). It is a
feature-for-feature port of [wise-mcp](https://github.com/NathanJ60/wise-mcp) 0.2.0 (Python, as
reviewed and extended in [AkroBJ/wise-mcp](https://github.com/AkroBJ/wise-mcp)) and is verified
against it with A/B tests: same tools, same schemas, same answers byte for byte, same requests to
Wise, same audit log. See [docs/AB-TEST-REPORT.md](docs/AB-TEST-REPORT.md). Like the Bexio
connector, it ships as a single-file Claude Desktop extension that needs nothing installed.

> Unofficial project, not affiliated with Wise. Enabling write scopes lets an AI agent act on a
> real financial account. Read the security model before enabling anything.

## Install in Claude Desktop

1. Download `wise-mcp-server-<version>.mcpb` from the releases (or build it, see below).
2. Double-click it. Claude Desktop shows the extension; click **Install**.
3. Enter your **Wise API token** (Wise > Settings > API tokens). It is stored by Claude Desktop
   (masked; in the OS keychain). Adjust scopes, allowlists and caps if needed.
4. Enable the extension.

The extension defaults allow **drafts only**:

| Setting | Default |
|---|---|
| Enabled write scopes | `recipients,quotes,transfers` |
| Denied scopes | `transfer_funding,batch_transfers,balance_moves,invoices,webhooks` |
| Max amount per transfer | `CHF=5000,EUR=5000` |

With these defaults no tool can move money: the assistant creates recipients, quotes and unfunded
transfers, and you review and pay each transfer in the Wise app. With a personal token Wise does
not support funding via API in most countries anyway. If payment approvals are configured on a
business account, Wise refuses transfer creation with a personal token ("missing approval").

### Other MCP clients

```bash
cd src && npm ci && npm run build
WISE_API_TOKEN=... node dist/index.js --print-policy   # show effective permissions, then exit
WISE_API_TOKEN=... node dist/index.js                  # stdio server
```

```json
{
  "mcpServers": {
    "wise": {
      "command": "node",
      "args": ["/path/to/wise-mcp-server/src/dist/index.js"],
      "env": { "WISE_API_TOKEN": "your-token", "WISE_READ_ONLY": "true" }
    }
  }
}
```

## Configuration

All configuration comes from environment variables (the extension maps its settings onto them).
Invalid values stop the server with a clear message (exit code 2).

| Variable | Default | Purpose |
|---|---|---|
| `WISE_API_TOKEN` | required | Wise personal API token. Never logged or returned. |
| `WISE_ENABLE` | *(empty)* | Comma-separated write scopes to enable. `read` is always on. Wildcards are refused. |
| `WISE_DENY` | *(empty)* | Hard-blocked scopes; always wins. `*` / `writes` = every write scope. |
| `WISE_READ_ONLY` | `false` | `true` forces every write scope off. |
| `WISE_ALLOWED_PROFILE_IDS` | *(all)* | Profile ids the server may access (path, query and fetched objects). |
| `WISE_ALLOWED_RECIPIENT_IDS` | *(all)* | Recipient ids allowed in quotes, transfers and batches. |
| `WISE_MAX_AMOUNT_PER_TX` | *(none)* | Cap per transfer draft / money movement: `500` or `EUR=500,USD=550` (other currencies refused). |
| `WISE_MAX_AMOUNT_PER_DAY` | *(none)* | Daily cap per currency for money movements (UTC day). |
| `WISE_SCA_PRIVATE_KEY_PATH` | *(none)* | RSA private key (PEM) for SCA-protected endpoints. |
| `WISE_SANDBOX` | `false` | Use `https://api.wise-sandbox.com`. |
| `WISE_AUDIT_LOG` / `WISE_DATA_DIR` | OS data dir | Audit log and spend state. Same location as the Python implementation (`…/wise-mcp`). |
| `WISE_TIMEOUT_SECONDS` | `30` | Request timeout (1–120). |
| `WISE_CONFIRMATION_TTL_SECONDS` | `300` | Confirmation token lifetime (30–900). |
| `WISE_LOG_LEVEL` | `WARNING` | Log level (stderr only). |

## Scopes

| Scope | Moves money? | Tools |
|---|:-:|---|
| `read` (always on) | no | 30 read tools, incl. `get_permissions` |
| `invoices` | no (receives) | create/update invoice drafts, publish, cancel |
| `webhooks` | no | create/delete webhook subscriptions (HTTPS only) |
| `recipients` | no | create/deactivate recipients |
| `quotes` | no | create/update quotes |
| `transfers` | no | validate requirements, create **unfunded** transfer, cancel |
| `transfer_funding` | **yes** | `prepare_fund_transfer` / `execute_fund_transfer` |
| `batch_transfers` | **yes** | batch groups incl. funding |
| `balance_moves` | **yes** (own balances) | open/close balances and jars, convert, move |

Denying `transfers` also denies `transfer_funding` and `batch_transfers`.

## Security model

1. **Registration:** tools of disabled scopes are not registered; the client cannot see them.
2. **Request allowlist:** every HTTP call is checked against a fixed table of (method, path,
   scope) before any network I/O. Unknown paths, absolute URLs, traversal and encoded characters
   are refused; the deny list is checked first.
3. **Allowlists:** profile ids on path and query, and on fetched transfers/recipients for
   endpoints addressed by id (fail closed); recipient ids for quotes, transfers and funding.
4. **Two-step confirmation** for money movements: HMAC-SHA256 token, random key per process,
   single use, 5 minutes, bound to action and exact parameters (incl. amount).
5. **Caps:** per transfer (also on drafts) and per day; unlisted currencies refused; corrupt spend
   state blocks instead of counting as zero; execute steps are serialised.
6. **`confirm=true`** on other irreversible writes (publish/cancel invoice, delete webhook,
   deactivate recipient, cancel transfer, close balance, complete/cancel batch).
7. **Audit log:** every write attempt (`write_blocked`, `write_attempt`, `write_ok`,
   `write_failed`, `write_rejected`, `confirmation_issued`), sanitised (secrets removed, IBANs and
   long numbers masked). If it cannot be written, the write is not sent.
8. **Transport:** fixed base URL, no redirects, timeouts, retries only for GET on 429/5xx.
9. **Tool annotations** (`readOnlyHint`, `destructiveHint`, …) for clients that ask for approval.

Annotations and client prompts are hints; the guarantees come from the server-side layers.
`confirm=true` is set by the model, it is not a human confirmation.

## Tools

56 tools; their names, descriptions and input schemas are identical to wise-mcp 0.2.0
(`src/tools/definitions.ts`). Run with `--print-policy` or call `get_permissions` to see which
are registered under your configuration.

## Development

```bash
cd src
npm ci
npx tsc --noEmit
npx vitest run                      # unit tests (A/B suites skip without the Python reference)
npm run build && npm run bundle:mcpb && npm run copy:bundle
cd .. && npx @anthropic-ai/mcpb pack . wise-mcp-server-1.0.0.mcpb
```

The server runs on Node >= 20 (Claude Desktop ships its own Node). The test suite uses vitest 5,
which needs Node >= 22.12; `node src/scripts/smoke-runtime.mjs dist/index.js` checks the built
bundle on any Node version without dependencies.

A/B tests against the Python reference (needs Python 3.12 with wise-mcp 0.2.0 installed):

```bash
WISE_AB_PYTHON=/path/to/venv/bin/python npx vitest run
```

See [docs/PORTING.md](docs/PORTING.md) for how parity is achieved and
[docs/RELEASING.md](docs/RELEASING.md) for releases.

## License

MIT. Original Python implementation © Nathan Jacas; TypeScript port © Akrodyn GmbH.
Bundled third-party licenses: [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
