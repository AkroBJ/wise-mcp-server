"""A/B harness launcher for the Python reference server.

Points the (otherwise fixed) Wise base URL at the harness mock server and replaces the retry
sleep with an instant one that reports its delay on stderr, then runs the normal CLI.
Equivalent of the Python test suite's transport injection; never used in production.
"""
import os
import sys

import wise_mcp.client as client
import wise_mcp.config as config

base = os.environ["AB_BASE_URL"]
config.PRODUCTION_BASE_URL = base
config.SANDBOX_BASE_URL = base + "/__sandbox"


async def _fast_sleep(seconds: float) -> None:
    sys.stderr.write(f"AB-SLEEP {seconds!r}\n")
    sys.stderr.flush()


client.WiseClient.__init__.__kwdefaults__["sleep"] = _fast_sleep

from wise_mcp.cli import main  # noqa: E402

raise SystemExit(main())
