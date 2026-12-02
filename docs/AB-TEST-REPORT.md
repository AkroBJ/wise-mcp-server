# A/B test report: TypeScript port vs. Python reference

- **A** = Python reference: wise-mcp **0.2.0** (AkroBJ/wise-mcp @ `64c6693`, after the December
  2026 review), Python 3.12, its locked dependencies (`mcp` 2.3.0, pydantic 2.14).
- **B** = this repository, wise-mcp-server **1.0.0**, Node 22, `@modelcontextprotocol/sdk` 1.32.2.
- Run 2026-12-02. No Wise account was used: every test drives the real servers against a
  scripted mock of the Wise API or the in-process call path.

## 1. Summary

| Suite | What is compared | Result |
|---|---|---|
| Unit tests (`*.test.ts`) | complete Python test suite ported (160 → 166 tests incl. additions) + version and manifest checks (4) | **170 / 170** |
| Validation golden (`validate.test.ts`) | 3787 argument-validation cases recorded from A: accepted values, coercions, pydantic error texts | **3787 / 3787** (tuple and >2^53 int inputs excluded: not expressible in JSON / JS) |
| A/B full stack (`testing/ab.test.ts`) | 57 scenarios, 205 tool calls, 208 Wise requests, 112 audit lines; 7 config variants; CLI | **60 / 60** |
| A/B compatibility layer (`testing/compat-ab.test.ts`) | ~25'000 random cases against CPython (seed 20261202, 1500 per function) | **0 disagreements** |
| Bundle smoke (`testing/bundle-smoke.test.ts`) | the shipped single-file bundle with the manifest defaults vs. A | **2 / 2** |
| Total | | **234 / 234**, none skipped |
| `tsc --noEmit` (strict) | | clean |
| `npm audit` (incl. dev) | | 0 vulnerabilities |

## 2. Full-stack A/B (testing/ab.test.ts)

Both servers run as real stdio processes with the same environment against the same mock
(`testing/ab/mockwise.ts`). A raw JSON-RPC client sends arguments as raw JSON text (so `10.0`
stays a float on the wire). Per scenario, after normalising values that are random by design
(confirmation tokens, their expiry, generated UUIDs, "now"-based dates, temp paths):

- `initialize` instructions and `tools/list` (names, titles, descriptions, input schemas,
  output schemas, annotations)
- every `tools/call` result: `isError`, text content **byte for byte**, `structuredContent`
- every request to Wise: method, path, query (order and values), `Authorization`,
  `Content-Type`, idempotency and SCA headers, JSON body (int vs float preserved)
- the audit log (all fields except `ts`, `pid`), the daily spend state, the retry delays
- CLI: `--print-policy` (human and `--json`) for 8 config variants; 17 invalid configurations and
  the missing token (same message, same exit code 2)

Scenario coverage: every one of the 56 tools; HTTP 400/401/403/404/409/418/422/429/5xx, retry
delays and `Retry-After` variants, non-JSON/empty/`null` bodies, redirects, unknown status;
SCA without key, signed retry (RSA signature identical), rejected signature, missing and invalid
key file; profile and recipient allowlists on path, query and fetched objects; caps per
transfer/day/currency, corrupt spend state; confirmation tokens tampered, garbage, reused,
wrong action; funding `REJECTED`; batch lifecycle, mixed currencies; balance conversion and
moves with float amounts; audit log unwritable (write not sent); invalid calendar dates;
validation through the full stack incl. JSON-in-string parameters and unknown tools.

## 3. Differences found and fixed during the port

| Found by | Difference | Fix in B |
|---|---|---|
| A/B | Python sends `isError: false` on success | same |
| A/B | httpx reports the reason phrase the server sends (`I'm a Teapot`, `unknown`), not a table | use the response's status text |
| A/B | annotation key order on the wire | same order (key order is otherwise ignored for JSON objects; text is compared byte for byte) |
| Oracle | pydantic-core prints floats with ryu rules in text content (`0.00001`, `4.2e-8`, `1e+16`) | `floatRyu` for text and JSON-RPC output; Python `repr` for `json.dumps` paths (audit, request bodies, spend state) |
| Oracle | `Decimal("NaN12")` keeps its payload | same |
| Oracle | `fromisoformat` accepts a fraction right after the minutes | same |
| Oracle | pydantic: float for a bool parameter is `bool_type`, an int other than 0/1 `bool_parsing` | same |
| Golden | pydantic checks bounds in the order le, lt, ge, gt; NaN fails every bound | same |

## 4. Known, accepted differences

| Area | A (Python) | B (TypeScript) | Why accepted |
|---|---|---|---|
| Version / product name | `wise-mcp 0.2.0`, User-Agent `wise-mcp/0.2.0` | `wise-mcp-server 1.0.0` | different package |
| Integers above 2^53 in arguments | exact | rounded by JSON.parse | no such ids at Wise |
| Years < 1000 in dates | `strftime("%Y")` platform-dependent | always 4 digits | irrelevant for Wise; CPython itself differs between platforms |
| Timeout | httpx: 10 s connect + 30 s per read/write | one overall timeout of `WISE_TIMEOUT_SECONDS` | equivalent in practice |
| HTTP proxy | httpx honours `HTTPS_PROXY` | Node fetch ignores it (Node < 24) | Claude Desktop setups usually have no proxy |
| Network error names | httpx class names | mapped from Node error codes to the same names for the common cases | only in the error text |

## 5. Reproduce

```bash
python3.12 -m venv .venv && .venv/bin/pip install "git+https://github.com/AkroBJ/wise-mcp@64c6693"
cd src && npm ci
npm run build && npm run bundle:mcpb && npm run copy:bundle   # for the bundle smoke test
WISE_AB_PYTHON=$PWD/../.venv/bin/python npx vitest run
# more random cases / another seed:
WISE_AB_PYTHON=... WISE_AB_CASES=10000 WISE_AB_SEED=7 npx vitest run testing/compat-ab.test.ts
```

Artefacts: `src/testing/ab-artifacts/report.json` (per-scenario outcomes and diffs) and
`compat-disagreements.txt` (empty when all agree).
