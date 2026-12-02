"""Python oracle for the compatibility A/B test (compat-ab.test.ts).

Reads one JSON request per line from stdin, evaluates it with the Python reference
implementation / CPython standard library and writes one JSON answer per line.
Floats are passed as repr strings so no precision is lost on either side.
"""
import json
import sys
import tempfile
from decimal import Decimal, InvalidOperation

import pydantic_core
from pydantic import ValidationError

from wise_mcp.config import Settings, parse_caps
from wise_mcp.confirm import params_digest
from wise_mcp.errors import ConfigError
from wise_mcp.policy import parse_scopes
from wise_mcp.redact import mask, redact_text, sanitize
from wise_mcp.server import build_server
from wise_mcp.tools.read import _iso

EVERYTHING = "invoices,webhooks,recipients,quotes,transfers,transfer_funding,batch_transfers,balance_moves"
_server, _app = build_server(
    Settings.from_env({"WISE_API_TOKEN": "t", "WISE_DATA_DIR": tempfile.mkdtemp(), "WISE_ENABLE": EVERYTHING})
)
TOOLS = _server._tool_manager._tools


def run(fn, a):
    if fn == "float_repr":
        return repr(float(a[0]))
    if fn == "py_repr":
        return repr(json.loads(a[0]))
    if fn == "to_json":
        return pydantic_core.to_json(json.loads(a[0]), indent=2).decode()
    if fn == "dumps_compact":
        return json.dumps(json.loads(a[0]), ensure_ascii=False, separators=(",", ":"))
    if fn == "digest":
        return params_digest(json.loads(a[0]))
    if fn == "redact":
        return redact_text(a[0], a[1])
    if fn == "sanitize":
        return json.dumps(sanitize(json.loads(a[0]), a[1]), ensure_ascii=False, separators=(",", ":"))
    if fn == "mask":
        return mask(a[0])
    if fn == "decimal":
        d = Decimal(a[0])
        return [str(d), d.is_finite()]
    if fn == "decimal_add":
        return str(Decimal(a[0]) + Decimal(a[1]))
    if fn == "decimal_cmp":
        x, y = Decimal(a[0]), Decimal(a[1])
        return (x > y) - (x < y)
    if fn == "iso":
        return _iso(a[0], end=a[1])
    if fn == "caps":
        c = parse_caps(a[0], "X")
        return None if c is None else {k: str(v) for k, v in c.items()}
    if fn == "scopes":
        return sorted(s.value for s in parse_scopes(a[0], env_name="E", allow_wildcards=a[1]))
    if fn == "settings":
        s = Settings.from_env(a[0])
        return {
            "sandbox": s.sandbox,
            "read_only": s.read_only,
            "enable": sorted(x.value for x in s.enable),
            "deny": sorted(x.value for x in s.deny),
            "profiles": sorted(s.allowed_profile_ids) if s.allowed_profile_ids is not None else None,
            "recipients": sorted(s.allowed_recipient_ids) if s.allowed_recipient_ids is not None else None,
            "tx": {k: str(v) for k, v in (s.max_amount_per_tx or {}).items()} or None,
            "day": {k: str(v) for k, v in (s.max_amount_per_day or {}).items()} or None,
            "timeout": repr(s.timeout_seconds),
            "ttl": s.confirmation_ttl_seconds,
            "token": bool(s.token),
        }
    if fn == "validate":
        tool = TOOLS[a[0]]
        try:
            v = tool.fn_metadata.validate_arguments(json.loads(a[1]))
        except ValidationError as e:
            return {"error": str(e)}
        def conv(x):
            if hasattr(x, "model_dump"):
                return conv(x.model_dump(mode="python"))
            if isinstance(x, float):
                return {"__float__": repr(x)}
            if isinstance(x, list):
                return [conv(i) for i in x]
            if isinstance(x, dict):
                return {k: conv(i) for k, i in x.items()}
            return x
        return {"value": conv(v)}
    raise ValueError(f"unknown fn {fn}")


for line in sys.stdin:
    req = json.loads(line)
    try:
        out = {"ok": run(req["fn"], req["args"])}
    except Exception as exc:  # noqa: BLE001 - every outcome is data for the comparison
        name = "ConfigError" if isinstance(exc, ConfigError) else type(exc).__name__
        with_msg = isinstance(exc, ConfigError) or req["fn"] in ("scopes",)
        out = {"err": f"{name}: {exc}" if with_msg else name}
    sys.stdout.write(json.dumps(out) + "\n")
    sys.stdout.flush()
