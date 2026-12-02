# Porting notes: how parity with the Python implementation is achieved

The TypeScript server reproduces wise-mcp 0.2.0 module by module:

| Python | TypeScript | Notes |
|---|---|---|
| `policy.py` | `policy.ts` | same scopes, route table (regex identical), messages |
| `config.py` | `config.ts` | same variables, parsing (Python `int()`, `float()`, `Decimal()` grammar), messages |
| `client.py` | `client.ts` | `fetch` instead of httpx; same audit-first flow, retries, SCA signing, error text |
| `audit.py`, `redact.py` | `audit.ts`, `redact.ts` | same JSONL format (`json.dumps(ensure_ascii=False, separators=(",", ":"))`), same masking (Unicode-aware like Python `re`) |
| `confirm.py` | `confirm.ts` | same token layout and canonical digest |
| `limits.py` | `limits.ts` | `Decimal` semantics via `decimal.ts`, same state file |
| `tools/*.py` | `tools/*.ts` | same order, logic and Python edge behaviour (`dict.get(k, default)`, truthiness, crashes on unexpected payloads) |
| `server.py`, `cli.py` | `server.ts`, `index.ts`, `transport.ts` | low-level MCP `Server` so the published schemas are exactly the Python ones |
| pydantic argument models | `tools/definitions.ts` + `validate.ts` | schemas ported verbatim; validator reproduces pydantic lax mode and its error texts |

## Python semantics that needed explicit handling

- **int vs float.** Python keeps `10` and `10.0` apart; amounts end up as `str(Decimal(str(x)))`
  in summaries, caps and the confirmation binding ("40.0 EUR"). `py.ts` has `PyFloat`; JSON from
  Wise and from the client is parsed with `parseJsonPy` (uses the JSON.parse source text).
- **Number formatting.** `repr(float)` for `json.dumps` paths (request bodies, audit, spend state),
  ryu formatting for pydantic's `to_json` (tool text content, JSON-RPC output).
- **`Decimal`.** Exact decimal arithmetic and `str()` (`1E+3`, `0.00`, `NaN12`) in `decimal.ts`.
- **Dates.** `datetime.fromisoformat` validation and the UTC millisecond format in `isodate.ts`.
- **repr/str.** Messages such as `Invalid profile id '1.5'` and pydantic's `input_value=...`.
- **Validation.** pydantic lax coercions (`"7"` → 7, `1.0` → 1, `"yes"` → true), JSON inside a
  string for non-`str` parameters (MCP SDK `pre_parse_json`), error order and texts, truncation
  of long values (25 + `...` + 24 characters).
- **Return values.** A tool that returns something other than an object fails with
  `Error executing tool <name>` (the Python SDK validates against `dict[str, Any]`).

## Verification

See [AB-TEST-REPORT.md](AB-TEST-REPORT.md). The golden data in `src/testing/golden/` was
recorded from the Python server (`python-tools.json`: its `tools/list`; `validation.json`: 3787
argument cases). `testing/oracle.py` answers the randomised compatibility test with CPython.
